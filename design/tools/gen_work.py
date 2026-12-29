"""Work first (#1352), proposed: a calmer console built around tasks, the way project tools are.

A task is an issue or pull request pi works on, shown by its title. It moves through #1309's lanes: In line, Working,
Needs you, In review, Ready to merge, Done. One button adds a task. The assistant (the fleet chat, renamed) does what
the console does, each write a preview and a Confirm. Hosts, queues, caps and runs move under System.

Cards:
- WorkMap: the redesign on one page: why, the loop, the lanes, the sidebar, the words.
- WorkHome: Home: what needs you, what pi is doing, what comes next, one line of health.
- WorkBoard: Tasks as a board across projects, one task open in the side panel.
- WorkTask: one task's page while it needs you: the question, pi's suggestion, the choices, its story.
- WorkNewTask: New task: a sentence, pi's draft, and what happens when you create it.
- WorkAssistant: the assistant beside the board: what is going on, and an automation from a sentence.
- WorkSystem: System: is the factory healthy, and what it is doing, for when you want the machinery.
- WorkFirstRun: Home before the first task: three steps.

The sample is the December story the roadmap cards draw: the billing launch on 15 Jan, exports across api, web and
billing. The shell is drawn here (wshell): pulse's bar stays the built console's until #1352 is decided."""
from paths import TAKEN_OVER
import re
from pulse import *
from gen_config2 import code
from gen_roadmaps import sm
import progress as pg

GROUP = "Work first"
HEALTH = ("attention", "3 problems")  # build3's proxy (billing#260 could not start), ops-desk's crash loop, claude-team's sign-in
NEEDS = 10  # everything that waits for a person: the 5 tasks of the lane and the 5 of HOME_MORE; the badge on every card


def readme(name, text_):
    if name not in TAKEN_OVER:  # the card that took it over says how the page is used
        open(f"{ROOT}/{name}/README.md", "w").write(text_.strip() + "\n")


# ---------------------------------------------------------------- the shell: a sidebar, as project tools have
WORK_NAV = [("home", "Home"), ("issue", "Tasks"), ("folder", "Projects"), ("bolt", "Automations")]
SYSTEM_NAV = [("runs", "Runs"), ("fleet", "Fleet"), ("spend", "Spend"), ("config", "Settings")]
# A project's colour is its slot: the first four projects in the projects file's order (bundle.css `.wf-pdot--1` to `--4`),
# any other project faint ink. The console assigns the same slots in the same order.
PROJECT_SLOT = {"api": 1, "web": 2, "billing": 3, "docs": 4}
SIDEBAR_PROJECTS = [("api", 5), ("web", 5), ("billing", 2), ("docs", 2), ("ops", 1)]


def slot_class(base, project):
    slot = PROJECT_SLOT.get(project)
    return f"{base} {base}--{slot}" if slot else base


MARKS = {  # #1325's status slot: one mark, its shape alone says the state; the word is its name and tooltip
    "ask": ("?", "Asks you"), "decide": ("!", "Yours to decide"), "todo": (None, "Yours to do"), "fix": (None, "Needs a fix"), "ready": (None, "Ready"),
    "run": (None, "Working"),  # beside a tile that waits for something at work, not a task's own state
}


def mark(kind=None):
    if not kind:
        return '<span class="mk" aria-hidden="true"></span>'
    glyph, word = MARKS[kind]
    inner = glyph if glyph else ic({"todo": "box", "fix": "attention", "ready": "done", "run": "running"}[kind], "ic ic--sm")
    return f'<span class="mk mk--{kind}" role="img" aria-label="{word}" title="{word}">{inner}</span>'


def helpbtn(what):
    return f'<button class="wf-help" type="button" aria-label="{what}: what it means" title="{what}: what it means">?</button>'


def helppop(what, text, docs="", open_=False):
    """The ? of a card head with its popover (#1325): the definition, and a link to its docs page. A details, as the person
    menu is, so it opens with no script; one name for all of them, so opening one closes the other."""
    link = f'<a class="link" href="#">{docs}</a>' if docs else ""
    return (f'<details class="wf-tip" name="wf-tip"{" open" if open_ else ""}><summary class="wf-help" aria-label="{what}: what it means" title="{what}: what it means">?</summary>'
            f'<div class="wf-tip__b" role="note"><b>{what}</b><p>{text}</p>{link}</div></details>')


NEEDS_HELP = ("Needs you", "What goes no further without a person. Decide: a question, an approval, a merge left to a person. Do: a To do, and what has to be fixed before work goes on. Approve a change: a change to a protected file. Blocking first, then High, then what has waited longest. A request its project&#39;s council still has, a To do held until a day and a test pi runs itself are not here.", "docs/console.md")


def onoff(name, on=True):
    """An automation's state in its head: its switch with the word beside it, one button a keyboard reaches. A press on On
    stops new starts at once, with an Undo; a press on Off opens a preview."""
    word = "On" if on else "Off"
    return (f'<button class="btn btn--sm wf-onoff" type="button" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{word}: {name}">'
            f'<span class="wf-sw{" wf-sw--on" if on else ""}" aria-hidden="true"></span>{word}</button>')


def pi_avatar(size=""):
    return f'<span class="wf-pi{(" wf-pi--" + size) if size else ""}" aria-label="pi">pi</span>'


def person(initials, size=""):
    return f'<span class="wf-av{(" wf-av--" + size) if size else ""}" aria-label="{initials}">{initials}</span>'


def sidebar(active, needs=NEEDS, health=HEALTH, first_run=False):
    def item(icon, name, extra=""):
        cur = ' aria-current="page"' if name == active else ""
        return f'<a href="#"{cur}>{ic(icon)}<span>{name}</span>{extra}</a>'
    work = []
    for icon, name in WORK_NAV:
        extra = ""
        if name == "Tasks" and needs:
            extra = f'<span class="wf-badge" aria-label="{needs} need you">{needs}</span>'
        work.append(item(icon, name, extra))
        if name == "Projects" and not first_run:
            work.append('<div class="wf-projs">' + "".join(
                f'<a href="#"><span class="{slot_class("wf-pdot", p)}" aria-hidden="true"></span><span>{p}</span><small>{n}</small></a>'
                for p, n in SIDEBAR_PROJECTS) + "</div>")
    tone, word = health
    system = "".join(item(i, n) for i, n in SYSTEM_NAV)
    return f"""<nav class="wf-side" aria-label="Console">
  <a class="wf-brand" href="#"><span class="brandpill__m">pi</span>pi-dispatch</a>
  <a class="btn btn--primary wf-new" href="#">{ic("plus", "ic ic--sm")}New task<kbd>N</kbd></a>
  <div class="wf-nav">{''.join(work)}</div>
  <div class="wf-navh"><a href="#"{' aria-current="page"' if active == "System" else ""}>System</a><a class="wf-health tone-{tone}" href="#"><span class="dot"></span>{word}</a></div>
  <div class="wf-nav wf-nav--sys">{system}</div>
  <div class="wf-foot">
    <a class="wf-ask" href="#">{ic("comment")}<span>Ask pi</span><kbd>⌘K</kbd></a>
    <span class="wf-me">{person("op")}<span><b>ops</b><small>Operator</small></span></span>
  </div>
</nav>"""


def tabbar(active):
    items = [("home", "Home"), ("flag", "Goals"), ("issue", "Tasks"), ("comment", "Ask pi"), ("more", "Menu")]
    here = active if active in [name for _, name in items] else "Menu"
    out = []
    for icon, name in items:
        cur = ' aria-current="page"' if name == here else ""
        out.append(f'<a href="#"{cur}>{ic(icon)}<span>{name}</span></a>')
    return f'<nav class="wf-tabbar" aria-label="Console, on a phone">{"".join(out)}</nav>'


def topline(crumbs, ask=True):
    cr = ' <span aria-hidden="true">/</span> '.join(
        f'<a href="#">{c}</a>' if i < len(crumbs) - 1 else f'<span aria-current="page">{c}</span>' for i, c in enumerate(crumbs))
    return f"""<div class="wf-top">
  <nav class="wf-crumbs" aria-label="Where you are">{cr}</nav>
  <label class="wf-search">{ic("search", "ic ic--sm")}<input type="search" placeholder="Search tasks, projects, runs" aria-label="Search"></label>
  <span class="live" role="status"><span class="dot"></span>Live</span>
  {f'<a class="btn btn--sm wf-askbtn" href="#">{ic("comment", "ic ic--sm")}Ask pi</a>' if ask else ''}
</div>"""


def head(title, sub="", end=""):
    return f"""<div class="wf-head">
  <div><h1>{title}</h1>{f'<p class="wf-sub">{sub}</p>' if sub else ''}</div>
  {f'<div class="wf-head__end">{end}</div>' if end else ''}
</div>"""


def views(names, cur, label="Views"):
    icons = {"Board": "layers", "List": "runs", "Timeline": "clock", "Roadmap": "flag", "Overview": "home", "Settings": "config", "Skills": "skill", "Knowledge": "info"}
    return f'<nav class="wf-views" aria-label="{label}">' + "".join(
        f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{ic(icons[n], "ic ic--sm") if n in icons else ""}{n}</a>'
        for n in names) + "</nav>"


def wshell(active, crumbs, inner, aside="", needs=NEEDS, health=HEALTH, first_run=False, tab="Home", ask=True):
    cls = "wf wf--aside" if aside else "wf"
    return f"""<a class="skip" href="#main">Skip to content</a>
<div class="{cls}">
{sidebar(active, needs, health, first_run)}
<main id="main" class="wf-main">
{topline(crumbs, ask)}
{inner}
</main>
{aside}
{tabbar(tab)}
</div>"""


def wcard(title, body, end="", sub="", id_="", cls="", help_=""):
    i = f' id="{id_}" data-panel' if id_ else ""
    return f"""<section class="wf-card{(' ' + cls) if cls else ''}"{i}>
  <div class="wf-card__h"><h2>{title}</h2>{(helppop(*help_) if isinstance(help_, tuple) else helpbtn(help_)) if help_ else ''}{f'<span class="wf-card__sub">{sub}</span>' if sub else ''}{f'<span class="wf-card__end">{end}</span>' if end else ''}</div>
  {body}
</section>"""


# ---------------------------------------------------------------- models: pools that mix subscriptions and OpenRouter (14 Dec)
# Most deployments draw at random from pools that mix subscription sign-ins with OpenRouter, so the sample does: three plans
# and one key. A run's model is drawn when it starts (docs/model-failover.md, docs/triggers.md "Choosing randomly from a
# reviewed pool"), so before that a page names the pool and what bounds each kind of draw, never one dollar figure; after
# it, the model and its use in its own unit. Paid dollars and subscription use are two lines, never one sum.
PLANS = {
    "claude": ("Claude Max", "claude-team"),
    "chatgpt": ("ChatGPT Pro", "chatgpt-main"),
    "ultra": ("Google AI Ultra", "ultra-main"),
    "or": ("OpenRouter", "OPENROUTER_API_KEY"),
}
# pool: (model, plan, weight). A pool that mixes the two kinds needs a dollar cap for its OpenRouter draws (auth-route-unbounded).
POOLS = {
    "strong": [("claude-sonnet-5-5", "claude", 3), ("gpt-6.2-sol", "chatgpt", 2), ("gemini-4-neon", "ultra", 1), ("qwen3-coder", "or", 1)],
    "light": [("claude-haiku-5-5", "claude", 2), ("gpt-6-luna", "chatgpt", 1), ("gemini-3.5-flash-lite", "ultra", 1), ("deepseek-v3.2", "or", 2)],
}


def pool_shares(pool="strong"):
    total = sum(w for *_, w in POOLS[pool])
    return ", ".join(f"{m} on {PLANS[p][0]} {round(100 * w / total)}%" for m, p, w in POOLS[pool])


# ---------------------------------------------------------------- the sample: tasks in #1309's lanes
LANES = [
    ("line", "In line", "idle", "hourglass", "Started, waiting its turn"),
    ("work", "Working", "running", "running", "pi is on it"),
    ("you", "Needs you", "parked", "parked", "Tasks waiting for a person"),
    ("review", "In review", "attention", "pr", "A pull request is open"),
    ("merge", "Ready to merge", "ok", "done", "Checks passed and approved"),
    ("done", "Done", "ok", "done", "Merged or closed today"),
]

# Why a To do is a person's (#1470): fixed words, since nothing pi sends says why only a person can do it.
TODO_WHY = "only a person can do it; pi-dispatch cannot check it, so it takes your word"

# lane: list of tasks. Each: ref, project, title, sentence, extra dict
T = {
    "line": [
        dict(ref="api#163", p="api", title="Retry exports on HTTP 429", say="Waits for a free machine", meta=["4m in line"]),
        dict(ref="web#433", p="web", title="New checkout tests", say="Starts after web#415, which needs you", meta=["1h in line"], icon="chain"),
        dict(ref="local:site", p="ops", title="Tidy the site folder", say="Dated: starts at 03:00 UTC", meta=["scheduled"], icon="clock", act="Start now"),
    ],
    "work": [
        dict(ref="web#520", p="web", title="Date format for exports", say="Changing the date formatter", step=(3, 5), meta=["14m", "on ChatGPT Pro"], run="gh-8d14"),
        dict(ref="billing#261", p="billing", title="Usage metering for exports", say="Running the tests", step=(4, 5), meta=["41m", "$1.12 of $3.00 on OpenRouter"], run="gh-3c90", crit=True),
        dict(ref="api#165", p="api", title="Clear error for expired keys", say="Fixing 2 failed checks on PR #167", step=(1, 3), steplabel="follow-up", meta=["3m", "on Google AI Ultra"], run="gh-5e7a"),
    ],
    # Needs you, most urgent first: blocking, then high, then the oldest. Each item is drawn by need() (WorkNeedsYou).
    # quote: the agent wrote the ask, so it shows quoted and plain; otherwise pi-dispatch wrote it. at: UTC, the fixture's day.
    "you": [
        dict(ref="api#131", p="api", title="Export limit: per API key or per account?", mk="ask", kind="Decision", result="Your answer resumes this run. It is posted on GitHub with your name.", quote=True,
             ask="Per API key, or per account? The issue mentions both.", run="gh-2f6a", auto="Triage new api issues", host="mini1", at="15:13", since="26m",
             came="api&#39;s council split: 2 of 3 chose Per API key; the maintainer chose Per account, unsure",
             suggest="Per API key", sure="likely", reason="the issue&#39;s example counts requests per key, and billing meters per key",
             blocks="api#140 and billing#270, on the launch path: 15 Jan, 7 days of slack", blocks_short="api#140, billing#270",
             spent="on Google AI Ultra, the model it drew: under 1% of the plan&#39;s month, $0.12 at list price. It holds no slot while it waits", spent_short="on Google AI Ultra",
             btns=[("Per API key", ""), ("Per account", ""), ("Something else", "edit")], after="Each opens a preview first. pi goes on in gh-2f6a where it stopped.",
             prio="blocking", crit=True),
        dict(ref="web#415", p="web", title="Finish the browser tests", mk="decide", kind="Approval", result="Your decision is recorded and starts another run. Check the preview for where it is shared.", quote=True,
             ask="Raise this task&#39;s limit from $5.00 to $8.00 to finish 14 flaky tests?", run="gh-7b21", auto="Fix frontend issues", host="mini2", at="15:27", since="12m",
             came="web&#39;s council is in shadow: it would choose Approve, 3 of 3, and leaves the choice to you",
             came_read_only="web&#39;s council is in shadow, and leaves the choice to you",
             suggest="Approve", sure="sure", reason="the 14 tests left fail the same way as the 11 it fixed",
             blocks="web#433, New checkout tests", blocks_short="web#433",
             spent="$4.71 of its $5.00 limit, on OpenRouter, the model it drew; each answer starts one more run, with a limit of its own", spent_short="$4.71 of $5.00",
             btns=[("Approve $8.00", "spend"), ("Decline", "")], after="Each opens a preview first, and pi goes on after each. Approve holds up to $8.00, Decline up to $5.00.",
             prio="high"),
        dict(ref="docs#93", p="docs", title="Find out why the UPS beeps", mk="todo", kind="To do", result="Reporting starts another run. Only your name and the outcome appear on GitHub.", quote=True,
             ask="The UPS battery is worn out: it holds mini1 for 4 minutes, not 20. Can someone buy two new ones and swap them?", run="gh-5b3e", auto=None, host="mini1", at="14:32", since="1h 7m",
             came=TODO_WHY,
             steps=[("Buy 2 batteries, 12 V 7 Ah, F2 terminals", False), ("Swap them with the UPS on: the 6 steps are under How to swap them", False), ("Press its test button, and note how many minutes it says", False)],
             due="Mon 14 Dec: until then mini1 has 4 minutes on battery", due_short="Mon 14 Dec", high="High from Sun 13 Dec, one day before",
             outside="about €38 for both, from batteries.example, paid by you, not by pi-dispatch: pi&#39;s estimate", outside_short="about €38 outside, pi&#39;s estimate",
             **{"for": "anyone on docs"},
             blocks="nothing", blocks_short="nothing",
             spent="$0.06 of its $1.00 limit, on OpenRouter; it holds no slot while it waits", spent_short="$0.06 of $1.00",
             btns=[("Done…", "done"), ("Remind me…", "clock"), ("Can&#39;t do this", "comment")],
             after="Done asks what to tell pi. A comment on docs#93 does not settle it.", later="Remind me…",
             after_full=f"Tell pi opens a preview first. Report it here, or with {code('pi-dispatch chat gh-5b3e')}: a comment on docs#93 does not settle it.", prio="normal"),
        dict(ref="docs#88", p="docs", title="Move the changelog", mk="ask", kind="Information needed", result="Your answer starts a new run. It is posted on GitHub with your name.", quote=True,
             ask="Which site should host the changelog, docs or the main site?", run="gh-6d3b", auto=None, host="mini1", at="15:20", since="19m",
             came="pi needs information before a new run can start",
             suggest=None, reason="the issue names neither site",
             blocks="nothing", blocks_short="nothing", spent="$0.08 of its $1.00 limit, on OpenRouter", spent_short="$0.08 of $1.00",
             btns=[("Answer", "comment")], after="Opens a box for your words, then a preview.", prio="normal"),
        dict(ref="billing#260", p="billing", title="Round refunds to the cent", mk="fix", kind="Technical blocker", quote=False, verb="Refused",
             ask="Refused: build3&#39;s network proxy is down.", run="gh-e9a0", host="build3", at="15:30", since="9m",
             came="build3&#39;s setup, not the task: pi-dispatch refused gh-e9a0 at pickup",
             fix="<b>Start the proxy</b> on build3, then <b>Run again</b> on billing#260",
             blocks="nothing", blocks_short="nothing", spent="nothing: refused before spend", spent_short="nothing spent",
             btns=[("Start the proxy", "play"), ("Open build3", "chev-r")], after="Start the proxy is a request to build3&#39;s worker: sent, taken, done or refused.",
             prio="normal", setup=True),
    ],
    "review": [
        dict(ref="api#158", p="api", title="Rotate the staging key", say="PR #162 · 9 of 9 checks passed · waits for a review", meta=["3h"], who="lee"),
        dict(ref="web#521", p="web", title="Empty state when an export is empty", say="PR #529 · checks running, 4 of 9 done", meta=["18m"]),
        dict(ref="2 parts", p="api", title="Export filters, in the API and the page", set=[("api#168", "PR #172 · ready"), ("web#527", "PR #531 · checks running")],
             say="Merged together: api first, then web", meta=["1h", "2 runs"]),
    ],
    "merge": [
        dict(ref="web#516", p="web", title="Sort exports by date", say="PR #523 · approved by sam · checks passed", meta=["52m", "on Claude Max"], merge=True),
    ],
    "done": [
        dict(ref="api#157", p="api", title="Bump the SDK pin", say="Merged 4h ago", meta=["$0.22 on OpenRouter"]),
        dict(ref="web#512", p="web", title="Fix the date picker", say="Merged 09:41", meta=["on Claude Max"]),
    ],
}
DONE_TODAY = 6


def ptag(p):
    return f'<span class="{slot_class("wf-ptag", p)}">{p}</span>'


def by_agent(words, by="the agent"):
    """In full, a part the agent wrote ends with who wrote it, as its folds say it (#1239); an always-on automation's To do,
    its own name (#1462)."""
    return f'{words} <span class="ny__who">· {by}</span>'


# ---------------------------------------------------------------- More from pi: the rest of a request (#1238, #1239)
# The request's own fields, folded under the item: In short (the agent's summary), Details (up to 6 titled sections of plain
# text, each with up to 2 images the attempt kept: #1405), what each choice does, what would change pi's mind, Links (up to 8,
# https, host shown, never fetched) and Checked by pi-dispatch. Images are kept files of the attempt that asked, drawn
# from the console's own address; `img` names the mock drawn in place of the file (shot_svg).
def todo_fields(k=""):
    """What each choice of a To do asks for (#1470): a hold its day and a note, a report what pi named, by the name pi gave it, with
    a note, and the words of one that cannot be done. Each shows while its choice is picked."""
    return f"""<div class="field field-row" data-with="_wait"><div><label for="ny-arr{k}">It comes on</label><input class="input" id="ny-arr{k}" type="date" value="2026-12-12"></div>
    <div><label for="ny-ord{k}">Note, if any</label><input class="input" id="ny-ord{k}" placeholder="Order number"></div></div>
    <div class="field field-row" data-with="_done"><div><label for="ny-ref{k}">Order number</label><input class="input" id="ny-ref{k}"></div>
    <div><label for="ny-in{k}">The day they went in</label><input class="input" id="ny-in{k}" type="date" value="2026-12-09"></div></div>
    <div class="field" data-with="_done"><label for="ny-note{k}">Note</label><textarea class="textarea" id="ny-note{k}" rows="2" placeholder="Anything pi should know"></textarea></div>
    <div class="field" data-with="_words"><label for="ny-cant{k}">What stops you</label><textarea class="textarea" id="ny-cant{k}" rows="2" placeholder="pi plans again with your words"></textarea></div>"""


NEED_MORE = {
    "api#131": dict(
        short="The export limit is 60 a minute, and the issue asks for it both per key and per account. pi can build either in this run; it needs to know which one you mean.",
        details=[
            ("What the issue says", "Exports are limited to 60 a minute. Some customers hit it with one key, others spread it over several. Should the limit be per key or per account?\n\nlee wrote this on 30 Nov. sam replied the same day: per account, because their team shares keys.",
             [("issue-131.png", "84 KB", "issue", "api#131: lee&#39;s question and sam&#39;s reply asking for per account")]),
            ("How the limit is counted today", "The rate limiter counts requests per API key (src/limits/rate.ts, by keyId). Billing meters exports per key too (src/billing/meter.ts). Per account needs a counter by accountId, and a migration for accounts with several keys.",
             [("rate-ts.png", "41 KB", "code", "src/limits/rate.ts, lines 18 to 22: the counter keyed by keyId")]),
            ("What each choice takes", "Per API key: about 40 lines in rate.ts and its tests, in this run.\nPer account: about 40 lines, plus a migration that merges each account&#39;s counters, as a second pull request.", []),
        ],
        effects=[("Per API key", "each key gets its own limit; matches how keys are billed"),
                 ("Per account", "all keys of an account share one limit; simpler, stricter for teams"),
                 ("Something else", "your words go to pi as the answer for this task")],
        change="one account&#39;s keys should share a quota",
        links=[("acme/api#131", "github.com"), ("The rate limiter", "github.com"), ("Billing metering", "github.com")],
        checked=[("Asked", "15:13 UTC by gh-2f6a, Triage new api issues on mini1"), ("Waiting behind it", "1 run, gh-2f9b"),
                 ("Answering holds", "1 job slot; it goes on with the model it drew, on Google AI Ultra, so no dollars")]),
    "web#415": dict(
        short="11 of the 25 flaky browser tests are fixed for $4.71. The other 14 fail the same way, so pi asks for one run with a limit of $8.00 to finish them.",
        details=[("Which tests are left", "The 14 left all time out waiting for the checkout frame (checkout.spec.ts, payment.spec.ts). The 11 fixed had the same timeout: the fix waits for the frame to load instead of a fixed 2 seconds.",
                  [("test-report.png", "58 KB", "tests", "The last test run: 11 passed, 14 timed out on the checkout frame")])],
        effects=[("Approve $8.00", "pi goes on in a new run, with a limit of $8.00 for it"), ("Decline", "pi goes on with no raise, within $5.00: it opens a pull request with the 11 fixes")],
        change="the 14 fail for a different reason than the 11",
        links=[("The flaky test list", "github.com")],
        checked=[("Asked", "15:27 UTC by gh-7b21, Fix frontend issues on mini2"), ("Approving holds", "1 job slot and up to $8.00, on OpenRouter, the model it drew"), ("Declining holds", "1 job slot and up to $5.00, its usual limit")]),
    "docs#93": dict(
        short="The UPS has said RB, replace battery, since 09:40 today. Its self-test held mini1 for 4 minutes; new, it held 20. The batteries are from March 2022.",
        details=[("How to swap them", "1. Leave the UPS on and plugged in.\n2. Open the front panel: one screw at the bottom.\n3. Pull the battery tray out by its tab.\n4. Unplug the red and black leads, red first on, black first off.\n5. Swap both batteries, same way round, and plug the leads back.\n6. Slide the tray in and close the panel. The UPS beeps once.", []),
                 ("What pi read", "What sam pasted on docs#93 at 14:05, from the UPS itself: ups.status OL RB, battery.runtime 240 s, battery.mfr.date 2022/03/14. The UPS manual says that RB means: replace the battery.", [])],
        effects=[("Ordered, not in yet", "it leaves Needs you and waits in In line until the day you give, at most 60 days away, and holds no slot; that day it asks you: Did it arrive?"),
                 ("Done", by_agent("pi writes the new battery&#39;s date and your minutes on mini1&#39;s page, and opens a pull request") + ". One more run, with a limit of $1.00"),
                 ("Can&#39;t do this", by_agent("pi looks for a service that swaps them on site") + ". Your words go to pi: one more run, with a limit of $1.00")],
        change=None,
        links=[("Battery, 12 V 7 Ah, F2, 2 pieces", "batteries.example"), ("The UPS manual, battery page", "ups-maker.example")],
        fields=todo_fields,
        checked=[("Asked", "14:32 UTC by gh-5b3e, docs#93 on mini1"), ("For", "anyone on docs"),
                 ("A report holds", "1 job slot and $1.00, its limit"),
                 ("Your report", "goes to pi and to operators: its number and your note never stand in a comment on docs#93"),
                 ("Cannot check", "that it was done: Done is your word")]),
    "docs#88": dict(
        short="The changelog moves out of the repository&#39;s root. pi needs to know which site hosts it before it moves the file and its links.",
        details=[("Where it could go", "docs.acme.dev builds from docs/ and has a release notes page. The main site builds from site/ and links to the changelog from its footer. Either is one move and a redirect.", [])],
        effects=[("Answer", "your words go to pi as the answer")], change=None, links=[],
        checked=[("Asked", "15:20 UTC by gh-6d3b on mini1"), ("Waiting behind it", "nothing")]),
}
for _t in T["you"]:
    _t.update(NEED_MORE.get(_t["ref"], {}))


# What the council said of a request (#1240): its run, its tally, and each member's role, model, vote in each round, how
# sure, whether it had enough context, cost and reason. WorkCouncilCalm draws the whole run; a request in full (its task)
# folds the votes and reasons under Council. Home's row says only why it came to you.
COUNCIL = {
    "api#131": dict(run="gh-c41e", tally="2 Per API key, 1 Per account", members=[
        ("risk", "claude-opus-5-5", "Per API key", "Per API key", "likely", "yes", "$0.031",
         "The limiter and the billing meter both count by key. Per account needs a migration, which is hard to take back."),
        ("maintainer", "gpt-5.2", "Per account", "Per account", "unsure", "yes", "$0.018",
         "sam asks for per account on the issue. The docs say per key. I cannot tell which one the project wants."),
        ("cost", "claude-haiku-5-5", "Per account", "Per API key", "likely", "yes", "$0.004",
         "Per key is 40 lines in this run. Per account is a second pull request.")]),
    "web#415": dict(run="gh-c52a", tally="Approve, 3 of 3, in shadow", members=[
        ("risk", "claude-opus-5-5", "Approve", "Approve", "likely", "yes", "$0.029", "The raise stays inside the $8.00 its automation allows."),
        ("maintainer", "gpt-5.2", "Approve", "Approve", "sure", "yes", "$0.016", "11 of 25 tests are fixed, and the 14 left fail the same way."),
        ("cost", "claude-haiku-5-5", "Decline", "Approve", "likely", "yes", "$0.004", "A second run would spend the $4.71 again.")]),
}


def council_fold(ref):
    c = COUNCIL[ref]
    votes = "".join(f"<li><b>{role}</b>, {model}: {r2}, {sure}. {why}</li>" for role, model, _, r2, sure, _, _, why in c["members"])
    return fold("Council", f'<ul class="ny__list">{votes}</ul><p class="ny__s">The votes after round 2, in which each member saw the others&#39; first votes. <a class="link" href="#">The council&#39;s own page</a></p>',
                sub=f'the council · {c["tally"]}')


def shot_svg(kind):
    """A mock of a kept image, drawn in place of the file a request names. The console shows the file itself. A screen reader
    hears the caption once, from the figure, and the link's own name."""
    if kind == "issue":
        body = ('<rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">acme/api · Export limit #131</text>'
                '<circle class="av" cx="22" cy="48" r="10"/><text class="t b" x="40" y="45">lee</text><text class="t f" x="62" y="45">commented on 30 Nov</text>'
                '<text class="t" x="40" y="63">Exports are limited to 60 a minute. Some</text><text class="t" x="40" y="77">customers hit it with one key, others</text>'
                '<text class="t" x="40" y="91">spread it over several. Per key or per account?</text>'
                '<circle class="av" cx="22" cy="122" r="10"/><text class="t b" x="40" y="119">sam</text><text class="t f" x="66" y="119">commented on 30 Nov</text>'
                '<rect class="hl" x="36" y="128" width="244" height="18" rx="4"/><text class="t" x="40" y="141">Per account, please: our team shares keys.</text>')
    elif kind == "code":
        lines = [("18", "export function allow(req) {"), ("19", "  const key = req.keyId;"), ("20", "  const n = counter.inc(key);"),
                 ("21", "  return n &lt;= LIMIT_PER_MIN;"), ("22", "}")]
        body = '<rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">src/limits/rate.ts</text><rect class="hl" x="0" y="50" width="320" height="20"/>'
        body += "".join(f'<text class="t f m" x="12" y="{44 + 20 * i}">{n}</text><text class="t m" x="40" y="{44 + 20 * i}">{c}</text>' for i, (n, c) in enumerate(lines))
    else:
        rows = [("ok", "cart.spec.ts", "passed"), ("ok", "login.spec.ts", "passed"), ("bad", "checkout.spec.ts", "timed out"), ("bad", "payment.spec.ts", "timed out")]
        body = '<rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">25 tests: 11 passed, 14 timed out</text>'
        body += "".join(f'<circle class="{k}" cx="20" cy="{48 + 24 * i}" r="5"/><text class="t m" x="34" y="{52 + 24 * i}">{f}</text><text class="t f" x="230" y="{52 + 24 * i}">{w}</text>'
                        for i, (k, f, w) in enumerate(rows))
    return f'<svg class="ny-img" viewBox="0 0 320 160" aria-hidden="true"><rect class="bg" x="0" y="0" width="320" height="160"/>{body}</svg>'


def need_more_parts(t, short=True, effects=True, change=True, full=False):
    """In short and the accordion: the request's own fields, each saying who wrote it. In full (its task), a link carries
    the mark of one that leaves the console, the council's votes have their fold, and an approval says what it cannot do."""
    acc = []
    for i, (title, body, imgs) in enumerate(t.get("details", [])):
        figs = "".join(f"""<figure class="ny__fig"><a class="ny__img" href="#" target="_blank" rel="noopener noreferrer" aria-label="Open {f} full size, in a new tab">{shot_svg(kind)}</a>
  <figcaption>{cap}<span>{f} · {size} · kept by {t["run"]}</span></figcaption></figure>""" for f, size, kind, cap in imgs)
        sub = t.get("author", "the agent") + (f" · {len(imgs)} image{'s' if len(imgs) > 1 else ''}" if imgs else "")
        acc.append(fold(title, f'<p class="ny__body">{body}</p>' + (f'<div class="ny__figs">{figs}</div>' if figs else ""), open_=(i == 0), sub=sub))
    if t.get("effects") and effects:
        acc.append(fold("What each choice does", '<ul class="ny__list">' + "".join(f"<li><b>{c}</b>: {e}</li>" for c, e in t["effects"]) + "</ul>", sub=t.get("author", "the agent")))
    if t.get("change") and change:
        acc.append(fold("What would change pi&#39;s mind", f'<p class="ny__body">If {t["change"]}.</p>', sub=t.get("author", "the agent")))
    if t.get("links"):
        out = f' {sm("globe")}' if full else ""
        acc.append(fold("Links", '<ul class="ny__list">' + "".join(f'<li><a class="link" href="#" rel="noopener noreferrer" target="_blank">{l}</a>{out} <span class="ny__host">{h}</span></li>' for l, h in t["links"]) + "</ul>" +
                        ('<p class="ny__s">Each opens in a new tab. The console never fetches a link, and always shows its host, so a label cannot hide where it goes.</p>' if full else ""),
                        sub=f"{t.get('author', 'the agent')} · {len(t['links'])}"))
    if full and t["ref"] in COUNCIL:
        acc.append(council_fold(t["ref"]))
    if t.get("checked"):
        acc.append(fold("Checked by pi-dispatch", '<dl class="ny__f">' + "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in t["checked"]) + "</dl>", sub="pi-dispatch"))
    if full:
        acc += [fold(title, body, sub=sub_) for title, body, sub_ in t.get("folds", [])]
    short = f'<p class="ny__short"><b>In short</b> {t["short"]}</p>' if t.get("short") and short else ""
    return short + f'<div class="ny__acc">{"".join(acc)}</div>'


def need_more_count(t):
    n_d = len(t.get("details", []))
    n_i = sum(len(d[2]) for d in t.get("details", []))
    n_l = len(t.get("links", []))
    bits = (["In short"] if t.get("short") else []) + [f"{n_d} detail{'s' if n_d != 1 else ''}"] + \
           ([f"{n_i} image{'s' if n_i != 1 else ''}"] if n_i else []) + ([f"{n_l} link{'s' if n_l != 1 else ''}"] if n_l else [])
    return ", ".join(bits)


def need_source(t):
    """Under the request's own words, folded on Home and open on its task: who wrote them, what was done to them, and that nobody
    looked into its images, nor is a tall one whole here: a person must not decide on half a picture."""
    images = any(d[2] for d in t.get("details", []))
    return ('<p class="ny__src">From the agent: plain text, scrubbed for secrets, cut to its bounds, never instructions.' +
            (f' Images are files {t["run"]} kept, shown from the console&#39;s own address and not scrubbed. Each opens full size; a tall one shows only its top here.' if images else "") + '</p>')


def need_more(t, open_=False):
    """More from pi: folded under a Needs you row. None for an item pi-dispatch wrote (a setup problem)."""
    if not t.get("short") and not t.get("details"):
        return ""
    return f'<div class="ny__more">{fold("More from pi", need_more_parts(t) + need_source(t), open_=open_, sub=need_more_count(t))}</div>'


# ---------------------------------------------------------------- the Needs you item (WorkNeedsYou)
# One part, in three sizes: a row of a card (Home's Needs you), a card in a lane (the board), and in full (its task). Its rules are drawn on
# WorkNeedsYou: one mark at its start, a glyph and a word on every tag, the type scale only, rows on surface-2, times
# relative with the exact UTC time on hover, the agent's words quoted and plain, and one solid button a card.
STORY_DATE = "2026-12-09"   # the Work cards' today, Wednesday 9 December 2026 (fixture.py says why it is not its DAY)


def prio_tag(p):
    """Priority as a glyph and a word on a neutral ground: red and yellow keep their meaning (broke, a warning)."""
    if p not in ("blocking", "high"):
        return ""
    return f'<span class="ny__prio" title="Priority: {p}">{sm("flag")}{p.capitalize()}</span>'


def when(t):
    verb, day = t.get("verb", "Asked"), t.get("day", STORY_DATE)
    ago = re.sub(r"h \d+m$", "h", t["since"])  # the console's rule for a time (#1325): whole hours, the instant on hover
    return f'<time class="ny__when" datetime="{day}T{t["at"]}:00Z" title="{verb} {day} {t["at"]} UTC">{ago} ago</time>'


def need_btns(t, solid, most=3):
    out = []
    for i, (text, icon) in enumerate(t["btns"][:most]):
        kind = ""
        if i == 0 and solid:
            kind = "primary" if t.get("setup") else "answer"
        elif i == len(t["btns"]) - 1 and len(t["btns"]) > 2 or (t.get("setup") and i == 1):
            kind = "ghost"
        out.append(btn(text, kind, icon))
    return "".join(out)


def need_steps(t, who=False):
    """A To do's steps (#1470): pi's, in order. A person ticks them, and a press applies at once, both ways; a tick is kept on the
    request for everyone, with who ticked it and how long ago. A step is (words, done) or (words, done, "ops, 14m ago")."""
    n = sum(1 for x in t["steps"] if x[1])
    li = "".join(f'<li{" class=\"is-done\"" if x[1] else ""}><label><input type="checkbox"{" checked" if x[1] else ""}><span>{x[0]}</span>{f'<small class="ny__after">{x[2]}</small>' if len(x) > 2 else ""}</label></li>' for x in t["steps"])
    tail = f'<span class="ny__who">{n} of {len(t["steps"])} done{" · " + t.get("author", "the agent") if who else ""}</span>'
    return f'<ul class="ny__steps" aria-label="Steps, {n} of {len(t["steps"])} done">{li}</ul>{tail}'


NEVER_BUYS = "pi never buys or books"   # pi-dispatch's own words, beside every cost outside it


def todo_facts(t, full=False):
    """What a To do says in place of pi suggests (#1470): its steps, when it is needed, what it costs outside pi-dispatch
    (its own line and currency, never added to Paid) and, in full, whom it is for. Each is optional: one that pi left out
    has no line. Needed by makes it High one day before, which pi-dispatch says."""
    said = lambda w: by_agent(w, t.get("author", "the agent")) if full else w
    rows = [("Steps", need_steps(t, who=full))] if t.get("steps") else []
    rows += [("Needed by", said(t["due"]) + (f'. {t["high"]}' if full and t.get("high") else ""))] if t.get("due") else []
    rows += [("Costs outside", said(t["outside"]) + f". {NEVER_BUYS}")] if t.get("outside") else []
    return rows + ([("For", t["for"])] if full and t.get("for") else [])


def need_choose(t, pick=None, key=""):
    """A request's choices in full, the fields of the picked one, and its one button. pi's suggestion is picked; where it
    suggests nothing, as for a To do, nothing is, and the button is no solid one until a person picks (bundle.css, `[required]`).
    `pick` draws the state after a person picked that choice, and `key` keeps its names and ids apart from the page's."""
    rec = t.get("suggest") or ""
    word_row = lambda c: {"Decline": "decline", "Ask a question back": "_words", "Something else": "_words", "Can&#39;t do this": "_words", "Ordered, not in yet": "_wait", "Done": "_done"}.get(c, "other")   # the rows whose box shows while they are picked
    cap = lambda e: e if re.match(r"(?:gh|gl)-|pi ", e) else e[0].upper() + e[1:]   # an id and pi keep their own case
    on = lambda c: (rec and c.startswith(rec)) or c == pick
    need_one = "" if rec else " required"
    opts = "".join(f"""<label class="ny__opt{' ny__opt--rec' if rec and c.startswith(rec) else ''}"><input type="radio" name="ans-{t["ref"]}{key}" value="{word_row(c)}"{' checked' if on(c) else ''}{need_one}>
  <span><b>{c}</b>{'<em>pi suggests</em>' if rec and c.startswith(rec) else ''}<small>{by_agent(cap(e) + ".") if t["mk"] == "ask" and c != "Something else" else cap(e) + ("" if e.endswith("?") else ".")}</small></span></label>""" for c, e in t["effects"])
    send = {"ask": "Send answer", "todo": t.get("send", "Tell pi")}.get(t["mk"], "Decide")
    glyph = "comment"
    if pick and pick.startswith("Ordered"):   # nothing is told to pi yet, so its button says the day it waits for
        send, glyph = "Wait until Sat 12 Dec", "clock"
    fields = t.get("fields", "")
    return (f'<div class="ny__opts" role="radiogroup" aria-label="Your answer">{opts}</div>{fields(key) if callable(fields) else fields}'
            f'<div class="ny__acts">{btn(send, "answer", glyph)}{btn(t["later"], "ghost", "clock") if t.get("later") else ""}'
            f'<span class="ny__after">{t.get("after_full") or t["after"].replace("Each opens a preview first.", "Opens a preview first.")}</span></div>')


def need_full(t, top, lead):
    """The item in full, on its task: everything Home folds, open; the choices with what each does; one solid Send."""
    choose = need_choose(t) if t.get("effects") and not t.get("setup") else f'<div class="ny__acts">{need_btns(t, True)}</div>'
    sug = (f'<b>{t["suggest"]}</b>, {t["sure"]}: {t["reason"]}.' + (f' It would change its mind if {t["change"]}.' if t.get("change") else "")
           if t.get("suggest") else f'nothing: {t.get("reason", "")}.')
    why = t["came"] + ('. <a class="link" href="#">Their reasons</a>' if "council" in t["came"] and "did not run" not in t["came"] else "")
    first = [("What to do", t["fix"])] if t.get("fix") else todo_facts(t, full=True) if t["mk"] == "todo" else [("pi suggests", by_agent(sug))] if t.get("suggest") or t["kind"] == "Decision" else []
    facts = [("Why you", why)] + ([("Gate", t["gate"])] if t.get("gate") else []) + first + [("Blocks", by_agent(t["blocks"], t.get("author", "the agent"))), ("Spent", t["spent"])]
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in facts)
    short = f'<p class="ny__short"><b>In short</b> {by_agent(t["short"])}</p>' if t.get("short") else ""
    more = need_more_parts(t, short=False, effects=False, change=False, full=True) if (t.get("details") or t.get("links") or t.get("checked")) else ""
    more += need_source(t) if t.get("details") else ""
    return f"""<div class="ny ny--full">{top}
  <b class="ny__t">{t["title"]}</b>
  {lead}
  {short}
  <dl class="ny__f">{dl}</dl>
  {choose}
  {more}
</div>"""


GROUPS3 = ("Decide", "Do", "Approve a change")


def group_of(t):
    """Which of the three a request is (#1573), by its kind: its mark says it for all but a change to a protected file."""
    return "Approve a change" if t["kind"] == "Approve a change" else "Do" if t["mk"] in ("todo", "fix") else "Decide"


def grouped(t):
    """The group before the kind, in full on its task, where no tab over the item says it."""
    return " · ".join(dict.fromkeys((group_of(t), t["kind"])))


def need_head(t, size="row"):
    """An item's top line and its lead: what it is and how long it waited, then what it says first."""
    by = t.get("by") or pi_avatar("sm") + f'pi asked in {code(t["run"])}'
    by += f', {t["auto"]}' if t.get("auto") else ""
    by += f' on {t["host"]}' if t.get("host") else ""
    if t.get("quote"):
        lead = f'<blockquote class="ny__q"><p>&#8220;{t["ask"]}&#8221;</p><footer>{by}</footer></blockquote>'
    else:
        lead = f'<p class="ny__lead">{t["ask"]}</p>'
    # A row's group is the tab it stands under; in full it stands before the kind, and a lane card is narrow: its kind has a line of its own.
    kind = f'<span class="ny__kind">{t["kind"] if size == "row" else grouped(t) if size == "full" else group_of(t)}</span>'
    top = (f'<div class="ny__top">{mark(t["mk"])}{ptag(t["p"]) if t.get("p") else ""}<span class="ny__ref">{t["ref"]}</span>'
           f'{kind}{prio_tag(t.get("prio"))}{for_one(t)}{when(t)}</div>')
    if t.get("linked"):
        top += f'<p class="ny__s">Linked task <a class="link" href="#">{t["linked"]}</a></p>'
    if size == "card":
        top += f'<p class="ny__s">{t["kind"]}</p>'
    if t.get("result"):
        lead += f'<p class="ny__s">{t["result"]}</p>'
    if size != "full" and t.get("links"):
        label, host = t["links"][0]
        lead += f'<p class="ny__s">Evidence · <a class="link" href="#">{label}</a> <span class="ny__host">{host}</span></p>'
    return top, lead


def for_one(t):
    """A To do for one named person (#1470) says so on every size; one for anyone of the project says it in full alone."""
    w = t.get("for", "")
    return f'<span class="wf-tag" title="For {w}; every operator sees it, and any may report it">For {w}</span>' if w and not w.startswith("anyone") else ""


def need(t, size="row", solid=False):
    """One Needs you item. size: "row" for a card's rows (Home), "card" for a lane (the board), "full" for its task."""
    top, lead = need_head(t, size)
    if size == "full":
        return need_full(t, top, lead)
    if size == "card":
        if t["mk"] == "todo":   # a To do (#1470): how far, by when, and what it costs outside pi-dispatch; what pi left out has no line
            steps = t.get("steps", [])
            bits = ([f'Steps {sum(1 for x in steps if x[1])} of {len(steps)}'] if steps else []) + ([f'needed by {t["due_short"]}'] if t.get("due_short") else [])
            sug = (f'<p class="ny__s">{sm("box")}{" · ".join(bits)}</p>' if bits else "") + (f'<p class="ny__s">{sm("spend")}{t["outside_short"]}. {NEVER_BUYS}</p>' if t.get("outside_short") else "")
        elif t.get("fix") or t.get("always"):   # a fix says what to do; an always-on automation suggests nothing
            sug = ""
        elif t.get("suggest"):
            sug = f'<p class="ny__s">pi suggests <b>{t["suggest"]}</b>, {t["sure"]}</p>'
        else:
            sug = '<p class="ny__s">No recommendation supplied</p>' if t["kind"] == "Decision" else ""
        blocks = f'<p class="ny__s">{sm("chain")}Blocks {t["blocks_short"]}</p>' if t["blocks_short"] != "nothing" else ""
        if t.get("short") or t.get("details"):
            blocks += f'<p class="ny__s">{sm("layers")}More on its task: {need_more_count(t)}</p>'
        return f"""<article class="tk ny ny--card">{top}
  <b class="ny__t">{t["title"]}</b>
  {lead}
  {sug}{blocks}
  <div class="ny__acts">{need_btns(t, True, most=2)}</div>
  <p class="tk__meta"><span>{t["spent_short"]}</span><span>{code(t["run"])}</span>{t.get("other", "")}</p>
</article>"""
    if t.get("fix"):
        first = [("What to do", t["fix"])]
    elif t["mk"] == "todo":
        first = todo_facts(t)
    elif t.get("suggest"):
        first = [("pi suggests", f'<b>{t["suggest"]}</b>, {t["sure"]}: {t["reason"]}')]
    else:
        first = [("pi suggests", "No recommendation supplied")] if t["kind"] == "Decision" else []
    facts = [("Why you", t["came"])] + first + [("Blocks", t["blocks"]), ("Spent", t["spent"])]
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in facts)
    return f"""<li class="ny">{top}
  <b class="ny__t">{t["title"]}</b>
  {lead}
  <dl class="ny__f">{dl}</dl>
  {need_more(t)}
  <div class="ny__acts">{need_btns(t, solid)}<span class="ny__after">{t["after"]}</span></div>
</li>"""


# What a viewer reads of a request in place of its words (needs-you.mjs NEED_VIEWER_TEXT), with how the council decided
# where one looked (#1240: the council's outcome, never its votes' words). A question in words, docs#88's, has no council.
VIEWER_OUTCOME = {"api#131": "The council split, so a person decides this.", "web#415": "The council is in shadow, so a person decides this."}


def viewer_line(t):
    if t["mk"] == "todo":
        steps = t.get("steps", [])
        known = ([f"{sum(1 for x in steps if x[1])} of {len(steps)} steps done"] if steps else []) + ([f'needed by {t["due_short"]}'] if t.get("due_short") else [])
        return f'A person has something to do for this{": " + ", ".join(known) if known else ""}. Only an operator sees the rest.'
    return VIEWER_OUTCOME.get(t["ref"], "A person decides this.") + " Only an operator sees the rest."


def as_viewer(t):
    """An item as a viewer reads it: what it is, how long it has waited, and the council's outcome."""
    return f'<li class="ny">{need_head({**t, "for": ""})[0]}<p class="ny__s">{viewer_line(t)}</p></li>'   # whom a To do is for is an operator's


def limits_only(meta):
    """A running task's numbers without its spend, which is said once the run ends (the owner's decision of 11 Dec)."""
    return [re.sub(r"^\$[0-9.]+ of (\$[0-9.]+)(.*)$", r"limit \1\2", x) for x in meta]


def task_card(t, lane, open_=False, compact=False):
    """One task on the board: project and reference, title, one sentence, and its numbers."""
    if lane == "you":
        return need(t, "card")
    tone = {"line": "idle", "work": "running", "you": "parked", "review": "attention", "merge": "ok", "done": "ok"}[lane]
    mk = t.get("mk") or ("ready" if lane in ("merge", "done") else None)
    top = f'<div class="tk__top">{mark(mk)}{ptag(t["p"])}<span class="tk__ref">{t["ref"]}</span>'
    if t.get("crit"):
        top += f'<span class="tk__flag" title="On the launch path">{sm("flag")}launch</span>'
    top += prio_tag(t.get("prio"))
    # pi holds every task unless a person does: only a person's avatar is drawn, so a card says when it waits on someone.
    top += (f'<span class="tk__who">{person(t["who"], "sm")}</span>' if t.get("who") else "") + "</div>"
    body = f'<b class="tk__t">{t["title"]}</b>'
    glyph = {"line": t.get("icon", "hourglass"), "work": "running", "review": "pr", "merge": "done", "done": "done"}[lane]
    body += f'<p class="tk__say tone-{tone}">{sm(glyph)}<span>{t["say"]}</span></p>'
    if t.get("step"):
        n, of = t["step"]
        label = t.get("steplabel", "step")
        body += f'<div class="tk__prog">{pbar(n / of, "running", label=f"{label} {n} of {of}", h=6)}<small>{label} {n} of {of}</small></div>'
    if t.get("set"):
        body += '<ul class="tk__parts">' + "".join(f'<li><span class="tk__ref">{r}</span><span>{w}</span></li>' for r, w in t["set"]) + "</ul>"
    if t.get("act") and not compact:
        body += f'<div class="tk__acts">{btn(t["act"], "", "play")}<span class="tk__note">skips the date, not the limits</span></div>'
    if t.get("merge") and not compact:
        body += f'<div class="tk__acts">{btn("Merge on GitHub", "primary", "pr")}<span class="tk__note">merging is yours, on the forge</span></div>'
    meta = limits_only(t.get("meta", [])) if lane == "work" else t.get("meta", [])
    if meta and not compact:
        body += '<div class="tk__meta">' + "".join(f"<span>{x}</span>" for x in meta) + "</div>"
    cls = "tk" + (" tk--open" if open_ else "")
    return f'<article class="{cls}">{top}{body}</article>'


def lane_col(key, name, tone, glyph, hint, tasks, folded=False, open_ref=None, also=""):
    n = DONE_TODAY if key == "done" else len(tasks)
    if folded:
        return f"""<section class="ln" aria-label="{name}, {n}">
  <div class="ln__h tone-{tone}">{sm(glyph)}<h3>{name}</h3><span class="ln__n">{n}</span></div>
  <p class="ln__hint">{hint}</p>
  <a class="link" href="#">Show {n}</a>
</section>"""
    cards = "".join(task_card(t, key, open_=t["ref"] == open_ref) for t in tasks)
    add = f'<a class="ln__add" href="#">{sm("plus")}New task</a>' if key == "line" else ""
    cls = "ln ln--you" if key == "you" else "ln"  # Needs you is shaded: the one lane a person moves
    return f"""<section class="{cls}" aria-label="{name}, {n}">
  <div class="ln__h tone-{tone}">{sm(glyph)}<h3>{name}</h3><span class="ln__n">{n}</span></div>
  <p class="ln__hint">{hint}</p>
  <div class="ln__cards">{cards}</div>{also}{add}
</section>"""


def board(open_ref=None, id_="p-wb-board", also_you=""):
    cols = "".join(lane_col(k, n, t, g, h, T[k], folded=(k == "done"), open_ref=open_ref, also=also_you if k == "you" else "") for k, n, t, g, h in LANES)
    return f'<div class="lanes" id="{id_}" data-panel role="region" aria-label="The board, by lane">{cols}</div>'


def toolbar(new=True):
    projs = '<div class="seg" role="group" aria-label="Project"><button aria-pressed="true">All</button>' + "".join(
        f'<button aria-pressed="false">{p}</button>' for p, _ in SIDEBAR_PROJECTS) + "</div>"
    who = ('<div class="seg" role="group" aria-label="Who works on it"><button aria-pressed="true">Everyone</button>'
           '<button aria-pressed="false">pi</button><button aria-pressed="false">People</button></div>')
    search = f'<label class="search">{ic("search", "ic ic--sm")}<input type="search" placeholder="Number or title" aria-label="Search tasks"></label>'
    return f"""<div class="wf-tools">
  {views(["Board", "List", "Timeline"], "Board")}
  <div class="wf-tools__f">{search}{projs}{who}</div>
</div>"""


# ---------------------------------------------------------------- shared parts: a table, numbers, a list, a sentence, a note
def wt(headers, rows, cls=""):
    th = "".join(f'<th scope="col"{" class=num" if n else ""}>{h}</th>' for h, n in headers)
    tr = "".join("<tr>" + "".join(f'<td{" class=num" if headers[i][1] else ""}>{c}</td>' for i, c in enumerate(r)) + "</tr>" for r in rows)
    return f'<div class="wt-wrap"><table class="wt{(" " + cls) if cls else ""}"><thead><tr>{th}</tr></thead><tbody>{tr}</tbody></table></div>'


def stat(label, value, sub="", tone=""):
    return f'<div class="wf-stat{(" tone-" + tone) if tone else ""}"><span>{label}</span><b>{value}</b>{f"<small>{sub}</small>" if sub else ""}</div>'


def stats(items, id_=""):
    i = f' id="{id_}" data-panel' if id_ else ""
    return f'<div class="wf-stats"{i}>' + "".join(stat(*x) for x in items) + "</div>"


def li(icon, title, small=""):
    return f'<li>{sm(icon)}<span><b>{title}</b>{f"<small>{small}</small>" if small else ""}</span></li>'


def nexts(items):
    return '<ul class="wf-next">' + "".join(li(*x) for x in items) + "</ul>"


def say(text, tone="", m=None):
    lead = mark(m) + " " if m else ""
    return f'<p class="wf-say{(" tone-" + tone) if tone else ""}">{lead}<span>{text}</span></p>'


def acts(*b):
    return f'<div class="tk__acts">{"".join(b)}</div>'


def note(t):
    return f'<p class="wf-sys__l">{t}</p>'


# ---------------------------------------------------------------- the task panel (right side), as Stride and Linear have
# The steps acme/web's frontend-fix skill declares in its SKILL.md frontmatter (#1355): id, name, the skill a step calls
STEPS_WEB_DECL = [("read", "Read the issue and the code", ""), ("reproduce", "Reproduce it in a browser", ""), ("fix", "Change the code", ""),
                  ("check", "Run the browser tests", "playwright-check"), ("open-pr", "Open the pull request", "screenshot-diff")]
STEPS_WEB = [n for _, n, _ in STEPS_WEB_DECL]


def steps_list(steps, now):
    out = []
    for i, s in enumerate(steps):
        st = "done" if i < now else ("now" if i == now else "next")
        glyph = {"done": "done", "now": "running", "next": "minus"}[st]
        out.append(f'<li class="wf-step wf-step--{st}">{sm(glyph)}<span>{s}</span></li>')
    return f'<ol class="wf-steps">{"".join(out)}</ol>'


def props(pairs):
    return '<dl class="wf-props">' + "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in pairs) + "</dl>"


def fold(title, body, open_=False, sub=""):
    return (f'<details class="wf-fold"{" open" if open_ else ""}><summary>{sm("chev-r")}<b>{title}</b>'
            f'{f"<span>{sub}</span>" if sub else ""}</summary><div class="wf-fold__b">{body}</div></details>')


def task_panel():
    steps = steps_list(STEPS_WEB, 2)
    hood = props([("Run", code("gh-8d14") + " · attempt 1"), ("Machine", "mini1, local · 2 of 4 slots busy"),
                  ("Model", code("openai/gpt-6.2-sol") + ", drawn from strong"), ("Session", code("pi/issue-520"))])
    return f"""<aside class="wf-panel" id="p-wb-panel" data-panel aria-label="Task web#520">
  <div class="wf-panel__top"><span class="tk__ref">web#520</span><a class="btn btn--sm btn--ghost" href="#">Open page{sm("chev-r")}</a><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <h2 class="wf-panel__t">Date format for exports</h2>
  <p class="wf-now tone-running">{sm("running")}<span><b>Change the code</b> · step 3 of 5 · 14m</span></p>
  {props([("Status", badge("running", "Working")), ("Project", ptag("web") + " acme/web"), ("Who", pi_avatar("sm") + " pi, flow fix"),
          ("Started by", '<a class="link" href="#">Fix frontend issues</a>'), ("Model", "gpt-6.2-sol on ChatGPT Pro, drawn from its pool"), ("Limit", "no dollars on a plan; up to $20.00 at list price, said when the run ends"), ("On the roadmap", "Now, in web")])}
  <h3 class="wf-h3">What pi is doing</h3>
  <p class="wf-hint">The steps web&#39;s frontend-fix skill declares in its SKILL.md, at 9c1e2f4 (#1355). pi says which one it is on. Another repository&#39;s skill declares its own.</p>
  {steps}
  <div class="wf-panel__acts">{btn("Message pi", "", "steer")}{btn("Cancel", "danger", "cancel")}</div>
  <h3 class="wf-h3">Story</h3>
  <ol class="wf-story">
    <li><span>14:58</span><span>pi started, from the label <b>pi:frontend</b> sam added</span></li>
    <li><span>15:02</span><span>Reproduced: dates in exports use the server&#39;s locale</span></li>
    <li><span>15:09</span><span>Changed 3 files; the failing test passes</span></li>
  </ol>
  {fold("Under the hood", hood, sub="run, machine, model")}
</aside>"""


# ---------------------------------------------------------------- style
# The shell's rules (the sidebar, the top line and head, cards, marks, lanes and the task card, facts, steps and folds,
# the columns and the state tiles) live in components/bundle.css since #1356, and so do the Needs you item's, Home's and,
# since #1357, the task pages' (the side panel, tables, step strips, setting rows) and the New task dialog's, and since
# #1359 the Automations list's, so the console can paste them; what stays here is each page's own.


# ---------------------------------------------------------------- shared pieces of Home
def composer(id_="p-wh-new", placeholder="Describe a task in a sentence. pi drafts the issue, you confirm it.", text="", big=True):
    chips = "".join(f'<a class="wf-chip" href="#">{sm(i)}{t}</a>' for i, t in
                    [("failed", "Fix a bug"), ("done", "Add tests"), ("rerun", "Update dependencies"), ("pr", "Review a pull request"), ("edit", "Write docs")])
    return f"""<section class="wf-compose{' wf-compose--big' if big else ''}" id="{id_}" data-panel>
  <label class="wf-compose__l" for="{id_}-t">{pi_avatar()}<span>What should pi do next?</span></label>
  <textarea class="wf-compose__t" id="{id_}-t" rows="2" placeholder="{placeholder}">{text}</textarea>
  <div class="wf-compose__row">
    <span class="wf-pick">{ic("folder", "ic ic--sm")}Project <b>web</b>{ic("chev", "ic ic--sm")}</span>
    <span class="wf-compose__hint">or add the label <code>pi:fix</code> on the forge, as before</span>
    {btn("Write the task", "primary", "edit", sm=False)}
  </div>
  <div class="wf-chips" aria-label="Start from">{chips}</div>
</section>"""


def tiles(id_="p-wh-counts"):
    data = [("you", "Needs you", "parked", "4", "the first blocks the launch path"), ("work", "Working", "running", "3", "one fixes its own checks"),
            ("review", "In review", "attention", "3", "1 ready to merge"), ("done", "Done today", "ok", "6", "$0.86 paid; 4 ran on plans")]
    out = "".join(f'<a class="wf-tile tone-{t}" href="#"><span class="wf-tile__l">{l}</span><b>{n}</b><small>{s}</small></a>' for k, l, t, n, s in data)
    return f'<div class="wf-tiles" id="{id_}" data-panel>{out}</div>'


def you_row(t, full=True, solid=False):
    """A Needs you item as a row of a card (Home). The card has one solid button: the first row's."""
    return need(t, "row", solid=solid)


def meta_of(t):
    """A running task's time and its limit, and that its spend comes when the run ends."""
    return limits_only(t["meta"]) + ["spent: shown when the run ends"]


def work_row(t):
    n, of = t["step"]
    label = t.get("steplabel", "step")
    return f"""<li class="wf-row">
  <div class="wf-row__m"><div class="tk__top">{mark()}{ptag(t["p"])}<span class="tk__ref">{t["ref"]}</span></div>
    <b class="wf-row__t">{t["title"]}</b>
    <p class="tk__say tone-running">{sm("running")}<span>{t["say"]}</span></p>
    <div class="tk__prog">{pbar(n / of, "running", label=f"{label} {n} of {of}", h=6)}<small>{label} {n} of {of}</small></div></div>
  <div class="wf-row__n">{"".join(f"<span>{x}</span>" for x in meta_of(t))}</div>
</li>"""


ACTIVITY = [
    ("8m ago", "pr", "pi opened <b>PR #529</b> for web#521, Empty state when an export is empty"),
    ("9m ago", "refused", "Refused: <b>billing#260</b> on build3, whose network proxy is down"),
    ("15m ago", "done", "sam approved <b>PR #523</b>: web#516 is ready to merge"),
    ("19m ago", "parked", "pi asked about <b>docs#88</b>: it could not tell which site"),
    ("20m ago", "bolt", "<b>triage</b>, always on, asked a question on its page"),
    ("23m ago", "fleet", "A council looked at <b>api#131</b>"),
    ("26m ago", "parked", "pi asked about <b>api#131</b>"),
    ("30m ago", "failed", "2 checks failed on <b>PR #167</b>; pi is fixing them, try 1 of 3"),
    ("41m ago", "running", "pi started <b>web#520</b> from the label sam added"),
]


def activity(id_="p-wh-activity", n=7, home=False):
    rows = "".join(f'<li><span class="wf-act__t">{t}</span>{sm(g)}<span>{s}</span></li>' for t, g, s in ACTIVITY[:n])
    foot = ""
    if home:
        # Agent writes today (an operator's): confirmed writes per machine; one not read says so, never 0.
        foot = (always_on() + f'<p class="wf-sys__l">{sm("shield")}Agent writes today on mini1, UTC today, local audit only: 4 confirmed applied writes. '
                '<a class="link" href="#">Open this host&#39;s agent audit history</a></p>')
    return wcard("What pi did", f'<ol class="wf-act">{rows}</ol>{foot}<a class="link" href="#">All activity</a>', sub="newest first", id_=id_,
                 end=f'<span class="live live--sm" role="status"><span class="dot"></span>Live</span>')


# The words of the plan of #1310, which WorkGoalTasksCalm, WorkRoadmapCalm and this page draw (gen_work3 `PLAN` has its tasks; its last bar on
# api's timeline ends on 21 Dec, 25 days before its date, 15 Jan). The billing launch is the project's own goal, not this.
PLAN_WORDS = "A customer can schedule an export, and gets it by mail."


def coming_up(id_="p-wh-next"):
    rows = [("api#163", "api", "Retry exports on HTTP 429", "in line: waits for a free machine"),
            ("api#147", "api", "Cursor pagination for /exports", "next on api&#39;s roadmap"),
            ("web#441", "web", "Empty states for exports", "next on web&#39;s roadmap")]
    li = "".join(f'<li>{ptag(p)}<span><b>{t}</b><small>{r} · {w}</small></span></li>' for r, p, t, w in rows)
    now = [("api", "api#131 waits for you, api#165 being worked", "and 3 more"), ("web", "web#415 waits for you, web#520 being worked", ""),
           ("billing", "billing#261 being worked", "")]
    nl = "".join(f'<li>{ptag(p)}<span><b>Now</b><small>{r}{" " + more if more else ""} · <a class="link" href="#">Its roadmap</a></small></span></li>' for p, r, more in now)
    return wcard("Coming up", f"""<ul class="wf-next">{li}</ul>
  <h3 class="wf-h3">Now on each roadmap</h3><ul class="wf-next">{nl}</ul>
  <p class="wf-goal">{sm("flag")}<span><b>api&#39;s plan, by 15 Jan:</b> {PLAN_WORDS} 0 of 4 done, 25 days of slack. First: api#176, not started. <a class="link" href="#">Its roadmap</a></span></p>""",
                 sub="from your roadmaps", id_=id_, end=f'<a class="link" href="#">Timeline</a>')


# ---------------------------------------------------------------- WorkHome
# What triage, always on, asks on its page: its own words, which Home's row, the board's card, Tasks > Needs you and its
# page quote for an operator (the owner's decision of 15 Dec, #1462: Home drew a question in words as its cue alone, so
# five questions of one automation were five rows alike).
TRIAGE_ASKS = "New issues about the export page: should I label them for api, or for web?"

# Rows Home's Needs you draws beside the tasks' five (#1356's carry-over), in the console's words (panels/overview.mjs):
# a failed job with Retry, an always-on automation in a crash loop, a wait only a person can clear and an always-on
# automation's question, in its words. Then a project's roadmap that waits for a person (#1254, #1357). With the five tasks
# that is NEEDS; Home shows the 5 most urgent (Blocking, then High, then the oldest).
HOME_MORE = [
    dict(ref="api&#39;s roadmap", p="api", title="One move waits for you", mk="decide", kind="Roadmap", quote=False, verb="Asked",
         ask="api&#39;s roadmap asks to move api#170 into Now.", run="gh-06a1", host="mini1", at="06:02", since="9h 37m",
         came="only a person moves an item into Now",
         fix="<b>Decide</b>: move it, or keep things as they are. It is on the launch path, says the roadmap automation", blocks="nothing", blocks_short="nothing",
         spent="$0.31 for this morning&#39;s update", spent_short="$0.31",
         btns=[("Decide", "flag")], after="Decide opens it on the roadmap. Moving it starts no run.", prio="normal", setup=True),
    dict(ref="gh-7c21", p="web", title="Cache the export list", mk="fix", kind="Failed job", quote=False, verb="Failed",
         ask="Failed: gh-7c21 stopped on its second attempt.", run="gh-7c21", host="mini2", at="14:49", since="50m",
         came="a failed job stays in its queue until a person retries or removes it",
         fix="<b>Retry</b> it, or <b>Remove</b> it from its queue", blocks="nothing", blocks_short="nothing",
         spent="$0.62 over 2 attempts", spent_short="$0.62",
         btns=[("Retry", "rerun"), ("Open the run", "chev-r")],
         after="It holds 1 job slot and $5.00 (the per-job cap) in each dollar window that applies, until it settles.", prio="normal", setup=True),
    dict(ref="ops-desk", p="", title="ops-desk resident in a crash loop", mk="fix", kind="Always on", quote=False, verb="Stopped",
         ask="Stopped at 15:18 after 5 failures in 10 minutes. Resume starts it from its entry.", run="res-ops", host="mini1", at="15:18", since="21m",
         came="an always-on automation in a crash loop stays stopped until a person resumes it",
         fix="<b>Resume</b> it once the cause is fixed; its page has the last crash", blocks="nothing", blocks_short="nothing",
         spent="$0.40 of its $2.00 day", spent_short="$0.40 of $2.00",
         btns=[("Resume", "play"), ("Open its page", "chev-r")], after="Resume opens a preview first.", prio="normal", setup=True),
    dict(ref="claude-team", p="", title="claude-team needs signing in again", mk="fix", kind="Waits for you", quote=False, verb="Waiting since",
         ask="claude-team needs signing in again; 3 jobs wait.", run="gh-91d2", host="mini1", at="15:31", since="8m",
         came="only a person can sign in again; the jobs wait until someone does",
         fix="<b>Sign in again</b> on Connections; the 3 jobs start once it answers", blocks="3 scheduled jobs, none of them a task", blocks_short="3 jobs",
         spent="nothing: they wait before spend", spent_short="nothing spent",
         btns=[("Open Connections", "chev-r")], after="Signing in happens on Connections.", prio="normal", setup=True),
    dict(ref="triage", p="", title="triage resident asks", mk="ask", kind="Information needed", result="Your answer goes to the automation. No run starts.", quote=True, verb="Asked",
         ask=TRIAGE_ASKS, by=f'{sm("bolt")} triage asked on its page', run="res-triage", host="mini2", at="15:19", since="20m",
         came="an always-on automation asked a person on its page",
         reason="an always-on automation&#39;s question carries no suggestion", blocks="nothing", blocks_short="nothing",
         spent="$0.84 of its $3.00 day", spent_short="$0.84 of $3.00",
         btns=[("Answer", "comment"), ("Open its page", "chev-r")], after="Answer opens it on its page. Its answer starts no run and spends nothing.", prio="normal"),
]

# Always on (#1356's carry-over), as the console draws it (panels/residents.mjs RESIDENT_STATE_WORDS, its chip): each
# automation that runs all the time with its state (its tone and glyph), its questions, one line and its machine; waiting
# first, then problems, then by name; 6 at most, then how many more in Always on. The line is its state's sentence, or a
# running one's page words, which are an operator's; a viewer reads the state's sentence.
ALWAYS = [("triage", "running", "running", "Running", "1 question", "sorting new api and web issues", "mini2"),
          ("ops-desk", "failed", "failed", "Crash loop", "", "Stopped at 15:18 after 5 failures in 10 minutes", "mini1"),
          ("docs-bot", "running", "running", "Running", "", "writing the changelog", "build3"),
          ("inbox-desk", "running", "running", "Running", "", "sorting new support issues", "mini1"),
          ("labeler", "running", "running", "Running", "", "applying the labels triage asks for", "mini2"),
          ("lint-desk", "running", "running", "Running", "", "watching web&#39;s pull requests", "mini2"),
          ("release-desk", "attention", "pause", "Paused", "", "Paused by ops at 14:02", "mini1")]


def always_on(words=True):
    def one(n, t, g, state, asks, line, h):
        bits = [state] + ([asks] if asks else []) + ([line] if line and words else []) + [h]
        return f'<a class="chip tone-{t}" href="#" title="{n}: {" · ".join(bits)}">{sm(g)}<b>{n}</b><span>{" · ".join(bits)}</span></a>'
    return f'<h3 class="wf-h3">Always on</h3><div class="wf-chips">{"".join(one(*x) for x in ALWAYS[:6])}<a class="link" href="#">+{len(ALWAYS) - 6} in Always on</a></div>'


def waiting_panel(title, issues, sentence, id_=""):
    """A Home panel whose source is not built yet (#1356): its title, and one tile naming the issue that fills it."""
    return wcard(title, state_tile(None, f"Waits for {issues}", sentence), id_=id_)


# What ran and what is next, on Home (#1476): every run Home's other cards name, by project and lane. Kinds: done, run,
# parked (waits for a person: a bar, then a dotted tail to now), failed, ref (refused), next (in line, after now).
HOME_RUNS = [
    ("api", 0, "parked", "14:47", "15:13", "gh-2f6a", "api#131 asked you at 15:13"),
    ("api", 1, "run", "15:36", None, "gh-5e7a", "api#165, running on mini2"),
    ("api", 1, "next", 6, None, "api#163", "when a machine is free"),
    ("web", 0, "failed", "14:31", "14:49", "gh-7c21", "Cache the export list, failed at 14:49"),
    ("web", 0, "run", "15:25", None, "gh-8d14", "web#520, running on mini1"),
    ("web", 1, "done", "14:58", "15:31", "gh-4d71", "web#521, opened PR #529"),
    ("web", 1, "next", 4, None, "web#433", "after web#415, which waits for you"),
    ("web", 2, "done", "14:29", "14:47", "gh-4c2e", "web#516, PR #523"),
    ("web", 2, "parked", "15:06", "15:27", "gh-7b21", "web#415 asked you at 15:27"),
    ("billing", 0, "done", "14:22", "14:48", "gh-ebd7", "billing#259"),
    ("billing", 0, "run", "14:58", None, "gh-3c90", "billing#261, running on build3"),
    ("billing", 1, "ref", "15:30", None, "gh-e9a0", "billing#260, refused at 15:30: build3&#39;s network proxy is down"),
    ("docs", 0, "parked", "15:01", "15:20", "gh-6d3b", "docs#88 asked you at 15:20"),
    ("docs", 1, "parked", "14:11", "14:32", "gh-5b3e", "docs#93, a To do for you since 14:32"),
]


def run_summary(runs=HOME_RUNS):
    """The run timeline as a summary (#1476): one row per project, each run a thin bar on its lane, no words on the bars.
    Left of now what ran, right of now what is in line, dashed. A bar is a link to its run, and says what it was on hover
    and focus. Under it one sentence counts the window. The Timeline page draws the same runs in full, with their names."""
    import gen_overview as ov
    pc = lambda t: ov.pc(ov.m(t))
    span = lambda mins: ov.pc(ov.m("13:15") + mins) - ov.pc(ov.m("13:15"))
    now, pitch = ov.NOWX, 9
    grid = "".join(f'<line class="tg" x1="{pc(t):.2f}%" x2="{pc(t):.2f}%" y1="0" y2="100%"/>' for t in ("13:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30"))
    rows = []
    for p in dict.fromkeys(r[0] for r in runs):
        mine = [r for r in runs if r[0] == p]
        h = (max(r[1] for r in mine) + 1) * pitch + 9
        marks = []
        for _, lane, kind, a, b, rid, what in mine:
            y = 6 + lane * pitch
            tip = f"{rid}, in line: {what}" if kind == "next" else f"{rid}: {what}"
            if kind == "ref":
                shape = f'<circle class="rsum-ref" cx="{pc(a):.2f}%" cy="{y + 3}" r="4"><title>{tip}</title></circle>'
            else:
                x0 = now + span(a) if kind == "next" else pc(a)
                w = span(12) if kind == "next" else (now if b is None else pc(b)) - x0
                cls = {"done": "tp--ok", "run": "tp--run", "parked": "tp--parked", "failed": "tp--failed", "next": "tp--wait"}[kind]
                shape = f'<rect class="{cls}" x="{x0:.2f}%" y="{y}" width="{max(w, 0.6):.2f}%" height="6" rx="3"><title>{tip}</title></rect>'
            marks.append(f'<a href="#" aria-label="{tip}">{shape}</a>')
            if kind == "parked":
                marks.append(f'<line class="tail" x1="{pc(b):.2f}%" x2="{now:.2f}%" y1="{y + 3}" y2="{y + 3}"/>')
        fut = f'<rect class="tl-future" x="{now:.2f}%" y="0" width="{100 - now:.2f}%" height="100%"/>'
        nl = f'<line class="tnow" x1="{now:.2f}%" x2="{now:.2f}%" y1="0" y2="100%"/>'
        rows.append(f'<span class="rsum__lbl">{ptag(p)}</span><svg class="rsum__r" height="{h}" role="img" aria-label="{p} runs">{fut}{grid}{nl}{"".join(marks)}</svg>')
    # A narrow card keeps the whole hours that stand clear of now; the rest come back where there is room.
    near = lambda t: abs(ov.m(t) - ov.m("15:39")) < 30
    axis = "".join(f'<text class="tax{" tax--wide" if t.endswith(":30") or near(t) else ""}" x="{pc(t):.2f}%" y="14" text-anchor="middle">{t}</text>'
                   for t in ("13:30", "14:00", "14:30", "15:00", "16:00", "16:30"))
    axis += (f'<rect class="tnowcap" x="{now:.2f}%" y="2" width="46" height="18" rx="9" transform="translate(-23 0)"/>'
             f'<text class="tnowcap-t" x="{now:.2f}%" y="15" text-anchor="middle">15:39</text>')
    rows.append(f'<span></span><svg class="rsum__r rsum__r--axis" height="24" aria-hidden="true">{axis}</svg>')
    n = lambda k: sum(1 for r in runs if r[2] == k)
    ran = sum(1 for r in runs if r[2] != "next")
    nxt = [(r[5], r[6]) for r in runs if r[2] == "next"]
    projects = len(dict.fromkeys(r[0] for r in runs))
    say = (f'<p class="rsum__sum"><b>Since 13:15, {ran} runs in {projects} projects.</b> {n("run")} running, {n("parked")} waiting for you, '
           f'{n("done")} done, {n("failed")} failed, {n("ref")} refused. Next: ' + "; ".join(f"{a} {w}" for a, w in nxt) + ".</p>")
    key = ('<p class="keyrow"><span><i class="lg lg--ok"></i>Done</span><span><i class="lg lg--run"></i>Running</span>'
           '<span><i class="lg lg--parked"></i>Waits for you</span><span><i class="lg lg--failed"></i>Failed</span>'
           '<span><i class="lg lg--ref"></i>Refused</span><span><i class="lg lg--wait"></i>In line</span></p>')
    return f'<div class="rsum">{"".join(rows)}</div>{say}{key}'


def home_runs(id_="p-wh-runs"):
    """What ran, and what is next (#1476): the run timeline as a summary. Timeline opens it in full, with its names on
    the bars, rows by machine, history and zoom."""
    rng = ('<div class="seg" role="group" aria-label="Range"><button aria-pressed="false">1h</button>'
           '<button aria-pressed="true">3h</button><button aria-pressed="false">24h</button></div>')
    return wcard("What ran, and what is next", run_summary(), sub="since 13:15 UTC, and the next hour", id_=id_,
                 end=rng + '<a class="link" href="#">Timeline</a>')


def flow_strip(id_="p-wh-flow"):
    """The six lanes as one connected strip, left to right: where every task is now, and one line of health under it."""
    data = [("line", "3", "the longest waits 1h"), ("work", "3", "one fixes its own checks"), ("you", "5", "5 tasks; the first blocks 2 others"),
            ("review", "3", "checks or a review pending"), ("merge", "1", "merging is yours"), ("done", str(DONE_TODAY), "today; $0.86 paid, 4 ran on plans")]
    lane = {k: (n, t, g) for k, n, t, g, _ in LANES}
    cells = []
    for k, num, line in data:
        n, t, g = lane[k]
        cur = " fl__s--you" if k == "you" else ""
        refs = "".join(f'<i>{x["ref"]}</i>' for x in T[k][:3])
        cells.append(f'<a class="fl__s tone-{t}{cur}" href="#"><span class="fl__l">{sm(g)}{n}</span><b>{num}</b><small>{line}</small><span class="fl__refs">{refs}</span><span class="fl__t" aria-hidden="true"></span></a>')
    return f"""<section class="wf-card fl" id="{id_}" data-panel aria-label="Where the work is">
  <div class="wf-card__h"><h2>Where the work is</h2><span class="wf-card__sub">15 tasks in 5 projects, left to right</span><span class="wf-card__end"><a class="link" href="#">Open the board</a></span></div>
  <div class="fl__row">{"".join(cells)}</div>
  <p class="fl__h tone-attention"><span class="dot"></span><span><b>3 problems:</b> build3&#39;s network proxy is down, so billing#260 could not start; ops-desk is in a crash loop; claude-team needs signing in again.</span><span class="fl__hm">3 machines · 5 of 9 slots busy · $15.04 of $25.00 paid today · Google AI Ultra: monthly allowance available</span><a class="link" href="#">System</a></p>
  <p class="fl__h tone-attention"><span class="dot"></span><span><b>1 health target is off:</b> <a class="link" href="#">api</a>, open issues, for 2h.</span></p>
</section>"""


# The last 7 days: day, spent, pull requests merged. Home's chart and the Spend page draw the same days.
DAYS = [("Thu", 11.9, 4), ("Fri", 9.1, 3), ("Sat", 2.2, 0), ("Sun", 1.4, 1), ("Mon", 12.8, 5), ("Tue", 14.2, 6), ("Wed", 15.04, 5)]   # to STORY_DATE, a Wednesday
# What each project paid: in those 7 days, and since Monday, which is the worker's own week (UTC) and what a cap "a week" is held
# against. A card that says "this week" reads the second, and one that says "7 days" the first. Each column adds up to DAYS.
PAID = {"api": (18.20, 11.40), "web": (24.10, 15.90), "billing": (21.40, 12.80), "docs": (2.19, 1.30), "ops": (.75, .64)}
WEEK_USD = sum(v for _, v, _ in DAYS[-3:])
assert [round(sum(p[i] for p in PAID.values()), 2) for i in (0, 1)] == [round(sum(v for _, v, _ in DAYS), 2), round(WEEK_USD, 2)], "the projects add up to the days"


def paid_week(p, cap):
    """What a project paid this week, its weekly share, and how far along that is."""
    return f"${PAID[p][1]:.2f}", f"${cap:.2f}", PAID[p][1] / cap


SUGGEST = [
    ("comment", "Answer what runs keep asking", "&#34;Which command runs the export tests?&#34; came up 6 times in api this week. pi drafted the instruction.",
     "Zero touch", "Try it on the 6 runs"),
    ("flag", "Let web&#39;s roadmap start its next items", "In shadow it would have started the 2 items you started by hand this week, in the same order.",
     "web roadmap, in shadow", "Turn it on"),
    ("spend", "Draw OpenRouter less for Fix frontend issues", "Its OpenRouter draws merge 58% at $0.94 paid a change; its plan draws merge 79% and bill nothing. Weight 1 of 7, or only when the plans are full.",
     "Models", "Compare"),
]


def suggestion_items(rows):
    """pi suggests, one item each: what, why, where from, and its preview with Not now."""
    return "".join(f"""<li class="sg">{sm(i)}<div class="sg__m"><b>{t}</b><p>{w}</p><small>from {src}</small>
    <div class="tk__acts">{btn(a, "", "")}{btn("Not now", "ghost")}</div></div></li>""" for i, t, w, src, a in rows)


def suggests(id_="p-wh-suggest"):
    li = suggestion_items(SUGGEST)
    return wcard(f'{pi_avatar("sm")}pi suggests', f'<ul class="sgs">{li}</ul><p class="wf-sys__l">From the last 7 days. Each opens a preview; nothing changes until you confirm it.</p>',
                 sub="3", id_=id_)


def week_svg(days):
    """The week as an SVG: a bar per day, its height an attribute, merged over it, the day and its spend under it."""
    mx = max(m for _, _, m in days) or 1
    last, slot = len(days) - 1, 48
    out = []
    for i, (d, v, m) in enumerate(days):
        x = i * slot + slot / 2
        h = max(4, round(m / mx * 96))
        lab = f'<text class="v" x="{x:.0f}" y="{112 - h}">{m}</text>' if (m == mx or i == last) else ""
        out.append(f'<g><title>{d}: {m} merged, ${v:.2f} paid</title><rect class="b" x="{x - 11:.0f}" y="{118 - h}" width="22" height="{h}" rx="4"/>{lab}'
                   f'<text class="t" x="{x:.0f}" y="136">{d}</text><text class="s" x="{x:.0f}" y="152">${v:.0f}</text></g>')
    label = "Pull requests merged by day, and what each day paid; runs on plans are not in it: " + ", ".join(f"{d} {m} merged, ${v:.2f} paid" for d, v, m in days)
    return f'<svg class="wk-chart" viewBox="0 0 {slot * len(days)} 158" role="img" aria-label="{label}">{"".join(out)}</svg>'


HOURS = [0, 0, 0, 0, 0, 0, 0, 0.4, 1.2, 1.9, 2.4, 1.6, 0.9, 2.2, 2.6, 1.84, 0, 0, 0, 0, 0, 0, 0, 0]


def today_svg():
    """Today: the deployment's settled spend by UTC hour, the console's chart, its cap beside it."""
    mx = max(HOURS)
    bars = "".join(f'<g><title>{h:02d}:00 UTC: ${v:.2f}</title><rect class="b" x="{h * 14 + 2}" y="{100 - max(1, round(v / mx * 80))}" width="10" height="{max(1, round(v / mx * 80))}" rx="2"/></g>'
                   for h, v in enumerate(HOURS) if v)
    ticks = "".join(f'<text class="t" x="{h * 14 + 7}" y="118">{h:02d}</text>' for h in (0, 6, 12, 18))
    label = "Settled spend by UTC hour today: " + ", ".join(f"{h:02d}:00 ${v:.2f}" for h, v in enumerate(HOURS) if v)
    return f'<svg class="wk-chart" viewBox="0 0 336 124" role="img" aria-label="{label}">{bars}{ticks}</svg>'


def week_chart(id_="p-wh-week"):
    merged, spent = sum(m for _, _, m in DAYS), sum(v for _, v, _ in DAYS)
    rng = ('<div class="seg" role="group" aria-label="Range"><button type="button" aria-pressed="true">7 days</button>'
           '<button type="button" aria-pressed="false">Today</button></div>')
    body = f"""{rng}<p class="wk__tot"><span><b>{merged}</b> merged</span><span><b>${spent:.2f}</b> spent</span><span><b>19</b> on pi&#39;s first push</span></p>
  {week_svg(DAYS)}
  <p class="wf-sys__l">Bars: pull requests merged. Under each day: what pi spent that UTC day, for the whole deployment. By project, window and machine on the <a class="link" href="#">Timeline</a>.</p>"""
    return wcard("Last 7 days", body, id_=id_, end='<a class="link" href="#">Spend</a>')


def pinned(id_="p-wh-pins", operator=True):
    """Kept pages and files pinned to Home (panels/pins.mjs): every role sees each pin; text in a 150 px sealed frame, an
    image small, any other file as Download; a resident's page follows its latest copy, any other pin is that one file
    until its host's retention removes it, and then says No longer kept. Unpin is an operator's, with its preview."""
    pins = [("decisions.html", "Pinned by ops", "page", "That one file, until its host&#39;s retention removes it."),
            ("screenshot-after.png", "Pinned by an agent, ci-bot", "image", "That one file, until its host&#39;s retention removes it."),
            ("inbox-desk&#39;s page", "Pinned by inbox-desk itself", "page", "Follows its latest copy."),
            ("exports-dec.csv", "Pinned by ops", "file", "That one file, until its host&#39;s retention removes it."),
            ("plan-v1.html", "Pinned by sam", "gone", "No longer kept: mini1 removed this run&#39;s files after its retention (PI_ARTIFACTS_RETENTION_DAYS).")]
    def one(n, by, k, w):
        frame = {"page": '<span class="pin__f" aria-hidden="true"></span>', "image": '<span class="pin__f" aria-hidden="true"></span>',
                 "file": f'<a class="link" href="#">Download {n}</a>', "gone": ""}[k]
        act = '<a class="link" href="#">Open</a>' + (btn("Unpin", "ghost", "minus") if operator else "")
        return f'<li class="pin pin--{k}">{frame}<span><b>{n}</b><small>{by}, mini1. {w}</small></span><span class="tk__acts">{act}</span></li>'
    return wcard("Pinned", f'<ul class="pins">{"".join(one(*x) for x in pins)}</ul>', sub="5 of 8, the same on every console", id_=id_, end='<a class="link" href="#">Kept pages</a>')


# ---------------------------------------------------------------- the decisions a goal waits for, and the three kinds (#1573)
FREE = "Free until March"
DECISIONS = [   # id, its question, why, its choices, what the roadmap suggests; the one that holds up the most first, then the one asked longest ago
    ("D1", "Charge for exports at launch, or later?", "Free until March asks no new terms of a customer. Charging at once needs a price page and a notice first.",
     [(FREE, "The launch goes out without a price page"), ("Charge from day one", "The price page joins the launch")], FREE),
    ("D3", "Who answers customers in the first week?", "The help page names a person, and nobody is named.", [("Us, by mail", ""), ("The partner&#39;s desk", "They need a week to prepare")], None),
    ("D2", "Do we bill for work done before the launch?", "Old invoices need a rule before the first one goes out.", [("Start clean", ""), ("Bill it", "")], "Start clean"),
    ("D4", "How do refunds go at first?", "The first ones come in the week of the launch.", [("Ops does each one", "In the bank&#39;s own pages"), ("In the app", "")], "Ops does each one"),
    ("D5", "Which date do we name in the mail?", "The mail goes out a week before.", [("15 Jan", ""), ("No date yet", "")], None),
    ("D6", "Is a trial 14 or 30 days?", "The sign-up says it in one line.", [("14 days", ""), ("30 days", "")], None),
]
DECIDED = [   # id, its question, the answer, who and when; the newest first
    ("D0", "Which customers go first?", "The 12 in the pilot", "sam, 2 Dec"),
]


def dec_opts(name, rows):
    """The list: which one stands open. Picking one decides nothing."""
    return f'<div class="wq-opts" role="radiogroup" aria-label="api&#39;s decisions">' + "".join(
        f'<label class="wq-opt"><input class="sr" type="radio" name="{name}" value="{i}"{" checked" if i == 1 else ""}><span class="wq-key wdc-id" title="{d}">{d}</span>'
        f'<span><b>{q}</b><small>{f"Suggested: {s}" if s else "Yours to decide"}</small></span></label>' for i, (d, q, _, _, s) in rows) + "</div>"


def dec_open(i, row, name):
    """The one that stands open: its question, why, its answer's form and what it unblocks."""
    _, q, why, choices, sug = row
    opt = lambda v, t, e: (f'<label class="wq-opt wdc-ans"><input class="sr" type="radio" name="{name}-a{i}" value="{v}"{" checked" if t == sug else ""}>'
                           f'<span><b>{t}</b>{"<em>roadmap suggests</em>" if t == sug else ""}{f"<small>{e}</small>" if e else ""}</span></label>')
    answers = "".join(opt(n, *c) for n, c in enumerate(choices, 1)) + opt("_words", "Type your own", "In your own words")
    holds = '<div><dt>Unblocks</dt><dd><span class="wdc-ref"><a class="link" href="#">api#140</a> on the path to 15 Jan</span></dd></div>' if i < 3 else ""
    return (f'<div class="wq-why"><h3 class="wq-q">{q}</h3><p>{why}</p><div class="wq-opts" role="radiogroup" aria-label="{q}">{answers}</div>'
            f'<dl>{holds}<div><dt>From</dt><dd>api&#39;s roadmap, 06:02. Its words, not pi-dispatch&#39;s</dd></div></dl>'
            f'<div class="ny__acts">{btn("Decide", "answer", "flag")}<span class="ny__after">Starts no run and spends nothing.</span></div></div>')


def dec_pair(name):
    """Four decisions and the rest unfolded, beside the one that stands open."""
    rows = list(enumerate(DECISIONS, 1))
    return (f'<div class="wq-pair wdc"><div class="wdc-list">{dec_opts(name, rows[:4])}<details class="wdc-more"><summary class="link">Show {len(rows) - 4} more</summary>{dec_opts(name, rows[4:])}</details></div>'
            f'<div class="wdc-whys">{"".join(dec_open(i, row, name) for i, row in rows)}</div></div>')


def goal_waits(id_="p-wh-goal"):
    """What a goal waits for, on Home above Needs you (#1573). It has a count of its own."""
    return wcard("api&#39;s goal waits for you", dec_pair("wdc-h"), id_=id_, sub=f"{len(DECISIONS)} decisions, the one that holds up the most first", end='<a class="link" href="#">Roadmap</a>')


def decided_banner():
    """What stands above the page once a decision is confirmed (#1573)."""
    from pulse import banner
    return banner("ok", "done", f"Decided for api: {FREE}", "Charge for exports at launch, or later? By ops, 15:41. Every later run of api gets it as a settled answer, and so does the next roadmap update.", btn("Undo", "ghost"))


def goal_decisions(id_="p-wrc-decisions"):
    """The same list on the project's Roadmap, opened from its line there, with what was decided, by whom and when (#1573)."""
    rows = "".join(f'<tr><td>{mark("ready")}</td><td><span class="wt__t"><b title="{d}">{q}</b></span></td><td>{a}</td><td>{w}</td><td>{btn("Undo", "ghost", "rerun")}</td></tr>' for d, q, a, w in DECIDED)
    table = ('<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col"></th><th scope="col">Decision</th><th scope="col">Answer</th><th scope="col">Who and when</th><th scope="col"></th></tr></thead>'
             f'<tbody>{rows}</tbody></table></div>')
    return wcard("Decisions, opened", dec_pair("wdc-r") + f'<h3 class="wf-h3">Decided</h3>{table}' + note("Later runs and reviews get these from the project&#39;s newest 25 settled answers, gone 35 days after the last run. The next roadmap update gets them from here.") +
                 f'<h3 class="wf-h3">After you decide the first</h3>{decided_banner()}',
                 id_=id_, sub=f"{len(DECISIONS)} open, the one that holds up the most first")


def need_tabs(items, on="Decide"):
    """Needs you as Decide, Do and Approve a change, each a link with its number. The three add up to the one number."""
    return '<div class="seg" role="group" aria-label="What you do">' + "".join(
        f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if g == on else ""}>{g} <b>{sum(1 for t in items if group_of(t) == g)}</b></a>' for g in GROUPS3) + "</div>"


def tests_line():
    """The tasks that wait for a test pi runs itself: said, and never counted (#1573)."""
    return '<p class="wf-sys__l"><b>2 tasks wait for a test.</b> pi runs those itself, so they are not in your count.</p>'


def home_progress(id_="p-wh-progress"):
    """What works in each project now (#1668): one mark for each part, and what moved last."""
    rows = "".join(f'<li>{ptag(p)}<span class="pg-pc">{pg.marks(p)}<span><b>{pg.works(p)} of {len(pg.PARTS[p])} parts work</b><small>{pg.MOVED[p]}</small></span></span></li>' for p in pg.PARTS)
    return wcard("What works now", f'<ul class="pg-hs">{rows}</ul>' + note("Nothing broke in the last 7 days."), id_=id_, end='<a class="link" href="#">Projects</a>')


def home_page():
    # Blocking, then High, then the oldest: the 5 most urgent of them all (WorkNeedsYou's order).
    items = sorted(T["you"] + HOME_MORE, key=lambda t: ({"blocking": 0, "high": 1}.get(t.get("prio"), 2), -minutes(t["since"])))
    decide = [t for t in items if group_of(t) == "Decide"]
    you = "".join(you_row(t, solid=(i == 0)) for i, t in enumerate(decide[:5]))
    work = "".join(work_row(t) for t in T["work"])
    left = (composer() + goal_waits() +
            wcard("Needs you", f'{need_tabs(items)}<ul class="nys">{you}</ul>{tests_line()}', sub=f"{NEEDS} requests, " + (f"5 of {len(decide)} to decide shown" if len(decide) > 5 else "the most urgent first"), id_="p-wh-you", end=f'<a class="link" href="#">All on Tasks</a>', help_=NEEDS_HELP) +
            wcard("pi is working on", f'<ul class="wf-rows">{work}</ul>', sub="3", id_="p-wh-work", end=f'<a class="link" href="#">On the board</a>'))
    right = suggests() + home_progress() + pinned() + activity(n=5, home=True) + week_chart() + coming_up()
    # What a viewer sees, panel by panel (design README, the viewer rule; REQ-CONSOLE-SECURITY (l)).
    viewer = wcard("As a viewer", f'<ul class="nys">{as_viewer(T["you"][0])}{as_viewer(T["you"][1])}</ul>' + props([
        ("The greeting", "api&#39;s goal waits for 6 decisions, 10 requests need you, 3 tasks are moving. Nothing of what the first blocks."),
        ("What a goal waits for", "how many decisions, of which project and since when. No question, no choice"),
        ("Where the work is", "each lane&#39;s count and references, and the health line&#39;s counts"),
        ("Needs you", "the three tabs with their counts, and each item as above: its kind, project, reference, priority, how long it has waited and how the council decided"),
        ("pi is working on", "each task&#39;s reference, step, time and limit; no title and no sentence"),
        ("Pinned", "each pin with its frame or image and Open; no Unpin"),
        ("What pi did", "what happened to which reference, and Always on with each state, count and the state&#39;s sentence; no titles, no page words and no agent writes"),
        ("What works now", "how many parts of each project are in each state. No part&#39;s name and not what moved last"),
        ("Last 7 days", "as an operator sees it"),
        ("Coming up", "references and their states; a plan as how many of its tasks are done, without its words or its date")]) +
        '<p class="wf-sys__l">The composer, pi suggests and every write are an operator&#39;s.</p>', id_="p-wh-viewer")
    clear = wcard("Needs you", state_tile("ready", "All clear", "No questions, failures or refusals in the last 24 hours."), sub="0, nothing needs you", id_="p-wh-clear")
    nothing = wcard("pi suggests", state_tile(None, "Nothing to suggest", "What your runs keep asking, and the schedules your learning automations suggest, show here."), id_="p-wh-none")
    states = wcard("Home in every state", f"""<div class="stts">{"".join([
        state_tile("ready", "All clear", "The headline: All clear. 4 jobs running, nothing needs you; 8 wait on a time or a check, the longest 8h 24m. Needs you says so, as drawn beside; every panel keeps its place."),
        state_tile(None, "As a viewer", "References, counts and states, panel by panel, as drawn beside."),
        state_tile("ready", "No decision open", "What a goal waits for is not drawn, and the greeting starts with Needs you."),
        state_tile("decide", "No suggestion", "The decision says Yours to decide, and nothing is picked. Decide waits for a choice."),
        state_tile(None, "Left out of an update", "An update&#39;s list is the whole list. A decision it leaves out goes, with a line under What changed on the project&#39;s Roadmap."),
        state_tile(None, "A project&#39;s council", "It never settles what a goal waits for."),
        state_tile("decide", "Asked again", "In the same words, one a person decided comes back only when the roadmap&#39;s update names the fact that changed. It says which, and what was decided, by whom and when."),
        state_tile("decide", "In other words", "An answer stands for the question and the choices it was given to. In other words it is open and counts, whatever its id, with what was decided and how it was asked then beside it."),
        state_tile(None, "Runs no longer get an answer", "Its row on the project&#39;s Roadmap says so: the project&#39;s list was full, no run read it for 35 days, or the question is open in other words now."),
        state_tile(None, "Several goals wait", "A card a goal, three at most, the goal whose decision holds up the most first; a line links the others."),
        state_tile("fix", "Decisions not read", "Home says that they could not be read, never that there are none, and never All clear."),
        state_tile(None, "Decisions on a read-only console", "The question, why it is asked and what it unblocks. No choice and no button."),
        state_tile(None, "On a read-only console", "No Retry, Resume, Answer, choices, Start the proxy, Unpin, Write the task, pi suggests&#39; buttons or Not now; every Open stays."),
        state_tile("fix", "Not read", "Valkey did not answer: the greeting, the strip, the badge and Needs you say what they could not read, never 0; Always on says Not known; agent writes could not be verified from this console host&#39;s audit log, which is not a zero."),
        state_tile(None, "First run", "Until a job has run, Home leads with setting up (WorkFirstRun), its panels under it."),
        state_tile(None, "No always-on automation", "Always on is not drawn at all."),
        state_tile(None, "Today", "Last 7 days&#39; Today: what was paid by UTC hour, $15.04 of $25.00 on OpenRouter, 60% of the cap. Plan use is not dollars and is not in it.", today_svg()),
        state_tile("ready", "A council settled something", "Councils settled 2 requests in the last 24 hours, with nobody asked: api#118, api#120. One line under Needs you, which leads to Settled there; it is drawn only where a council decides."),
        state_tile(None, "Waits only a person can clear", "Used up, sign in again and a wait check unread join Needs you by age, each with the jobs that wait and Open (WorkNeedsYou)."),
        state_tile(None, "What should pi do next?", "The composer takes a sentence to New task, where a person writes the rest or lets pi draft it. Hidden to a viewer and on a read-only console."),
        state_tile(None, "pi suggests", "The question your runs asked most this week comes first (#1314): Read the draft, or Draft a fix, opens it on Zero touch. Then up to three schedules a learning automation suggests (#1268): Look at it opens New automation, filled in. Neither, and it says so, as drawn beside."),
        state_tile("fix", "Last 7 days, in part", "A day since a run nobody followed has no bar and no 0: its merges are not known, and one seen is at least. Not read, not followed yet and switched off draw the spend alone and say why."),
        state_tile(None, "Kept pages", "Waits for #1271: until then Pinned has no Kept pages link."),
        state_tile(None, "Coming up&#39;s plan", "Of the open plans (WorkGoalTasksCalm) the one with the nearest date: its words, its date, how many of its tasks are done, its slack from the roadmap&#39;s forecasts, and its first task that is not done. A viewer reads its project and how many are done, and no word nor date. No open plan with a date, no line: one that closed before its date is no longer named."),
        state_tile("fix", "A plan not read", "api: the plans could not all be read, so one with a nearer date may be missing. A read that failed is said, and never reads as no plan."),
        state_tile(None, "What the first one blocks", "The greeting names what the first request says it blocks. Where that is a task of an open plan it names the plan and its date.")])}</div>""", id_="p-wh-states")
    inner = (head("Good afternoon, ops", f"api&#39;s goal waits for {len(DECISIONS)} decisions. 10 requests need you too; the first blocks api#140 and billing#270. pi is working on 3 tasks.") + flow_strip() + home_runs() +
             f'<div class="wf-cols"><div class="wf-stack">{left}</div><div class="wf-stack">{right}</div></div>' +
             f'<div class="wf-cols"><div class="wf-stack">{viewer}</div><div class="wf-stack">{clear}{nothing}</div></div>' + states)
    return wshell("Home", ["Home"], inner)


def minutes(since):
    """"26m", "1h 5m" or "2h" in minutes, for the oldest-first order."""
    h = re.search(r"(\d+)h", since); m = re.search(r"(\d+)m", since)
    return (int(h.group(1)) * 60 if h else 0) + (int(m.group(1)) if m else 0)


HOME_CSS = """
.live--sm { height: 26px; padding: 0 10px; font-size: 12px; background: var(--ok-tint); }
"""


# ---------------------------------------------------------------- what a second agent found (#1310)
# An automation with `run.review` has a second agent read each head, after that head's checks passed. Its verdict is one word
# and up to 10 findings, a key and one line each: operators read them on the run and on the task's card, a viewer how many.
FINDINGS_OK = [("sort-not-stable", "Two exports of the same second can swap places between two pages. Sort by id after the date."),
               ("no-aria-sort", "The sorted column has no aria-sort, so a screen reader does not say it is sorted.")]
FINDINGS_NO = [("no-test-for-empty", "No test covers an export with no rows: the tests pass with the new text taken out."),
               ("wrong-text-with-filter", "With a filter set it says You have no exports, though there are some."),
               ("button-stays-on", "Download stays on for an empty export and gives a file of 0 bytes.")]


def findings(rows):
    return '<ul class="fnd">' + "".join(f"<li><code>{k}</code><span>{w}</span></li>" for k, w in rows) + "</ul>"


def board_review(id_="p-wb-review"):
    """The review on a task's card, one state a card, each drawn alone: none of these is on the board above."""
    top = lambda p, ref, m=None, prio="": f'<div class="tk__top">{mark(m)}{ptag(p)}<span class="tk__ref">{ref}</span></div>'
    empty = "Empty state when an export is empty"

    def tk(top_, title, tone, glyph, says, body="", meta=()):
        m = f'<div class="tk__meta">{"".join(f"<span>{x}</span>" for x in meta)}</div>' if meta else ""
        return f'<article class="tk">{top_}<b class="tk__t">{title}</b><p class="tk__say tone-{tone}">{sm(glyph)}<span>{says}</span></p>{body}{m}</article>'
    next_ = tk(top("web", "web#521"), empty, "attention", "pr", "PR #529 · 9 of 9 checks passed · its review is next", meta=["26m"])
    back = tk(top("web", "web#521"), empty, "running", "running", "Fixing 3 findings on PR #529",
              f'<div class="tk__prog">{pbar(1 / 3, "running", label="round 1 of 3", h=6)}<small>round 1 of 3</small></div>' +
              fold("The reviewer rejected it", findings(FINDINGS_NO), open_=True, sub="3 findings"), ["4m", "on ChatGPT Pro"])
    again = need(dict(ref="web#521", p="web", title=empty, mk="decide", kind="How should it end?", quote=False, verb="Stopped",
                      ask="Stopped: the reviewer found the same 3 things again on PR #529.", run="gh-6c3d", at="15:36", since="3m",
                      fix="choose how it ends, once", blocks_short="nothing", spent_short="$1.02 of $6.00", btns=[("Choose how it ends", "chev-r")]), "card")
    again = again.replace('<div class="ny__acts">', fold("What it found, twice", findings(FINDINGS_NO), sub="3 findings") + '<div class="ny__acts">')
    ok = tk(top("web", "web#516", "ready"), "Sort exports by date", "ok", "done", "PR #523 · approved by sam · checks passed",
            fold("The reviewer approved it", findings(FINDINGS_OK), sub="2 findings"), ["52m", "on Claude Max"])
    old = tk(top("web", "web#521"), empty, "attention", "pr", "PR #529 · the reviewer rejected it and named no finding: its job image is from before them", meta=["31m"])
    viewer = f'<article class="tk">{top("web", "web#521")}<p class="tk__say tone-running">{sm("running")}<span>the reviewer rejected it: 3 findings; round 1 of 3</span></p><div class="tk__meta"><span>4m</span></div></article>'
    cells = [("First its checks, then its review", next_), ("Rejected: back to pi", back), ("The same findings twice: to you", again),
             ("Approved, with findings", ok), ("From an older job image", old), ("As a viewer", viewer)]
    out = "".join(f'<section class="ln" aria-label="{t}"><h3 class="wf-h3">{t}</h3><div class="ln__cards">{c}</div></section>' for t, c in cells)
    return f"""<section class="wf-stack" id="{id_}" data-panel aria-label="What a second agent found, on a card">
  <div class="wf-card__h"><h2>What a second agent found</h2><span class="wf-card__sub">on a card, a state each (#1310)</span></div>
  <div class="stts">{out}</div>
  {note("A review runs once a head&#39;s checks have passed, on an automation that has one. Only operators read what it found: a viewer reads the word and how many. Nothing of it is posted on the forge, and an approval merges nothing.")}
</section>"""


# ---------------------------------------------------------------- WorkBoard
def resident_ask():
    """An always-on automation's question as an operator reads it (panels/parked.mjs, #1166): its own words, quoted, its
    answer and its page. This one names no issue or pull request, so it is no task: the lane counts tasks, and draws it under
    them. One that names an item on a forge is that item's card in the lane (#1461)."""
    t = dict(next(x for x in HOME_MORE if x["ref"] == "triage"), always=True, title="triage asks")
    t["btns"] = [("Answer", "comment"), ("Open its page", "chev-r")]
    t["after"] = "Starts no run and spends nothing: the answer reaches its inbox."
    return t


def resident_ask_full():
    """triage's question in full, on its own page: its home (#1462). A question block that carries #1238's fields, each
    optional: its priority, each choice with its effect, its recommendation, a summary. Today a block carries its text and
    choices only (#1166)."""
    t = dict(resident_ask(), prio="normal", short="Issues about the export page name the page, but 3 of the last 5 were fixed in api&#39;s export queue, after they went to web first and were moved.",
             suggest="api", sure="likely", reason="3 of the last 5 export issues were fixed in api",
             came="an always-on automation asked a person on its page: it does not decide where work goes")
    t["effects"] = [("api", "it labels new export issues for api, and Fix api issues picks them up"),
                    ("web", "it labels them for web, and Fix frontend issues picks them up"),
                    ("Something else", "your words reach its inbox as a message")]
    t["after"] = "Starts no run and spends nothing: the answer reaches its inbox."
    return t


def board_viewer(id_="p-wb-viewer"):
    """The board as a viewer reads it (#1309, REQ-CONSOLE-SECURITY (l)): references, lanes and pi-dispatch's own facts."""
    facts = {"line": ("hourglass", "waits for a free machine", ["4m in line"]), "work": ("running", "step 3 of 5: Change the code", ["14m", "drawn from strong"]),
             "review": ("pr", "checks running, 4 of 9 done", ["18m"]), "merge": ("done", "approved, 9 of 9 checks passed", ["52m", "on Claude Max"]), "done": ("done", "merged 4h ago", ["$0.22 on OpenRouter"])}
    first = {k: T[k][1 if k == "review" else 0] for k, *_ in LANES}
    cols = []
    for k, name, tone, glyph, _ in LANES:
        n, x = DONE_TODAY if k == "done" else len(T[k]), first[k]
        if k == "you":
            card_ = f'<article class="tk ny ny--card">{need_head(x, "card")[0]}<p class="ny__s">{viewer_line(x)}</p></article>'
        else:
            g, says, nums = facts[k]
            card_ = (f'<article class="tk"><div class="tk__top">{mark("ready" if k in ("merge", "done") else None)}{ptag(x["p"])}<span class="tk__ref">{x["ref"]}</span></div>'
                     f'<p class="tk__say tone-{tone}">{sm(g)}<span>{says}</span></p><div class="tk__meta">{"".join(f"<span>{v}</span>" for v in nums)}</div></article>')
        more = f'<a class="link" href="#">{n - 1} more</a>' if n > 1 else ""
        cols.append(f'<section class="ln{" ln--you" if k == "you" else ""}" aria-label="{name}, {n}"><div class="ln__h tone-{tone}">{sm(glyph)}<h3>{name}</h3><span class="ln__n">{n}</span></div>'
                    f'<div class="ln__cards">{card_}</div>{more}</section>')
    return f"""<section class="wf-stack" id="{id_}" data-panel aria-label="The board as a viewer reads it">
  <div class="wf-card__h"><h2>As a viewer</h2><span class="wf-card__sub">the same lanes, here with the first task of each</span></div>
  <div class="stts">{"".join(cols)}</div>
  {note("References, lanes and pi-dispatch&#39;s own facts. No title, no words of pi&#39;s or a request&#39;s, no check names and no buttons. The side panel keeps its facts and the steps the skill declares. A question from an automation that is always on shows its name, its kind and how long it has waited.")}
</section>"""


def board_page():
    also = f'<p class="ln__hint">And 1 question from an automation that is always on</p><div class="ln__cards">{need(resident_ask(), "card")}</div>'
    inner = (head("Tasks", "Everything pi works on, across 5 projects, by where it stands",
                  end=btn("Filter", "", "eye") + btn("New task", "primary", "plus", sm=False)) + views(["Board", "Needs you"], "Board", "Tasks views") + toolbar() +
             board(open_ref="web#520", also_you=also) + board_review() + board_viewer())
    return wshell("Tasks", ["Tasks", "Board"], inner, aside=task_panel(), tab="Tasks")


# ---------------------------------------------------------------- WorkTask (a task that needs you)
def task_page():
    t = T["you"][0]
    ask = wcard("Needs you", need(t, "full"), id_="p-wt-ask", sub="the Needs you item in full (WorkNeedsYou)")
    story = [("30 Nov", "issue", "lee opened the issue"), ("6 Dec 15:01", "tag", "the triage automation added <b>pi:triage</b>"),
             ("15:02", "running", "pi started (attempt gh-2f6a)"), ("15:09", "edit", "pi read the code and wrote its plan"),
             ("15:13", "parked", "pi asked a question"), ("15:13", "fleet", "The council began to vote"),
             ("15:16", "fleet", "The council split; it came to you")]
    st = "".join(f'<li><span>{w}</span>{sm(g)}<span>{s}</span></li>' for w, g, s in story)
    story_card = wcard("Story", f'<ol class="wf-act wf-act--wide">{st}</ol>', id_="p-wt-story", sub="what happened, in order")
    hood = props([("Run", code("gh-2f6a") + " · attempt 1"), ("Machine", "mini1, local"), ("Model", code("google-ai-ultra/gemini-3.5-flash-lite") + ", drawn from light"),
                  ("Council run", code("gh-c41e"))])
    side = f"""<aside class="wf-card wf-side2" id="p-wt-props" data-panel aria-label="About this task">
  {props([("Status", badge("awaiting", "Needs you") + " 26m"), ("Project", ptag("api") + " acme/api"), ("Who", pi_avatar("sm") + " pi, flow triage"),
          ("Started by", '<a class="link" href="#">Triage new api issues</a>'), ("Model", "gemini-3.5-flash-lite on Google AI Ultra, drawn from light"), ("Used", "under 1% of the plan&#39;s month; $0.12 at list price"), ("On the roadmap", "Now, on the launch path")])}
  <h3 class="wf-h3">This work</h3>
  {props([("Pull request", "none yet: pi asked before it pushed"), ("Spent on it", "nothing paid; 1 run on Google AI Ultra")])}
  <ul class="wf-att"><li>{code("gh-2f6a")}<span>the first run: asked you</span><span class="muted">Google AI Ultra · 26m ago</span></li></ul>
  <p class="wf-sys__l">Looked at 6m ago.</p>
  {fold("Under the hood", hood, sub="run, machine, model")}
</aside>"""
    cols = lambda a, b: f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{a}</div><div class="wf-stack">{b}</div></div>'
    inner = (head(t["title"], f'{ptag("api")} <span class="tk__ref">api#131</span> · opened by lee · pi has been on it 26m',
                  end=btn("Open on GitHub", "ghost", "globe") + btn("Message pi", "", "steer")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{ask}{story_card}</div>{side}</div>' +
             cols(task_approval(), task_preview()) + cols(task_draft(), task_cannot() + task_viewer()) +
             cols(task_rule(), task_standing()) + task_parts() + task_journey() + task_states())
    return wshell("Tasks", ["Tasks", "api#131"], inner, tab="Tasks")


def task_approval(id_="p-wt-approval"):
    """An approval in the same place (#649, #1239): the gate and what it asks for, the two
    answers the gate owns, a question back that approves nothing, and what no approval can do."""
    t = dict(T["you"][1])
    t["gate"] = f'{code("budget-raise")}: $8.00 for the one run that goes on, the most its automation allows; the worker enforces it'
    t["effects"] = t["effects"] + [("Ask a question back", "pi goes on with your question, within $5.00; nothing is approved")]
    t["fields"] = """<div class="field" data-with="decline"><label for="wt-why">Reason for declining, if you want to say</label><input class="input" id="wt-why" placeholder="Why should pi change course?"></div>
    <div class="field" data-with="_words"><label for="wt-back">Your question, if you ask one back</label><input class="input" id="wt-back" placeholder="What do you want to know?"></div>"""
    t["after"] = "Opens a preview first. pi goes on after each answer, as a new run in the same session."
    t["folds"] = [("What an approval cannot do", """<ul class="ny__list">
  <li><b>Raise past a limit.</b> The raise is for one run, inside what its automation declares and every project, scoped and deployment limit.</li>
  <li><b>Allow a deploy or another outside action.</b> Such a gate is advisory: pi reads your answer, and the worker enforces nothing and grants no permission.</li>
  <li><b>Push to the default branch, or hold a pull request back.</b> A gate that asks for either is refused until pi-dispatch can enforce it.</li>
  <li><b>Merge.</b> Merging is never a gate.</li></ul>""", "pi-dispatch")]
    return wcard("An approval, in the same place", need(t, "full"), id_=id_, sub="web#415")


def undo_answer(run):
    """Withdraw (decided 13 Dec): it cancels the answer's queued job while that has not started, for an answer and an approval."""
    return f"Withdraw, until {code(run)} starts again: your answer is taken back, and the request waits for you again"


def answer_bar():
    """What Send answer opens: the bar every write goes through (WorkConfirm), in the answer's own words."""
    return confirm("safe", "Answer api#131: Per API key", [
        "Posts your answer on api#131 as a reply, with your name, once the run passes its checks",
        f"{code('gh-2f6a')} goes on in the same session, on the next free slot, with the model it drew: gemini-3.5-flash-lite on Google AI Ultra",
        "Audited as parked-answer, with your name"], undo_answer("gh-2f6a"), "Post and resume", about="pi asked: &#8220;Per API key, or per account? The issue mentions both.&#8221;",
        extra='<p class="confirm__note">It holds 1 job slot. On a plan it bills no dollars; it counts against the plan&#39;s month, now 44%, and up to $10.00 at list price.</p>')


def approve_bar():
    """What Decide opens with Approve picked: one more run, with a limit of its own (`estimateReserve` of the approved cap)."""
    return confirm("paid", "Approve web#415&#39;s raise to $8.00", [
        f"{code('gh-7b21')} goes on in a new container with the model it drew, qwen3-coder on OpenRouter, with a limit of $8.00 for this one run",
        "What it spent before, $4.71, stays spent",
        "Counts in web&#39;s shadow record: its council would choose the same",
        "Audited as parked-answer, with your name"], undo_answer("gh-7b21"), "Approve and resume for up to $8.00", about="pi asked: &#8220;Raise this task&#39;s limit from $5.00 to $8.00 to finish 14 flaky tests?&#8221;",
        extra='<p class="confirm__note">It holds 1 job slot and $8.00 in each dollar window that applies, until it settles.</p>')


def answered_banners():
    """After Confirm: Withdraw while the run has not started; after that no undo, in words that are true once it runs."""
    a = code("gh-2f6a")
    return (banner("ok", "done", "Answered api#131: Per API key", f"Sent by ops. {a} is in line on mini1. Audit row 45.", btn("Withdraw", "ghost"), small=True) +
            banner("ok", "done", "Answered api#131: Per API key", f"Sent by ops. {a} started again at 15:42. Audit row 45. No undo: pi has your answer and goes on with it.", small=True))


def task_preview(id_="p-wt-preview"):
    return wcard("Send answer opens its preview", answer_bar() +
                 '<h3 class="wf-h4">After Confirm: before it starts again, and after</h3>' + answered_banners() +
                 fold("Or answer from your own pi", f'<p class="wf-sys__l">{code("pi-dispatch chat gh-2f6a")} on a machine that keeps its session.</p>') +
                 '<h3 class="wf-h4">Decide opens the same bar</h3>' + approve_bar() +
                 note("Decline and a question back open it too. pi goes on with your answer and its usual limit, so each holds $5.00 instead."), id_=id_)


# A question the answer rule drafted an answer for (#753, #772): free text, so no council votes on it.
DRAFTED = dict(ref="api#152", p="api", title="Cover the CSV exporter with tests", mk="ask", kind="Question", quote=True,
               ask="Which command runs the export tests?", run="gh-6f0d", auto="Fix api issues", host="mini2", at="15:35", since="4m", prio="normal")
JEV = [("convention", "0.86"), ("how-to", "0.05"), ("decided", "0.03"), ("product", "0.02"), ("security", "0.01"), ("money", "0.01"), ("scope", "0.01"), ("approval", "0.00"), ("uncovered", "0.01")]


def task_draft(id_="p-wt-draft"):
    top, lead = need_head(DRAFTED)
    jev = wt([("", False), ("Its class", False), ("Probability", True)], [[sm("done") if c == "convention" else "", f"<b>{c}</b>" if c == "convention" else c, p] for c, p in JEV])
    src = f'From <a class="link" href="#">docs/CONTRIBUTING.md</a> at {code("4e1a9c2")}, <a class="link" href="#">your answer on api#109</a>, 2 Oct, and the standing answer <b>export tests</b>'
    body = f"""<div class="ny ny--full">{top}
  <b class="ny__t">{DRAFTED["title"]}</b>
  {lead}
  <h3 class="wf-h4">Drafted for you</h3>
  <blockquote class="ny__q"><p>&#8220;Run npm run test:export. It uses the fake exporter, so the staging key is not needed.&#8221;</p><footer>{src}</footer></blockquote>
  <dl class="ny__f"><div><dt>Why it may draft</dt><dd>a convention, 0.86, and answerable from its sources, 0.91: both reach the rule&#39;s 0.80</dd></div>
    <div><dt>When you send it</dt><dd>it posts on api#152 as yours, naming the draft run it came from</dd></div>
    <div><dt>Drafted</dt><dd>2m ago by {code("gh-a41c")}, for $0.004</dd></div></dl>
  <div class="ny__acts">{btn("Open the draft", "answer", "edit")}{btn("Answer myself", "")}{btn("Drop the draft", "ghost")}{btn("Don&#39;t draft these", "ghost")}</div>
  <div class="ny__acc">{fold("What Jev decided", jev + '<p class="ny__s">Is it answerable from its sources: yes 0.91, no 0.09. Two decisions, inside the draft job&#39;s $0.05.</p>', sub="pi-dispatch · convention 0.86")}</div>
</div>
<div class="field"><label for="wt-answer">Opened, the draft fills your answer</label><textarea class="textarea" id="wt-answer" rows="3">Run npm run test:export. It uses the fake exporter, so the staging key is not needed.</textarea></div>
<label class="wf-check"><input type="checkbox"> Keep it as a standing answer, so the next draft can cite it</label>
{acts(btn("Preview the answer", "", "comment"))}
{note("Only you send it. Don&#39;t draft these proposes a narrower rule, without conventions, for you to confirm.")}"""
    return wcard("pi drafted an answer", body, id_=id_, sub="the same page, on api#152")


def task_cannot(id_="p-wt-cannot"):
    """The planner's refusal where the answer box would be (panels/parked.mjs PARKED_ELSEWHERE_TITLE), in its words."""
    tail = [("14:02", "terminal", "Searched the docs for rate limit"), ("14:03", "eye", "Read <code class='wf-mono'>docs/limits.md</code>"),
            ("14:05", "comment", "pi: should old keys keep the 120 a minute they have today?")]
    tl = "".join(f'<li><span class="wf-act__t">{w}</span>{sm(g)}<span>{s}</span></li>' for w, g, s in tail)
    return wcard("This question cannot be answered here", say("The queue no longer holds gh-5e02&#39;s data, which it keeps for 31 days, so the reply cannot be built here. Answer on the forge instead.", "", "fix") +
                 acts(btn("Answer on GitHub", "primary", "globe")) +
                 props([("Read it", "on api#118"), ("Resumed", "twice before")]) +
                 fold("The end of its transcript", f'<ol class="wf-act">{tl}</ol><p class="wf-sys__l">Kept for 24 hours after the run; after that, read the question on its issue.</p>', open_=True, sub="3 of 41 entries") +
                 fold("Other reasons it says this", """<ul class="ny__list">
  <li><b>It asked on a pull request.</b> Its reply must carry the automation&#39;s phrase: answer on the pull request.</li>
  <li><b>No comment automation.</b> Nothing on api watches comments, or it keeps no session, so a reply resumes nothing here or on the forge.</li>
  <li><b>A newer release.</b> A newer pi-dispatch queued it: answer it from a console of that release.</li>
  <li><b>The queue was not read.</b> Nothing was queued: try again.</li></ul>""", sub="4"), id_=id_, sub="api#118")


def task_viewer(id_="p-wt-viewer"):
    t = T["you"][0]
    top, _ = need_head(t)
    return wcard("As a viewer", f"""<div class="ny ny--full">{top}<p class="ny__s">{viewer_line(t)}</p></div>
  {props([("The request", "2 blocks, 2 choices, 3 details, 2 images, 3 links"), ("Council", "split, a member was unsure, outside the mandate, so it went to a person")])}
  <h3 class="wf-h4">Where there is a draft</h3>
  <ul class="wf-att"><li><span class="tk__ref">api#152</span><span>a draft is ready: an operator reads and sends it</span></li>
    <li><span class="tk__ref">web#498</span><span>answered by ops, from a draft</span><span class="muted">14:10</span></li></ul>""" +
                 note("No title, words, choices, file names or check names, and no buttons. The story keeps its times and what happened; a skill&#39;s declared steps show (#1355)."), id_=id_)


def task_rule(id_="p-wt-rule"):
    """The answer rule (`/parked/rules`): what it drafts, how it did, how much it may do; a person's alone to change (#1293)."""
    def level(p, cur):
        names = ["Classify only", "Draft for me", "Send without me"]
        seg = "".join(f'<button type="button" aria-pressed="{"true" if n == cur else "false"}"{" disabled" if n == names[2] else ""}>{sm("slot-held") if n == names[2] else ""}{n}</button>' for n in names)
        return f'<li class="setr"><span>{ptag(p)}</span><div class="seg" role="group" aria-label="How much it may do in {p}">{seg}</div></li>'
    sent = "".join(f'<li>{code(r)}<span>{w}</span><span class="muted">{a}</span></li>' for r, w, a in [
        ("gh-5a02", "web#498, sent by ops as drafted", "14:10"), ("gh-03b7", "api#126, sent by sam after an edit", "09:26")])
    row = diff("Row 11 of triggers.json, read only", [("ctx", '"answer": { "projects": ["api", "web"], "mode": "draft",'), ("ctx", '  "allow": ["convention", "how-to", "decided"], "minConfidence": 0.8 },'),
                                                      ("ctx", '"run": { "flow": "draft-answer", "maxCostUsd": 0.05 }')])
    return wcard("Answer rule", say("<b>Draft answers for api and web from what is already decided.</b> You send them.") +
                 props([("When", "a question of api or web waits for you; never an approval, or one a council votes on"), ("Starts", "a draft job: draft-answer, deepseek-v3.2 on OpenRouter, read only tools, $0.05 a job"),
                        ("Classifies", "with Jev, inside the same $0.05"), ("Reads", "your standing answers, the default branch, earlier replies on the project&#39;s issues")]) +
                 '<h3 class="wf-h4">Last 30 days</h3>' + stats([("Sent as drafted", "11", ""), ("Edited, then sent", "4", ""), ("Dropped", "2", "for your own words"), ("Passed to you", "9", "no draft")]) +
                 note("26 draft jobs cost $0.38.") +
                 f'<h3 class="wf-h4">How much it may do</h3><ul class="setl">{level("api", "Draft for me")}{level("web", "Draft for me")}</ul>' +
                 note("Send without me is locked: an answer the rule wrote is always sent by a person (OQ-051).") +
                 props([("May draft", "conventions, how-to and what is already decided, each at 0.80 or more"), ("Never", "product decisions, security, money, scope, approvals, or what its sources do not cover")]) +
                 '<h3 class="wf-h4">Sent from a draft today</h3>' + f'<ul class="wf-att">{sent}</ul>' +
                 fold("The rule as its file holds it", row) +
                 acts(btn("Change the rule", "", "edit"), btn("Add a rule", "ghost", "plus")) +
                 note("Only a person changes a rule, after a preview. No tool can set one."), id_=id_, sub="/parked/rules, from any drafted answer")


def task_standing(id_="p-wt-standing"):
    rows = [("export tests", "npm run test:export, with the fake exporter", "cited 6 times"), ("branch names", "pi/issue- and the number, one branch an issue", "cited 9 times"),
            ("migrations", "one migration a pull request; never edit an old one", "cited twice")]
    li_ = "".join(f'<li>{sm("flag")}<span><b>{n}</b><small>{a}</small><small>{u}</small></span></li>' for n, a, u in rows)
    return wcard("Standing answers", f'<ul class="wf-next">{li_}</ul><a class="link" href="#">All 14</a>' + acts(btn("Add one", "", "plus")) +
                 note("You adopt each one, with its own preview. A draft cites them, and the council reads them."), id_=id_, sub="adopted by you")


def task_parts(id_="p-wt-parts"):
    """Who writes and who reads each part, and the contract of the call that carries them (#1238, #1239)."""
    legend = wt([("", False), ("Part", False), ("Who writes it", False), ("What it holds", False), ("Who reads it", False)], [
        ["1", "<b>Priority</b>", "the agent", "blocking, high, normal or low", "everyone"],
        ["2", "<b>The ask</b>", "the agent", "the question, or the gate and what it asks for", "operators"],
        ["3", "<b>In short</b>", "the agent", "the request in one paragraph", "operators"],
        ["4", "<b>Why you</b>", "the council, or pi-dispatch", "why a person decides, naming who disagreed and why", "operators; a viewer reads the outcome"],
        ["5", "<b>pi suggests</b>", "the agent", "one of its choices, how sure, why, and what would change its mind", "operators"],
        ["6", "<b>Blocks</b>", "the agent", "up to 4 items on this forge, each with one line why", "operators; a viewer reads how many"],
        ["7", "<b>Choices</b>", "the agent", "each with what happens if you choose it; Approve and Decline are the gate&#39;s own", "operators; a viewer reads how many"],
        ["8", "<b>A set of questions</b>", "the agent", "up to 5 questions in one ask, each with its own choices and what they mean", "operators; a viewer reads how many"],
        ["9", "<b>What changed</b>", "the agent", "why it asks again what a person settled: the fact that changed, or what the answer left open", "operators"],
        ["10", "<b>Details and images</b>", "the agent", "up to 6 sections of plain text; an image is a file the run kept", "operators; a viewer reads how many"],
        ["11", "<b>Links</b>", "the agent", "up to 8, its host always shown, never fetched", "operators; a viewer reads how many"],
        ["12", "<b>Council</b>", "the council", "each vote, how sure, and its reason", "operators; a viewer reads the outcome"],
        ["13", "<b>Checked by pi-dispatch</b>", "pi-dispatch", "when it was asked, what waits behind it, what answering holds, what was held back", "operators; a viewer reads the wait"],
        ["14", "<b>A draft</b>", "the answer rule&#39;s job", "an answer with the sources it cites", "operators; a viewer reads that there is one"],
        ["15", "<b>A To do</b>", "the agent; a person ticks its steps", "what only a person can do: steps, the day it is needed by, what it costs outside, what to report and for whom", "operators; a viewer reads how many steps are done and its day"],
        ["16", "<b>A report</b>", "the person who did it", "done, or what stops them, with the number, the day, the photo and a note pi asked to have back", "operators, and pi"]])
    call = wt([("Field", False), ("Bounds", False), ("What pi reads when it is wrong", False)], [
        [code("priority"), "blocking, high, normal or low; normal when left out", "priority is one of blocking, high, normal, low."],
        [code("blocks"), "up to 4; an issue, pull request or run on this forge; why, up to 140", "blocks[1].ref is not an item on this forge."],
        [code("choices"), "a question: 2 to 4; an approval: up to 2 beside Approve and Decline; a label of 40, an effect of 140", "choices[0].key is taken: approve and decline are the gate&#39;s own."],
        [code("questions"), "a question alone, in words: 1 to 5, each with a name of 20, the question in 200, a text of 600, up to 2 details and up to 4 choices with note, why, effect and undo", "questions[0].suggested names no choice of this question."],
        [code("changed"), "a question a person settled on this task: one line, up to 280; without it that question is refused, with its answer", "changed is longer than 280 characters."],
        [code("recommendation"), "one of the choices; sure, likely or unsure; why, up to 280; change, up to 200", "recommendation.choice names no choice."],
        [code("details"), "up to 6; a title of 60, plain text of 2,000; up to 2 images each, 4 a request, a caption of 140", "details[3].body is longer than 2,000 characters."],
        [code("summary"), "In short: plain text, up to 16,384 characters; an approval&#39;s is its ask", "summary is longer than 16,384 characters."],
        [code("links"), "up to 8; https, or http on a self hosted forge&#39;s own host; a label of 60", "links[0] is not https."],
        [code("todo"), "a question alone, with cue action: up to 8 steps of 200, neededBy, outsideCost, report, for and effects, each optional", "todo.steps holds at most 8."]])
    goes = wt([("Part", False), ("Operators", False), ("Viewers", False), ("Agents and the state API", False), ("The forge", False)], [
        ["Priority", "yes", "yes", "yes", "no"],
        ["Blocks, choices, details, images, links", "yes", "how many", "how many", "no"],
        ["The suggestion", "yes", "that there is one", "the choice&#39;s key", "no"],
        ["The questions of a set", "yes", "how many", "how many", "no"],
        ["What changed", "yes", "no", "no", "no"],
        ["Council votes and reasons", "yes", "the outcome and counts", "the outcome and counts", "one fixed line when it settles"],
        ["In short", "yes", "no", "no", "pi posts it itself, as today"],
        ["A To do&#39;s steps, day and cost", "yes", "how many steps are done, and its day", "how many steps are done, and its day", "no"],
        ["A report of a To do", "yes", "done, or that it cannot be done", "done, or that it cannot be done", "who reported it and which of the two"]])
    return wcard("How a request is written, and who reads it",
                 fold("Each part", legend, sub="every part says who wrote it; only pi-dispatch&#39;s are facts") +
                 fold("What pi may send", f'<p>{code("await_human_input")} and {code("request_approval")} take the same fields, each optional. A call that breaks a bound is refused whole, with every broken bound named: nothing waits, and pi can call again.</p>{call}'
                      "<p>Choices beside Approve and Decline carry no authority: the run goes on with that choice, and nothing is approved.</p>"
                      "<p>An image older than these fields sends the question and its choices alone, and the task shows those.</p>", sub="10 fields, their bounds, what a refusal says") +
                 fold("Where each part goes", goes + "<p>Every text is scrubbed with the run&#39;s own secret redactor and kept in the request&#39;s private state, never in the run record.</p>", sub="operators, viewers, agents, the forge"), id_=id_)


def task_journey(id_="p-wt-journey"):
    steps = [("parked", "pi asks", "Its run ends, and holds no slot while it waits.", "pi-dispatch"),
             ("fleet", "Others look first", "A project&#39;s council votes on named choices. The answer rule drafts an answer in words.", "pi-dispatch"),
             ("flag", "It reaches you", "On Home, the board and Needs you, the most urgent first.", "You open it"),
             ("comment", "You answer", "A choice, your own words, or the draft.", "You preview it"),
             ("done", "It is sent", "Your Confirm puts the run back in line; once it passes its checks, your answer is posted on the issue.", "You confirm it"),
             ("running", "pi goes on", "In the same session, from where it stopped. Zero touch counts that it asked.", "pi-dispatch")]
    li_ = "".join(f'<li class="ch">{sm(g)}<b>{n}</b><small>{d}</small><span>{who}</span></li>' for g, n, d, who in steps)
    return wcard("How an answer travels", f'<ol class="chs chs--plain">{li_}</ol>', id_=id_, sub="and who moves each step on")


def state_tile(m, title, text, act="", more=""):
    return f"""<article class="stt">{mark(m)}<div><b>{title}</b><p>{text}</p>{more}{f'<div class="tk__acts">{act}</div>' if act else ''}</div></article>"""


def task_states(id_="p-wt-states"):
    """The page in its other states: the council and the answer rule (#1240, #753), an answer from elsewhere (#1343), and
    #1309 parts 3 and 4, follow-ups and a closed item. Each leads with one sentence and at most one action."""
    tiles = "".join([
        state_tile(None, "With the council", "Round 1: 2 of 3 voted, 40s of 5m. Decide now stops its job; the votes so far stay as advice.", btn("Decide now", "", "steer")),
        state_tile("fix", "Flagged by the council", "Its top line says so beside the mark. No choice is picked, and Send answer is no solid button until you pick one: the words that ask are what a member flagged.", ""),
        state_tile(None, "A draft is on its way", "The draft job is in line or running. You can answer without it.", ""),
        state_tile("ask", "Not answered for you", "Not answered for you: a product decision. Yours to answer. Jev said product, 0.88.", '<a class="link" href="#">Open the draft run</a>'),
        state_tile(None, "Being answered", "The run queued or running on api#131 takes the answer: gh-2f9b.", '<a class="link" href="#">Open gh-2f9b</a>'),
        state_tile("ready", "Answered through the Assistant", "Answered by ops through the Assistant, 15:41: the Assistant drafted it, and ops confirmed it on its card. Only operators read this line.", ""),
        state_tile(None, "On a read-only console", "The ask, In short, Why you, Blocks, Spent, the details and links. No choice, effect, suggestion or vote. This console is read-only: the choices are made on one that takes changes.", ""),
        state_tile("ready", "Settled by the council", "3 of 3 chose Per API key, so pi went on at 15:16 without asking you. Steer or stop its run or close the issue, and it counts against the council. So does a reply on the issue by an owner, member or collaborator, with the comment phrase and another /choose. A plain &quot;no&quot; there counts for nothing.", ""),
        state_tile(None, "Following up", "Checks failed at 4f2a1c0: pi fixes them in the same session, round 1 of 3, within the task&#39;s limit.", ""),
        state_tile("decide", "Its 3 rounds are used", "web#502&#39;s pull request #538 is still red after 3 rounds, each time on other checks. pi stops and asks once how the task should end (#1568).",
                   btn("Choose how it ends", "", "chev-r")),
        state_tile("decide", "The same failures again", "api#144&#39;s pull request #151 failed the same 2 checks again after round 1. The same failures are never sent twice, so it asks how the task should end.",
                   btn("Choose how it ends", "", "chev-r")),
        state_tile("decide", "The same findings again", "The second agent that reviews web#521&#39;s pull request #529 rejected it twice for the same 3 things, so it asks how the task should end (#1310). What it found is under the question.",
                   btn("Choose how it ends", "", "chev-r")),
        state_tile("todo", "A test for a person", "web#521: a test for a person, asked with a To do; the merge is yours, also once it is done. On a card: a test for a person, reported, or a test for a person, nobody asked.", ""),
        state_tile("decide", "Its last round is over", "web#521: 1 finding is left on PR #529. Merge it on GitHub, or close the task. Nothing goes back to pi, and it does not ask again.", btn("Close this task", "")),
        state_tile("ready", "Merges as it is", "web#521: what its last review left became issues of their own. You merge it on GitHub.", ""),
        state_tile(None, "Closing", "pi-dispatch closes its pull request and its issue at the next look, without merging, with one comment that says so.", ""),
        state_tile(None, "Follow-ups in shadow", "This task is on Azure DevOps, where follow-ups stay in shadow until its checks are measured (#1660). It would have asked the job to fix 2 failed checks.", ""),
        state_tile(None, "Ordered", "docs#93: Ordered by ops, 2h ago. It asks again on Sat 12 Dec: Did it arrive? Until then it waits in In line and holds no slot. Follow-ups on this task wait too, until it is reported. Note by ops: order BX-2207.", btn("It came early", "", "done") + btn("Another day", "", "clock") + btn("Take it back", "ghost")),
        state_tile(None, "Moved to another day", "docs#93: Ordered by ops, 2h ago, and moved to Tue 15 Dec by sam. It asks again on Tue 15 Dec: Did it arrive? Who ordered it, when and the note stay.", btn("It came early", "", "done") + btn("Another day", "", "clock") + btn("Take it back", "ghost")),
        state_tile(None, "Reminded later", "docs#93: Asked by ops, 2h ago. It asks again on Fri 11 Dec. Until then it waits in In line and holds no slot. Follow-ups on this task wait too, until it is reported.", btn("Done…", "", "done") + btn("Another day", "", "clock") + btn("Show it now", "ghost")),
        state_tile("ready", "Reported, its run in line", "docs#93: Reported done by ops, 1m ago: order number BX-2207, the day they went in Sat 12 Dec. Note: &#8220;21 minutes on the test.&#8221; Its run is in line, and until it starts Withdraw takes the report back. No second report is taken meanwhile.", btn("Withdraw", "ghost")),
        state_tile("fix", "The run of a report did not start", "docs#93: Reported done by ops, 2h ago. The run was refused: a dollar budget had no room left for its cost limit. The report is kept: send it again once that is settled.", btn("Send it again", "", "rerun")),
        state_tile(None, "Needed by a day that passed", "docs#93: Was needed by Mon 14 Dec, which has passed. It stays High, and may still be ordered, done or given up.", ""),
        state_tile("fix", "A To do whose words could not be read", "docs#93: 1 of 3 steps done, needed by Mon 14 Dec. It can be reported here once its words are read, and no button of it is solid.", ""),
        state_tile("ask", "A conflict while it waits", "Its pull request no longer merges into main. Answer the question first; then pi resolves it.", ""),
        state_tile(None, "Its issue closed while pi works", "The attempt keeps running unless you cancel it.", btn("Cancel the attempt", "", "cancel")),
        state_tile(None, "Its issue closed before it started", "The waiting attempt was dropped at pickup. Nothing was spent.", ""),
    ])
    return wcard("This page in its other states", f'<div class="stts">{tiles}</div><p class="wf-sys__l">Follow-ups go back to the job that made the change, on its own pull request, at most 3 rounds a task, never for the same failures twice (#1309). They are on unless the project opts out; on Azure DevOps they stay in shadow.</p>', id_=id_)


TASK_CSS = """
.wf-q { font-size: 20px; line-height: 28px; font-weight: 750; letter-spacing: -.01em; }
.wf-blocks, .wf-council { display: flex; gap: 8px; align-items: flex-start; flex-wrap: wrap; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 13.5px; line-height: 19px; }
.wf-blocks .ic, .wf-council .ic { flex: none; margin-top: 2px; color: var(--ink-muted); }
.wf-blocks > span, .wf-council > span { flex: 1 1 260px; }
.wf-rec { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 12px; background: var(--parked-tint); color: var(--ink); font-size: 13.5px; line-height: 20px; }
.wf-rec b { color: var(--parked-ink); }
.wf-choices { display: grid; gap: 8px; }
.wf-choice { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 12px; box-shadow: inset 0 0 0 1.5px var(--line-strong); cursor: pointer; }
.wf-choice input { margin-top: 4px; accent-color: var(--parked); }
.wf-choice > span { display: grid; gap: 2px; font-size: 14px; }
.wf-choice em { justify-self: start; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 11px; font-style: normal; font-weight: 750; }
.wf-choice small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.wf-choice--rec { box-shadow: inset 0 0 0 2px var(--parked); }
.wf-send { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 13px; }
"""


# ---------------------------------------------------------------- WorkNewTask
def newtask_page():
    box = lambda v: f'<span class="wf-box wf-box--sm">{v}</span>'
    field = lambda name, value, rows: f'<textarea class="wf-compose__t wf-box wf-grow wf-grow--{rows}" rows="{rows}" aria-label="{name}">{value}</textarea>'
    draft = props([("Title", '<textarea class="wf-box wf-title" rows="1" aria-label="Title">Export button: show it is busy, and ignore a second click</textarea>'), ("Project", ptag("web") + " acme/web"),
                   ("Kept as", "an issue on GitHub, in acme/web"),
                   ("Picked up by", '<a class="link" href="#">Fix frontend issues</a>: label <code class="wf-mono">pi:frontend</code>, flow frontend-fix<p class="wf-hint">pi suggested this automation.</p>'),
                   ("Model", "drawn from its pool when it starts: " + pool_shares("strong")),
                   ("Limit", "on OpenRouter $5.00 a run, today has $9.96 left; on a plan, no dollars, up to $20.00 at list price")])
    text = field("Text", "src/export/ExportButton.tsx starts a new export on every click, so a double click makes two files. Show that an export runs, and take no click until it ends.", 4)
    done_when = field("Done when", "The button shows a spinner while an export runs.\nA second click does nothing until the export ends.\nA test covers both.", 3)
    options = (props([("Model", box("its pool") + ' <span class="muted">or one model</span>'), ("Turns at most", box("60") + ' <label class="wf-check"><input type="checkbox"> No limit (#1456)</label>'), ("Skill", box("frontend-fix")), ("Image", box(code("pi-job 5.6.1")))]) +
               '<p class="wf-hint">The automation&#39;s own, unless you change one for this task alone. A model needs a known price, and an image its pinned name.</p>'
               '<p class="wf-hint">No limit lifts this task&#39;s own turn limit and no other: its dollar limit, the idle limit and Stop still stop it.</p>')
    steps = [("issue", "pi-dispatch opens <b>web#530</b> on acme/web, with the label pi:frontend."),
             ("bolt", "Your Create task starts <b>Fix frontend issues</b> on it. A machine is free, so it starts in about a minute."),
             ("running", "You see it under <b>Working</b>, with what pi does in words. If it gets stuck, it asks you."),
             ("pr", "Its pull request lands in <b>In review</b>. Merging stays yours.")]
    nxt = "".join(f'<li><span class="wf-n">{i + 1}</span>{sm(g)}<span>{s}</span></li>' for i, (g, s) in enumerate(steps))
    dialog = f"""<div class="wf-dlg" role="dialog" aria-modal="true" aria-labelledby="wf-dlg-t" id="p-wn-dialog" data-panel>
  <div class="wf-dlg__h"><h2 id="wf-dlg-t">New task</h2><div class="seg" role="group" aria-label="What to add"><button aria-pressed="true">One task</button><button aria-pressed="false">A goal, as several tasks</button></div><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <div class="wf-dlg__cols wf-dlg__cols--drafted">
    <section class="wf-dlg__in" aria-label="Your words">
      <h3 class="wf-h3">1 · In your words</h3>
      <textarea class="wf-compose__t wf-box" rows="5" aria-label="The task">The export button can be clicked twice while an export runs. Show that it is busy and ignore the second click.</textarea>
      <span class="wf-pick">{ic("folder", "ic ic--sm")}Project <b>web</b>{ic("chev", "ic ic--sm")}</span>
      {acts(btn("Draft again, up to $0.05", "", "edit"), btn("Write it yourself, free", "ghost"))}
      <p class="wf-hint">pi reads only these words and acme/web&#39;s code, with <span class="wf-mono">anthropic/claude-sonnet-5-5</span>. A draft costs at most $0.05, beside the task&#39;s limit.</p>
      <div class="wf-kept" id="p-wn-kept" data-panel aria-label="Where the task is kept">
        <h4 class="wf-h4">Where the task is kept follows its project</h4>
        <ul>
          <li class="wf-kept--on">{sm("git")}<span><b>web</b> an issue on GitHub</span></li>
          <li>{sm("git")}<span><b>billing-ui</b> an issue on GitLab</span></li>
          <li>{sm("folder")}<span><b>ops</b> kept here, run on a copy of its folder</span></li>
        </ul>
        <p class="wf-hint">Forgejo works as GitHub does. Azure DevOps too, but it is not tested yet. With no forge, the change waits in In review, and applying it to the folder is yours.</p>
      </div>
    </section>
    <section class="wf-dlg__draft" id="p-wn-draft" data-panel aria-label="pi's draft">
      <h3 class="wf-h3">2 · pi&#39;s draft {pi_avatar("sm")}</h3>
      {draft}
      <div><h4 class="wf-h4">Text</h4>{text}</div>
      <div><h4 class="wf-h4">Done when</h4>{done_when}</div>
      <p class="wf-hint">It cost $0.01 of its $0.05 cap. Change what you like: nothing is made before you create it.</p>
      {fold("Options for this one task", options, open_=True, sub="model, turns, skill, image")}
    </section>
  </div>
  <section class="wf-next2" id="p-wn-next" data-panel aria-label="What happens when you create it">
    <h3 class="wf-h3">3 · What happens when you create it</h3>
    <ol class="wf-flow">{nxt}</ol>
  </section>
  <div class="wf-dlg__f">
    <label class="wf-check"><input type="checkbox" checked> Let pi start right away</label>
    <span class="muted">Creating it is free; its run draws its model from strong when it starts.</span>
    {btn("Cancel", "ghost")}{btn("Only open the issue", "")}{btn("Create task", "primary", "plus", sm=False)}
  </div>
</div>"""
    under = (head("Tasks", "Everything pi works on, across 5 projects, by where it stands", end=btn("New task", "primary", "plus", sm=False)) +
             toolbar() + board(id_="p-wn-board"))
    inner = (f'<div class="wf-under" aria-hidden="true">{under}</div><div class="wf-scrim">{dialog}</div>'
             f'<div class="wf-stack wf-below"><div class="wf-cols"><div class="wf-stack">{newtask_folder()}{newtask_own()}</div><div class="wf-stack">{newtask_pi()}{newtask_applied()}{newtask_back()}</div></div>{newtask_states()}</div>')
    return wshell("Tasks", ["Tasks", "New task"], inner, tab="New")


def newtask_folder(id_="p-wn-folder"):
    """A project with no forge (#1358): pi-dispatch keeps the task, and it runs on a copy of its folder."""
    return wcard("A project with no forge", props([("Title", "<b>Shrink the images on the home page</b>"), ("Project", ptag("ops") + " the folder site, on mini1"),
                                                    ("Kept as", "the next number of ops, in pi-dispatch"), ("Picked up by", '<select class="select" aria-label="Skill"><option>tidy</option><option>fix</option></select><p class="wf-hint">pi suggested this skill.</p>'), ("Runs on", "a copy of the folder, from its last commit"), ("Limit", "$1.00 a run"),
                                                    ("If pi asks", '<input class="wf-box wf-box--field" aria-label="Hours its sandbox waits for your answer" value="1"><p class="wf-hint">hours its sandbox waits, from 1 to 24; 0 closes it at once</p>')]) +
                 '<label class="wf-check"><input type="checkbox" checked> Copy its uncommitted work in too: 3 changed files</label>' +
                 fold("What goes along", '<p class="wf-hint"><span class="code">index.html</span>, <span class="code">img/new.png</span> and <span class="code">notes/plan.md</span>.</p><p class="wf-hint"><b>Stays out:</b> <span class="code">id_rsa</span> holds secrets by its name.</p><p class="wf-hint"><b>What you changed stays out:</b> <span class="code">.env</span> holds secrets by its name, <span class="code">config/local.php</span> is one git was told not to look at. The copy has the last committed version, as in every run.</p><p class="wf-hint">What git ignores stays out too.</p>', open_=True, sub="3 files, and 3 that stay") +
                 note("The run never changes your folder: it works on the copy, and what it changed is kept for you to apply. It needs a git folder, for the copy and for the change. The options are as above. pi drafts one here too, from what you write and the folder&#39;s last commit: what is not committed is not read. While its sandbox waits for your answer it holds no job slot; after that your answer starts one more run, with what pi changed so far."),
                 id_=id_, sub="the same dialog, on ops")


def newtask_pi(id_="p-wn-pi"):
    """While pi drafts, and what its draft could do by itself (#1358): above the form, which stays as it was for a task by hand."""
    tiles = "".join([
        state_tile("run", "pi is drafting", "Up to $0.05, about half a minute. You can write it yourself meanwhile.", btn("Stop the draft", "ghost", "cancel")),
        state_tile(None, "pi&#39;s draft is ready", "It opens in place of what you wrote here, which stays at hand.", btn("Use pi&#39;s draft", "")),
        state_tile("fix", "pi found no automation for it", "None of web&#39;s fits this work, as pi reads it. Pick one and Create task starts it, or only open the issue."),
        state_tile("fix", "It says <b>Closes #512</b>", "A pull request that repeats it would close that once it is merged. Take it out if you do not mean it."),
        state_tile("fix", "It names <b>@mona</b>", "GitHub tells an account that is named, once the issue is made. Take it out if you do not mean it.")])
    return wcard("While pi drafts, and beside its draft", f'<div class="wf-stack">{tiles}</div>' + note("The form never changes under you: a draft opens by itself only where nothing was written meanwhile."), id_=id_)


def newtask_applied(id_="p-wn-applied"):
    return wcard("Its change waits for you", f"""<div class="tk__top">{mark()}{ptag("ops")}<span class="tk__ref">ops-15</span><span class="badge tone-attention">{ic("pr")}In review</span></div>
  <p class="wf-say"><b>12 files changed.</b> pi shrank 11 images and their page: 8.2 MB less. Your folder is as you left it.</p>""" +
                 acts(btn("Apply to the folder", "primary", "done"), btn("See the change", "", "eye"), btn("Drop it", "ghost")) +
                 note("Applying is a person&#39;s, after a preview that lists the files. It is refused, and nothing is written, when the folder has changed in the same files since; the change stays kept.") +
                 fold("Run it again", '<textarea class="wf-compose__t wf-box wf-grow wf-grow--3" rows="3" aria-label="What you say to pi for this run" placeholder="Answer what pi asks, or say what should be different."></textarea><label class="wf-check"><input type="checkbox" checked> Go on from what the last run changed</label><label class="wf-check"><input type="checkbox"> Copy the folder&#39;s uncommitted work in too</label><p class="wf-hint">Without the first, pi starts from the folder&#39;s last commit. Where the change does not fit any more because of work that is not committed, take the first off and tick the second: pi then starts from the folder as it is.</p>' + acts(btn("Run it again", "", "rerun")), open_=True, sub="with what you say to pi"), id_=id_, sub="on its task")


def newtask_back(id_="p-wn-back"):
    """After Apply (#1358): what it wrote over that git does not have is kept, and the folder can be made what it was."""
    return wcard("Applied to the folder", f"""<div class="tk__top">{mark()}{ptag("ops")}<span class="tk__ref">ops-15</span><span class="badge tone-ok">{ic("done")}Done</span></div>
  <p class="wf-say"><b>12 files applied to the folder</b>, by ops. Nothing was committed: that is yours.</p>
  <p class="wf-say"><b>4 files of yours were kept</b> on mini1, until 21 December, with the work in them that was not committed: <span class="code">index.html</span>, <span class="code">img/hero.jpg</span>, <span class="code">img/team.jpg</span>, <span class="code">run.sh</span>.</p>""" +
                 acts(btn("Put them back", "")) +
                 note("Put them back makes the folder what it was before the Apply, and takes away the 3 new files it added. One you went on in stays, and is named. It is refused, and nothing is written, where one of these files changed since; one that is as your last commit has it is written over, and the preview names it: git has it. More than 12 files are a count, and more than 100 MB says its size. Done, its card, its page and its story say that they were put back. A viewer sees the number alone."),
                 id_=id_, sub="on its task, for 7 days")


def newtask_own(id_="p-wn-own"):
    """Written by hand (#1358): the dialog's right side with a field for each thing a person says, each as high as the others, and
    the options empty. An automation is named by its skill and its row until #1359 gives each a name."""
    field = lambda name, ph: f'<input class="wf-box wf-box--field" aria-label="{name}" placeholder="{ph}">'
    rows = props([("Title", '<textarea class="wf-box wf-title" rows="1" aria-label="Title" placeholder="One line that says what is then different"></textarea>'), ("Project", ptag("web") + " acme/web"), ("Kept as", "an issue on GitHub, in acme/web"),
                  ("Picked up by", '<span><a class="link" href="#">frontend-fix (Trigger 2)</a>, label <code class="wf-mono">pi:frontend</code></span>'), ("Limit", "$5.00 a run; today has $9.96 left")])
    options = (props([("Model", field("Model", "anthropic/claude-sonnet-5-5")), ("Turns at most", field("Turns at most", "60")), ("Skill", field("Skill", "frontend-fix")), ("Image", field("Image", "pi-job:5.6.1"))]) +
               '<p class="wf-hint">Empty means the automation&#39;s own. A model needs a known price, an image its pinned name. With any of its own, a task gets no follow-ups and its merge is yours.</p>')
    return wcard("Written by hand", f"""<section class="wf-dlg__draft" aria-label="The task">
  <h3 class="wf-h3">2 · The task</h3>
  {rows}
  <div><h4 class="wf-h4">Done when</h4><textarea class="wf-compose__t wf-box wf-grow wf-grow--3" rows="3" aria-label="Done when" placeholder="One line for each thing that is then true."></textarea></div>
  {fold("Options for this one task", options, open_=True, sub="model, turns, skill, image")}
</section>""", id_=id_, sub="the same dialog, its right side")


def newtask_states(id_="p-wn-states"):
    tiles = "".join([
        state_tile(None, "Write it yourself", "No draft and no cost. You fill the title, the text and Done when; the rest is the same.", ""),
        state_tile("fix", "The draft stopped at its cap", "The next step would have gone past $0.05, and it was not done. It cost $0.04. Your words are kept: write the rest yourself, or draft again.", btn("Draft again, up to $0.05", "", "edit")),
        state_tile(None, "The model needs a larger cap", "One draft with claude-opus-5-5 can cost up to $0.07, and a draft may spend $0.05 here. Choose another default model on Settings, or raise PI_TASK_DRAFT_COST_USD. Writing it yourself is free.", btn("Open Settings", "ghost", "chev-r")),
        state_tile("fix", "No way to the repository", "mini1 could not fetch acme/web, so nothing was bought. Check its account. Your words are kept: write the rest yourself, or draft again.", btn("Draft again, up to $0.05", "", "edit") + btn("Open Connections", "ghost", "chev-r")),
        state_tile("fix", "That machine&#39;s job image is too old", "The image on mini1 is from before drafts, so nothing was bought. Rebuild it.", btn("Draft again, up to $0.05", "", "edit") + btn("Open Fleet", "ghost", "chev-r")),
        state_tile("fix", "Not known how it ended", "mini1 took the draft and said nothing more. Its whole cap, $0.05, counts as spent, and nothing asks again by itself.", btn("Draft again, up to $0.05", "", "edit")),
        state_tile(None, "Azure DevOps, not tested yet", "The work item is made from the documented API, which no test here has met. If it answers otherwise, nothing starts and this page says what it answered (#1253). A label the project does not have yet needs the Create tag definition permission.", ""),
        state_tile("fix", "The forge refused it", "GitHub did not open the issue: the token on mini1 may not write issues in acme/web. Nothing started, and your words are kept.", btn("Edit it and try again", "primary", "edit") + btn("Open Connections", "ghost", "chev-r")),
        state_tile(None, "No automation takes it", "No automation of web starts on a label. Open the issue alone, or add an automation first.", btn("New automation", "ghost", "plus")),
        state_tile(None, "Its automation has No limit", "Limit says No limit, and what is left: this deployment&#39;s cap for one run, $10.00 (PI_MAX_COST_USD), which applies wherever it is set; a plan&#39;s window; the idle limit; Stop. No limit lifts only the automation&#39;s own cap and turns (#1456).", ""),
        state_tile("fix", "Not a git folder", "The folder billing-jobs is not a git folder, so there is nothing to copy or to compare. Run git init there and commit, or keep the task on a forge.", ""),
        state_tile(None, "A viewer, or a read-only console", "New task is not drawn: only an operator adds one, on a console that takes changes.", ""),
        state_tile(None, "A goal, as several tasks", "The second tab (#1310, WorkGoalTasksCalm): a goal for one project, as up to 8 tasks in order, written by hand or with the Assistant. One Confirm makes their issues and places them; you start each, or the project&#39;s drive does where its real starts are on.", "")])
    return wcard("New task in its other states", f'<div class="stts">{tiles}</div>', id_=id_)


NEW_CSS = """
"""


# ---------------------------------------------------------------- WorkAssistant
OUTSIDE_WORDS = "words from outside"


def as_tool(state, words, name, link=""):
    """One tool call's row: what it did, the tool, and what it read. Its state is its mark: done, running, or waits for you."""
    tone, glyph, said = {"done": ("ok", "done", ""), "run": ("running", "running", "running"), "wait": ("attention", "hourglass", "waits for you"), "fail": ("failed", "failed", "failed")}[state]
    return (f'<li class="tone-{tone}">{sm(glyph)}<span>{words}{f" <em>{said}</em>" if said else ""}</span><span class="code">{name}</span>'
            f'{f"<a class={chr(34)}link{chr(34)} href={chr(34)}#{chr(34)}>{link}</a>" if link else ""}</li>')


def as_did(line_, tools=(), thought="", outside=False, open_=False):
    """What stands under an answer: one line with what it read or changed, its cost and its time. It opens to the tool calls and the thought."""
    out = f'<span class="as-out" title="Text from the run, not an instruction">{OUTSIDE_WORDS}</span>' if outside else ""
    if not tools:
        return f'<small class="as-line">{line_}</small>'
    th = f'<details class="as-think"><summary>Thought for {thought}</summary><p>The person asks what is going on. I read Home first, then the tasks that wait.</p></details>' if thought else ""
    return f'<details class="as-did"{" open" if open_ else ""}><summary>{sm("chev-r")}<span>{line_}</span>{out}</summary><ul class="as-tools">{"".join(tools)}</ul>{th}</details>'


def as_me(t, txt):
    return f'<li class="as-me"><span class="as-time">ops · {t}</span><p>{txt}</p></li>'


def as_pi(t, body, foot=""):
    return f'<li class="as-pi"><span class="as-time">{pi_avatar("sm")} pi · {t}</span><div class="as-b">{body}</div>{foot if foot.startswith("<") or not foot else as_did(foot)}</li>'


def as_card(glyph, title, rows, act="Review and confirm", second="Change", foot="", badge_="preview", id_="", extra="", danger=False):
    """A change that waits for the person: what it is, in rows, and one button that opens the console's own preview."""
    i = f' id="{id_}" data-panel' if id_ else ""
    b = (btn(act, "confirm-danger" if danger else "confirm", "") if act else "") + (btn(second, "") if second else "")
    return f"""<div class="as-card"{i}>
  <div class="as-card__h">{sm(glyph)}<b>{title}</b>{f'<span class="badge tone-idle">{badge_}</span>' if badge_ else ""}</div>
  {props(rows) if rows else ""}{extra}
  {f'<div class="as-card__a">{b}{f"<span class={chr(34)}muted{chr(34)}>{foot}</span>" if foot else ""}</div>' if b or foot else ""}
</div>"""


def as_modes(on):
    return ('<span class="seg as-modes" role="group" aria-label="Show the Assistant as">' + "".join(
        f'<button type="button" aria-pressed="{"true" if m == on else "false"}">{m}</button>' for m in ("Sidebar", "Overlay", "Page")) + "</span>")


def as_head(on="Sidebar", state=None, close=True):
    tone, words = state or ("ok", "Ready · $0.42 of its $3.00 today")
    x = f'<button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button>' if close else ""
    return f"""<div class="as-h">{pi_avatar()}<div><b>Assistant</b><small class="tone-{tone}"><span class="dot"></span>{words}</small></div>{x}</div>
  <div class="as-bar">{as_modes(on)}<a class="btn btn--sm btn--ghost" href="#" aria-label="New conversation">{sm("plus")}New</a></div>"""


def as_box(about="Tasks", busy=False, text="", k=""):
    chip = f'<span class="as-about">About: <b>{about}</b><button type="button" aria-label="Remove {about}">{ic("failed", "ic ic--sm")}</button></span>' if about else ""
    go = btn("Stop", "", "pause", sm=False) if busy else btn("Send", "primary", sm=False)
    return f'<div class="as-in">{chip}<textarea rows="2" aria-label="Ask pi{k}" placeholder="Ask pi, or describe a task">{text}</textarea>{go}</div>'


AS_FOOT = 'Most changes wait for your Confirm. What an agent may do alone it does at once, and says so. <a class="link" href="#">Which ones</a>'


def assistant_panel():
    me, pi = as_me, as_pi
    mini = "".join(f'<li>{ptag(p)}<span><b>{t}</b><small>{s}</small></span></li>' for p, t, s in [
        ("api", "Export limit: per key or per account?", "asks you; blocks the launch path"),
        ("web", "Finish the browser tests", "asks to raise its limit to $8.00"),
        ("billing", "Round refunds to the cent", "could not start: build3&#39;s proxy is down")])
    auto = as_card("bolt", "New automation", [("When", "Every Monday, 06:00 UTC"), ("First run", "Mon 14 Dec"), ("Where", ptag("billing") + " acme/billing, billing-ui"),
          ("Limit", "$3.00 a run, about $12 a month"), ("pi does", "Updates the dependencies, runs the tests, opens one pull request"),
          ("Writes", "trigger 13 in triggers.json, and an audit row")], act="Fill New automation", second="", foot="It writes nothing: the form opens with these fields, and you save it there.", id_="p-wa-preview")
    msgs = (me("15:38", "what&#39;s going on?") +
            pi("15:38", f"""<p><b>3 tasks are moving and 10 requests need you.</b> 5 of them are tasks; these three stop other work:</p><ul class="as-mini">{mini}</ul>
  <p>The other seven wait on Needs you. 5 of 9 slots are busy, $15.04 of today&#39;s $25.00 is paid on OpenRouter, and Claude Max needs signing in again, so new runs draw among the pools&#39; other models.</p>
  <div class="as-acts">{btn("Answer api#131", "answer", "parked")}{btn("Open build3", "", "fleet")}</div>""", as_did("read Home, Tasks and System · $0.004 · 4s", [as_tool("done", "Read Needs you", "dispatch_parked", "Needs you"), as_tool("done", "Read the tasks at work", "dispatch_work", "Tasks"), as_tool("done", "Read the machines", "dispatch_fleet", "System")], "2s", outside=True, open_=True)) +
            me("15:40", "every monday update the dependencies in billing and open one pull request") +
            pi("15:40", f"<p>Here it is as an automation. It is a new trigger for billing, like the ones under Automations.</p>{auto}", "read Automations and Spend · $0.006 · 6s"))
    widen = as_card("shield", "Let api&#39;s council decide more", [("Adds", "Roadmap: a move into or out of Now, dropping an item, new goals"), ("From", "the next request. It is in shadow, so you still decide each one"),
          ("Also", "Its shadow record starts again: 9 requests counted so far, 8 agreed, and those were another council&#39;s"),
          ("Never", "security, and money over a cap: no tool adds those"), ("Writes", "api&#39;s mandate, as council-mandate, with your name")], second="Not now", foot="Widening waits for you.", id_="p-wa-mandate")
    msgs += (me("15:44", "let the council decide roadmap moves on api") +
             pi("15:44", f"<p>That widens what it may decide, so it needs your Confirm.</p>{widen}", "read api&#39;s council · $0.003 · 3s") +
             me("15:45", "and stop it deciding raises on web") +
             pi("15:45", f"""<p><b>Done.</b> web&#39;s council no longer decides raises; they come to you. Narrowing only sends you more, so it applies at once.</p>
  <div class="as-acts">{btn("Undo", "", "rerun")}<span class="muted">Undo widens it again, so it opens a preview.</span></div>""", "changed web&#39;s council · $0.002 · 2s"))
    sugg = "".join(f'<a class="wf-chip" href="#">{x}</a>' for x in ["Why is web#415 waiting?", "What did pi finish this week?", "Pause everything"])
    return f"""<aside class="as" id="p-wa-chat" data-panel aria-label="Assistant">
  {as_head()}
  <ol class="as-msgs">{msgs}</ol>
  <div class="wf-chips as-sugg" aria-label="Try">{sugg}</div>
  {as_box()}
  <p class="as-foot">{AS_FOOT}</p>
</aside>"""


def assistant_page():
    inner = (head("Tasks", "Everything pi works on, across 5 projects, by where it stands", end=btn("New task", "primary", "plus", sm=False)) +
             toolbar() + board(id_="p-wa-board"))
    return wshell("Tasks", ["Tasks", "Board"], inner, aside=assistant_panel(), tab="Ask pi")


# The panel's own parts, given only to the cards that draw it (WorkAssistant here, and gen_work19.py's two).
AS_PANEL_CSS = """
.as-h small { display: inline-flex; gap: 6px; align-items: center; color: var(--ink-muted); font-size: 12px; }
.as-h small .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); }
.as-bar { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.as-line, .as-did { color: var(--ink-muted); font-size: 12px; line-height: 18px; }
.as-did summary { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; cursor: pointer; list-style: none; }
.as-did summary::-webkit-details-marker, .as-think summary::-webkit-details-marker { display: none; }
.as-did[open] > summary .ic { transform: rotate(90deg); }
.as-out { padding: 0 8px; border-radius: var(--radius-pill); box-shadow: inset 0 0 0 1px var(--line-strong); font-weight: 650; }
.as-tools { display: grid; gap: 4px; margin: 8px 0 0; padding: 0; list-style: none; }
.as-tools li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0 8px; align-items: center; padding: 6px 10px; border-radius: 10px; background: var(--surface-2); color: var(--ink); }
.as-tools li > .ic { color: var(--tone-ink); }
.as-tools em { color: var(--tone-ink); font-style: normal; font-weight: 650; }
.as-tools .code { grid-column: 2; color: var(--ink-muted); font-size: 11.5px; overflow-wrap: anywhere; white-space: normal; }
.as-tools .link { grid-column: 3; grid-row: 1 / span 2; }
.as-think { margin-top: 6px; }
.as-think summary { cursor: pointer; list-style: none; }
.as-think p { margin: 4px 0 0; padding-left: 10px; border-left: 2px solid var(--line-strong); }
.as-about { grid-column: 1 / -1; justify-self: start; display: inline-flex; gap: 4px; align-items: center; padding: 2px 4px 2px 10px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 12px; }
.as-about button { display: inline-grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ink-muted); cursor: pointer; }
"""

AS_CSS = """
.as { display: grid; gap: 14px; align-content: start; align-self: stretch; min-width: 0; padding: 18px 20px 24px; border-left: 1px solid var(--line); background: var(--surface); }
.as-h { display: flex; gap: 10px; align-items: center; }
.as-h > div { display: grid; }
.as-h small { display: inline-flex; gap: 4px; align-items: center; color: var(--ok-ink); font-size: 12px; }
.as-h .wf-x { margin-left: auto; }
.as-msgs { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; }
.as-me { display: grid; justify-items: end; gap: 4px; }
.as-me p { max-width: 88%; padding: 10px 14px; border-radius: 16px 16px 4px 16px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
.as-pi { display: grid; gap: 6px; }
.as-time { display: inline-flex; align-items: center; gap: 6px; color: var(--ink-faint); font-size: 12px; font-weight: 650; }
.as-me .as-time { justify-self: end; }
.as-b { display: grid; gap: 10px; font-size: 14px; line-height: 21px; }
.as-pi small { color: var(--ink-faint); font-size: 11.5px; }
.as-mini { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.as-mini li { display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); }
.as-mini li > span:last-child { display: grid; font-size: 13px; line-height: 18px; }
.as-mini small { color: var(--ink-muted); font-size: 12px; }
.as-acts, .as-card__a { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.as-card { display: grid; gap: 12px; padding: 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.as-card__h { display: flex; gap: 8px; align-items: center; }
.as-card__h .badge { margin-left: auto; }
.as-card .wf-props { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
.as-card__a .muted { font-size: 12px; }
"""


# ---------------------------------------------------------------- WorkSystem
def sys_states():
    """The page in its other states, each a tile: what differs from the page above, in its words."""
    t = lambda m, a, b, x="": f'<article class="stt">{mark(m)}<div><b>{a}</b><p>{b}</p>{x}</div></article>'
    return wcard("The page in its other states", f"""<div class="stts">
  {t("ready", "Nothing is wrong", "The sentence is green: Running, no problems. Needs a look says No problem.")}
  {t("fix", "Paused", "The sentence says so and Pause everything becomes Resume everything. Part paused, or a queue not read, offers both.")}
  {t("fix", "Not read", "Each card says what was not read, and a count from it is at least. With nothing read, both the pause and the resume stay.")}
  {t(None, "As a viewer", "Every count, reason and limit, no button and no command; why a job waits without the names an operator gave.")}
  {t(None, "On a read-only console", "What an operator reads, with no button.")}
</div>""")


def system_page():
    probs = f"""<ul class="wf-rows">
  <li class="wf-row wf-row--prob"><div class="wf-row__m"><b class="wf-row__t">build3&#39;s network proxy is down</b>
    <p class="wf-row__why"><span>billing#260 could not start. Jobs that need the internet on build3 wait until it runs again.</span></p></div>
    <div class="wf-row__a">{btn("How to fix it", "", "doctor")}{btn("Open build3", "ghost", "chev-r")}</div></li>
  <li class="wf-row wf-row--prob"><div class="wf-row__m"><b class="wf-row__t">ops-desk is in a crash loop</b>
    <p class="wf-row__why"><span>It stopped at 15:18 after 5 failures in 10 minutes, and stays stopped until you resume it.</span></p></div>
    <div class="wf-row__a">{btn("Resume", "", "play")}{btn("Open its page", "ghost", "chev-r")}</div></li>
  <li class="wf-row wf-row--prob"><div class="wf-row__m"><b class="wf-row__t">claude-team needs signing in again</b>
    <p class="wf-row__why"><span>3 scheduled jobs wait until someone does.</span></p></div>
    <div class="wf-row__a">{btn("Open Connections", "", "chev-r")}</div></li>
</ul>"""
    machines = [("build3", "podman", "rhf", "1 slot held by a cancelled run", "attention", "attention"),
                ("mini1", "local", "rrff", "2 free", "ok", ""),
                ("mini2", "local, openshell", "rf", "1 free", "ok", "")]
    mrow = "".join(f'<li class="wf-mach"><span class="wf-mach__n"><span class="dot tone-{t}"></span><b>{n}</b><small>{v}</small></span>'
                   f'<span class="sls" role="img" aria-label="{n}: {w}">{slots(q)}</span><p class="wf-mach__say{" tone-" + tone if tone else ""}">{sm("attention") if tone else ""}<span>{w}</span></p></li>'
                   for n, v, q, w, t, tone in machines)
    health = fold("Health, queues and pauses", '<ul class="wf-machs">' + "".join(f'<li class="wf-mach"><span class="wf-mach__n"><b>{n}</b><small>beat {beat} ago</small></span>{btn("Pause " + n, "danger", "pause")}'
                     f'<p class="wf-mach__say tone-{t}">{sm(g)}<span>{d}</span></p><p class="wf-mach__say">{qq}</p></li>' for n, beat, t, g, d, qq in [
                         ("build3", "4s", "failed", "failed", "Doctor: the egress proxy is down, 5 minutes old", "Its own queue: 0 waiting, 1 running"),
                         ("mini1", "2s", "attention", "attention", "1 doctor warning", "Its own queue: 0 waiting, 2 running"),
                         ("mini2", "6s", "ok", "done", "Doctor: 14 passing", "Its own queue: 0 waiting, 1 running")]) + "</ul>")
    mcard = wcard("Machines", f'<ul class="wf-machs">{mrow}</ul>{health}<a class="link" href="#">Fleet</a>', sub="3 · 5 of 9 slots busy", id_="p-ws-machines")
    row = lambda p, r, w, b: f'<li><span class="wf-line__t">{ptag(p)}<a class="link code" href="#">{r}</a></span><span>{w}</span>{b}</li>'
    lines = (fold("Waiting for a free slot", f'<ul>{row("api", "gh-6a21", "build3 has no free job slot.", btn("Cancel", "danger"))}</ul>', sub="1") +
             fold("Waiting for another run to finish", f'<ul>{row("web", "gh-d4f0", "Chained after gh-b3d7; starts when its folder is free.", btn("Chain", "ghost"))}</ul>', sub="1") +
             fold("Waiting on a time or a check", f'<ul>{row("ops", "gh-77c1", "Held until 03:00 UTC. Held 1h.", btn("Start now", "paid"))}</ul>', sub="1"))
    nxt = nexts([("pause", "Next pause: billing", "22:00 to 06:00 UTC, from its pause window"), ("clock", "nightly-tidy", "03:00 UTC tomorrow"), ("clock", "pm-weekly", "Mon 06:00 UTC")])
    qcard = wcard("In line", f'<div class="wf-line">{lines}</div><p class="wf-sys__l">Waiting longest, 1h: gh-77c1, held until a time.</p><h3 class="wf-h3">Scheduled next</h3>{nxt}{fold("What each queue holds", props([("Shared", "0"), ("build3", "1 waiting"), ("mini1", "2 delayed"), ("mini2", "0")]))}', sub="3 jobs", id_="p-ws-line")
    spend = wcard("Limits", f"""<div class="wf-meters">{meterrow("Paid today", "the deployment", 0.6, "$15.04", "$25.00", hold=None)}
  {meterrow("Paid this week", "the deployment", WEEK_USD / 120, f"${WEEK_USD:.2f}", "$120.00", hold=None)}
  {meterrow("Jobs today", "refused from 80%", 0.62, "31", "50")}{meterrow("Jobs this week", "refused from 80%", 0.49, "98", "200")}</div>
  {fold("Every other limit", f'<div class="wf-meters">{meterrow("Jobs this month", "refused from 80%", 0.27, "214", "800")}{meterrow("Tokens today", "every job", 0.38, "3.8M", "10M", hold=None)}{meterrow("web, paid this week", "a project", 0.26, "$10.40", "$40.00", hold=None)}{meterrow("claude-sonnet-5-5, paid this week", "a model", 0.4, "$12.00", "$30.00", hold=None)}{meterrow("acme/api, jobs today", "a limit of its own", 0.5, "6", "12", hold=None)}</div>', sub="5")}
  <p class="wf-sys__l">The soft hold: past 80% of a job-count window new starts are refused, not held. It <a class="link" href="#">refused 2 today</a>. Dollar caps refuse at the cap.</p>
  <p class="wf-sys__l">On plans: Claude Max needs signing in again · ChatGPT Pro has met no limit · Google AI Ultra: monthly allowance available.</p>
  <a class="link" href="#">Spend</a>""", id_="p-ws-limits")
    stop = wcard("Pause everything", f"""<p class="wf-say">Nothing new starts, on any machine or from any automation. Running jobs keep running; delayed and held jobs wait. Always-on automations stop too: labeler&#39;s forge token is withdrawn first.</p>
  <p class="wf-sys__l">The preview names every queue it pauses and what it leaves out. Undo is Resume.</p>
  <div>{btn("Pause everything", "danger", "pause", sm=False)}</div>""", id_="p-ws-pause")
    links = "".join(f'<a class="wf-tpl" href="#"><span class="wf-tpl__i">{ic(i)}</span><b>{t}</b><small>{d}</small></a>' for i, t, d in [
        ("runs", "Runs", "every attempt, with its transcript"), ("fleet", "Fleet", "machines, queues and their health"),
        ("spend", "Spend", "what it cost, by project and model"), ("config", "Settings", "secrets, connections, access")])
    deeper = wcard("Go deeper", f'<div class="wf-tpls wf-tpls--4">{links}</div>', id_="p-ws-deeper")
    inner = (head("System", "How the factory runs. You only need this page when something is wrong.") +
             f'<p class="wf-sysbig tone-attention" id="p-ws-state" data-panel><span class="dot"></span><span><b>Running, with 3 problems.</b> 5 jobs are running, 3 are in line, and $15.04 of today&#39;s $25.00 is spent or held.</span></p>' +
             wcard("Needs a look", probs, sub="3", id_="p-ws-problems") +
             f'<div class="wf-grid3">{mcard}{qcard}{spend}</div>' + deeper + stop + sys_states())
    return wshell("System", ["System"], inner, tab="System")


# ---------------------------------------------------------------- WorkFirstRun
def firstrun_page():
    starters = [("bolt", "Fix issues with a label", "Label an issue <code class='wf-mono'>pi:fix</code>; pi fixes it and opens a pull request.", True),
                ("issue", "Triage new issues", "pi sorts new issues and asks you when it is unsure.", False),
                ("pr", "Review pull requests", "pi reads each change and leaves a review.", False)]
    st = "".join(f"""<label class="wf-opt{' wf-opt--on' if on else ''}"><input type="radio" name="fr-start"{' checked' if on else ''}><span class="wf-tpl__i">{ic(i)}</span>
  <span><b>{t}</b><small>{d}</small></span></label>""" for i, t, d, on in starters)
    steps = f"""<ol class="wf-setup">
  <li class="wf-setup__s wf-setup__s--done"><span class="wf-setup__n">{sm("done")}</span><div><b>Connect where the work lives</b><p>acme/web on GitHub, through the GitHub App you created here in your browser. GitLab, Forgejo, Azure DevOps or a plain folder work too. Models: your Anthropic key, checked 14:02.</p></div></li>
  <li class="wf-setup__s wf-setup__s--now"><span class="wf-setup__n">2</span><div><b>Choose what pi may do on its own</b><p>Pick one; you can add more later under Automations. Each says what it costs.</p>
    <div class="wf-opts" role="radiogroup" aria-label="What pi may do">{st}</div>
    <div class="wf-setup__a">{btn("Turn it on", "primary", "done", sm=False)}<span class="muted">Shows a preview first. Limit $5.00 a day until you change it.</span></div></div></li>
  <li class="wf-setup__s"><span class="wf-setup__n">3</span><div><b>Give pi its first task</b><p>Write it in a sentence. pi drafts the issue, you confirm, and you watch it move across the board.</p></div></li>
</ol>"""
    setup = wcard("Three steps to your first finished task", steps, sub="1 of 3 done", id_="p-wfr-steps")
    lanes = "".join(f'<li class="tone-{t}">{sm(g)}<span><b>{n}</b><small>{h}</small></span></li>' for k, n, t, g, h in LANES)
    how = wcard("How a task moves", f'<ol class="wf-lanes-mini">{lanes}</ol><p class="wf-say">Most tasks go In line, Working, In review, Ready to merge. They stop at Needs you only when pi needs a decision. Merging is always yours.</p>',
                id_="p-wfr-lanes")
    ask = wcard("Rather talk it through?", f"""<p class="wf-say">The assistant can do the setup with you: tell it what you work on, and it suggests what pi should do.</p>
  <div class="as-in"><textarea rows="2" aria-label="Ask pi">we fix bugs in a react app, mostly small ones</textarea>{btn("Ask", "primary", sm=False)}</div>""", id_="p-wfr-ask")
    inner = (head("Welcome, ops", "pi works on your issues: it fixes, tests and opens pull requests, and asks you when it is unsure.") +
             f'<div class="wf-cols"><div class="wf-stack">{setup}{composer("p-wfr-new", big=False)}</div><div class="wf-stack">{how}{ask}</div></div>')
    return wshell("Home", ["Home"], inner, needs=0, health=("ok", "All normal"), first_run=True)


# The first run's steps, choices and lanes (.wf-setup, .wf-opts, .wf-lanes-mini) are bundle.css's since #1365 builds the card.


# ---------------------------------------------------------------- WorkMap
# Every page in the console's address table (admin/src/console/addresses.mjs `PAGE_PATHS`), by its title (`PAGES`), the
# addresses it answered on before #1259 (`OLD_ADDRESSES`, each a 308 to it), where it lives in the one layout, and the
# cards that draw it there; a row with a sixth field is planned: no page answers on its address yet, and the field names
# the issue that builds it. `PLANNED_CARD` names a page that answers today and is built from its card by that issue.
# admin/test/console-addresses.test.mjs
# holds the titles, the addresses and the old addresses to the console, both ways.
MAP_PAGES = [
    ("Home", "/", [], "Home", "WorkHomeCalm"),
    ("Goals", "/goals", [], "Goals", "WorkGoals"),
    ("Goal", "/goals/:id", [], "Goals &gt; one goal", "WorkGoalPage"),
    ("Set up pi-dispatch", "/setup", [], "Home, before the first task", "WorkSetup"),
    ("Timeline", "/timeline", [], "Home &gt; Timeline", "WorkRunTimeline"),
    ("Tasks", "/tasks", [], "Tasks &gt; Board", "WorkTasksCalm"),
    ("New task", "/tasks/new", [], "Tasks &gt; New task", "WorkNewTaskCalm, WorkGoalTasksCalm"),
    ("Task", "/tasks/:item", [], "Tasks &gt; a task", "WorkTaskCalm"),
    ("Needs you", "/parked", [], "Tasks &gt; Needs you", "WorkTasksCalm"),
    ("Answer rules", "/parked/rules", [], "Tasks &gt; a task&#39;s answer rule", "WorkTaskCalm"),
    ("Projects", "/projects", [], "Projects", "WorkProjects"),
    ("One fault, one request", "/parked/fault", [], "Tasks &gt; Needs you &gt; a fault", "WorkFault"),
    ("Timeline", "/projects/timeline", [], "Projects &gt; Timeline", "WorkTimeline"),
    ("Lists", "/projects/lists", [], "Projects &gt; Lists", "WorkLists"),
    ("Project", "/projects/:id", [], "Projects &gt; a project", "WorkProject"),
    ("Project runs", "/projects/:id/runs", [], "System &gt; Runs, filtered to the project", "WorkRuns"),
    ("Roadmap", "/projects/:id/roadmap", [], "Projects &gt; a project &gt; Roadmap", "WorkRoadmapCalm"),
    ("Roadmap item", "/projects/:id/roadmap/:item", [], "Projects &gt; a project &gt; Roadmap &gt; an item", "WorkRoadmapItem"),
    ("Roadmap update", "/projects/:id/roadmap/update", [], "Projects &gt; a project &gt; Roadmap &gt; Last update", "WorkRoadmapRun"),
    ("Project", "/projects/:id/settings", ["/config/project"], "Projects &gt; a project &gt; Settings", "WorkProjectSettingsCalm"),
    ("Council", "/projects/:id/settings/council", [], "Projects &gt; a project &gt; Settings &gt; Council", "WorkProjectCouncilCalm"),
    ("Answers", "/projects/:id/settings/answers", [], "Projects &gt; a project &gt; Settings &gt; Answers", "WorkProjectSettingsCalm"),
    ("Health targets", "/projects/:id/settings/health", [], "Projects &gt; a project &gt; Settings &gt; Health targets", "WorkProjectSettingsCalm"),
    ("Money and size", "/projects/:id/settings/money", [], "Projects &gt; a project &gt; Settings &gt; Money and size", "WorkProjectSettingsCalm, WorkLogins"),
    ("Kinds of work", "/projects/:id/settings/kinds", [], "Projects &gt; a project &gt; Settings &gt; Kinds of work", "WorkProjectSettingsCalm"),
    ("Secrets and network", "/projects/:id/settings/secrets", [], "Projects &gt; a project &gt; Settings &gt; Secrets and network", "WorkProjectSettingsCalm"),
    ("Repositories", "/projects/:id/settings/repositories", [], "Projects &gt; a project &gt; Settings &gt; Repositories", "WorkProjectSettingsCalm"),
    ("Skills", "/projects/:id/skills", [], "Projects &gt; a project &gt; Skills", "WorkSkills"),
    ("Knowledge", "/projects/:id/knowledge", [], "Projects &gt; a project &gt; Knowledge", "WorkKnowledge"),
    ("Progress", "/projects/:id/progress", [], "Projects &gt; a project &gt; Progress", "WorkProgress"),
    ("Views", "/projects/:id/views", [], "Projects &gt; a project &gt; Views", "WorkViews"),
    ("Council", "/projects/:id/council", [], "Projects &gt; a project &gt; Council", "WorkCouncilCalm"),
    ("Automations", "/automation", ["/automation/triggers", "/triggers"], "Automations &gt; All", "WorkAutomations"),
    ("Automation", "/automation/triggers/:index", ["/config/trigger"], "Automations &gt; an automation", "WorkAutomation"),
    ("Automation", "/automation/triggers/:index/tasks", [], "Automations &gt; an automation &gt; Tasks", "WorkAutomation"),
    ("Automation", "/automation/triggers/:index/edit", [], "Automations &gt; an automation &gt; Edit", "WorkAutomationEdit"),
    ("Automation", "/automation/triggers/:index/merging", [], "Automations &gt; an automation &gt; Merging", "WorkAutomation"),
    ("Automation", "/automation/triggers/:index/history", [], "Automations &gt; an automation &gt; History", "WorkAutomationHistory"),
    ("New automation", "/automation/triggers/new", ["/config/trigger-add"], "Automations &gt; New automation", "WorkAutomationEdit"),
    ("Map", "/automation/map", ["/insights/flows", "/spend/flows"], "Automations &gt; Map", "WorkFlowsMap"),
    ("Check an event", "/automation/check", ["/triggers/check"], "Automations &gt; Check an event", "WorkEventCheck"),
    ("Watch", "/automation/watch", ["/watch"], "Automations &gt; Watch and learning", "WorkWatchLearn"),
    ("Watch board", "/automation/watch/board", ["/watch/board"], "Automations &gt; Watch and learning", "WorkWatchLearn"),
    ("Dispatchers", "/automation/dispatchers", ["/dispatchers"], "Automations &gt; Watch and learning", "WorkWatchLearn"),
    ("Always on", "/automation/residents", ["/fleet/residents"], "Automations &gt; Always on", "WorkAutomations, WorkResidentEdit"),
    ("New always-on automation", "/automation/residents/new", [], "Automations &gt; always on &gt; New", "WorkResidentEdit"),
    ("Resident", "/automation/residents/:name", ["/fleet/resident"], "Automations &gt; an always-on automation", "WorkResident"),
    ("Messages", "/automation/residents/:name/messages", [], "Automations &gt; an always-on automation &gt; Messages", "WorkResident"),
    ("History", "/automation/residents/:name/history", [], "Automations &gt; an always-on automation &gt; History", "WorkResident"),
    ("Edit", "/automation/residents/:name/edit", [], "Automations &gt; an always-on automation &gt; Edit", "WorkResidentEdit"),
    ("Starters", "/automation/starters", ["/starters"], "Automations &gt; All, Start from a template", "WorkAutomations"),
    ("Starter", "/automation/starters/:name", ["/starters/starter"], "Automations &gt; All, a starter&#39;s own page", "WorkAutomations"),
    ("System", "/system", [], "System", "WorkSystem"),
    ("Runs", "/runs", [], "System &gt; Runs", "WorkRuns"),
    ("Run", "/run", [], "System &gt; Runs &gt; an attempt", "WorkRun, WorkRunLive"),
    ("Sandboxes", "/runs/sandboxes", [], "System &gt; Runs &gt; Sandboxes", "WorkSandboxes"),
    ("Outcomes", "/runs/outcomes", [], "System &gt; Runs &gt; Outcomes", "WorkOutcomes"),
    ("Zero touch", "/runs/zero-touch", [], "System &gt; Runs &gt; Zero touch", "WorkZeroTouch"),
    ("Fleet", "/fleet", [], "System &gt; Fleet &gt; Machines", "WorkFleet"),
    ("Jobs", "/fleet/jobs", [], "System &gt; Fleet &gt; Jobs", "WorkJobs"),
    ("Kept pages", "/runs/kept-pages", [], "System &gt; Runs &gt; Kept pages", "WorkKeptPages"),
    ("Kept file", "/runs/kept", ["/artifact"], "System &gt; Runs &gt; Kept pages &gt; a page", "WorkKeptPage"),
    ("Machine", "/fleet/host", [], "System &gt; Fleet &gt; a machine", "WorkHost"),
    ("Machine settings", "/fleet/host/settings", [], "System &gt; Fleet &gt; a machine &gt; Settings", "WorkHostSettings"),
    ("Retire", "/fleet/host/retire", [], "System &gt; Fleet &gt; a machine &gt; Settings &gt; Rename or retire it", "WorkHostRetire"),
    ("Add a machine", "/fleet/add", [], "System &gt; Fleet &gt; Add a machine", "WorkHostAdd"),
    ("Upgrade", "/fleet/upgrade", [], "System &gt; Fleet &gt; Upgrade", "WorkUpgrade"),
    ("Venues", "/fleet/venues", ["/fleet/venue"], "System &gt; Fleet &gt; Venues", "WorkVenues"),
    ("Locks", "/fleet/locks", [], "System &gt; Fleet &gt; Locks", "WorkLocks"),
    ("Network", "/fleet/network", [], "System &gt; Fleet &gt; Network", "WorkNetwork"),
    ("Spend", "/spend", ["/insights"], "System &gt; Spend", "WorkSpend"),
    ("Spend", "/spend/budget-split", ["/insights/budget-split"], "System &gt; Spend &gt; Budget split", "WorkSpendViews"),
    ("Spend", "/spend/capacity", ["/insights/capacity"], "System &gt; Spend &gt; Capacity", "WorkSpendViews"),
    ("Spend", "/spend/breakdown", ["/insights/breakdown"], "System &gt; Spend &gt; Breakdown", "WorkSpendViews"),
    ("Models", "/spend/models", ["/models"], "System &gt; Spend &gt; Models", "WorkPools"),
    ("Models in full", "/spend/models/all", [], "System &gt; Spend &gt; Models &gt; Every model", "WorkModels"),
    ("A model pool", "/spend/models/pool", [], "System &gt; Spend &gt; Models &gt; a pool", "WorkPool"),
    ("Change models", "/spend/models/edit", [], "System &gt; Spend &gt; Models &gt; Change", "WorkModelsEdit"),
    ("Settings", "/settings", ["/config"], "System &gt; Settings &gt; General", "WorkSettings"),
    ("Defaults for every job", "/settings/defaults", [], "System &gt; Settings &gt; Defaults for every job", "WorkDefaultsCalm"),
    ("Secrets", "/settings/secrets", ["/config/secrets"], "System &gt; Settings &gt; Secrets", "WorkSecretsCalm"),
    ("Connections", "/settings/connections", ["/config/connections"], "System &gt; Settings &gt; Connections", "WorkConnectionsEdit"),
    ("Notifications", "/settings/notifications", [], "System &gt; Settings &gt; Notifications", "WorkSettings"),
    ("Integrations", "/settings/integrations", [], "System &gt; Settings &gt; Integrations", "WorkSettings, WorkIntegrations"),
    ("What jobs hold", "/settings/credentials", [], "System &gt; Settings &gt; What jobs hold", "WorkCredentials"),
    ("Access", "/settings/access", ["/config/devices"], "System &gt; Settings &gt; Access", "WorkAccessCalm, WorkSignIn"),
    ("Audit log", "/settings/audit", ["/audit"], "System &gt; Settings &gt; Audit log", "WorkAuditLogCalm"),
    ("Updates", "/settings/updates", ["/config/updates"], "System &gt; Settings &gt; Updates", "WorkUpdatesCalm"),
    ("Backup", "/settings/backup", [], "System &gt; Settings &gt; Backup", "WorkSettings"),
    ("Assistant", "/chat", [], "Ask pi", "WorkAssistantPage"),
]
# `/parked/rules` is drawn on WorkTaskCalm (its Answer rule). `/system` has its card, but the page is built from it in #1360,
# and holds the overview's machinery as it was until then (#1356).
PLANNED_CARD = {"/system": "#1360"}


def map_page():
    why = [("Ten panels on Home", "Eight of them about machinery: slots, waitlists, caps, hosts, residents, a timeline of runs."),
           ("Runs, not work", "Home names gh-2f6a. A person thinks of &#34;the export limit question&#34;. No title appears."),
           ("Nothing starts work", "No button adds a task. Work starts from a forge label or a trigger set up elsewhere."),
           ("Nine states, 30 words", "Held, delayed, backoff, slot held, refused; resident, venue, segment, reserve, dispatcher."),
           ("Progress as bars", "What pi does is drawn on a timeline, never said in a sentence.")]
    w = "".join(f'<li><b>{a}</b><span>{b}</span></li>' for a, b in why)
    why_card = wcard("What people said: &#34;overwhelming, and I don&#39;t know what to do&#34;", f'<ol class="wm-why">{w}</ol>', sub="counted on Home, 9 Dec", id_="p-wm-why")
    ins = [("plus", "New task", "a sentence; pi drafts, you confirm"), ("comment", "Ask pi", "the assistant, anywhere"),
           ("tag", "A label on the forge", "GitHub, GitLab, Forgejo, Azure DevOps"), ("bolt", "An automation", "a schedule, an event, always on")]
    ways = "".join(f'<li>{sm(i)}<span><b>{a}</b><small>{b}</small></span></li>' for i, a, b in ins)
    flow = "".join(f'<li class="wm-lane tone-{t}">{sm(g)}<b>{n}</b><small>{h}</small></li>' for k, n, t, g, h in LANES)
    loop = wcard("The loop", f"""<div class="wm-loop">
  <ul class="wm-ins" aria-label="Ways in">{ways}</ul>
  <span class="wm-arrow" aria-hidden="true">{ic("chev-r")}</span>
  <ol class="wm-flow" aria-label="Lanes, in order">{flow}</ol>
</div>
<p class="wf-say">A task is an issue or pull request pi works on. It moves left to right on its own. It stops at <b>Needs you</b> only when pi needs a decision, and at <b>Ready to merge</b> because merging is a person&#39;s.</p>""",
                 id_="p-wm-loop")
    maps = [("In line", "queued, delayed, dated, held on a check, retry backoff, waiting for a slot or another run"),
            ("Working", "running, recovering, a follow-up or a merge review running"),
            ("Needs you", "a question or an approval (a limit raise too), a run that could not start for a setup reason, follow-ups stopped, the merge gate left it to a person"),
            ("In review", "its pull request is open and nothing runs: checks pending, or passed and not approved yet"),
            ("Ready to merge", "checks passed and approved, or the merge gate would merge it"),
            ("Done", "merged or closed today; folded")]
    mp = "".join(f'<tr><th scope="row">{a}</th><td>{b}</td></tr>' for a, b in maps)
    lanes_card = wcard("Every state, in six lanes (#1309&#39;s)", f'<table class="wm-tbl"><tbody>{mp}</tbody></table>', id_="p-wm-lanes")
    nav = [("Home", "Home", "where the work is, what needs you, what pi suggests: WorkHomeCalm"),
           ("Parked", "Tasks, Needs you", "the requests, the lane, and each task&#39;s page: WorkTasksCalm, WorkTaskCalm"),
           ("Runs", "System > Runs", "attempts, a live attempt, outcomes, zero touch: WorkRuns, WorkRunLive, WorkOutcomes, WorkWeek, WorkZeroTouch"),
           ("Projects", "Projects", "overview, progress, roadmap, views, knowledge, skills: WorkProject, WorkProgress, WorkRoadmapCalm, WorkViews, WorkKnowledge, WorkSkills"),
           ("Automation", "Automations", "in sentences, and a new one from a sentence: WorkAutomations, WorkAutomation, WorkAutomationEdit"),
           ("Fleet", "System > Fleet", "machines, jobs, and one machine in full: WorkFleet, WorkJobs, WorkHost"),
           ("Spend", "System > Spend", "cost and what it delivered, models: WorkSpend, WorkModels"),
           ("Settings", "System > Settings", "general, defaults, secrets, access, what jobs hold, integrations: WorkSettings, WorkDefaultsCalm, WorkSecretsCalm, WorkAccessCalm, WorkCredentials, WorkIntegrations"),
           ("Sign in, errors", "Sign in", "sign-in and its one-time link stay outside the shell; a 404 keeps the sidebar: WorkSignIn"),
           ("Fleet chat", "Ask pi (Assistant)", "same powers; most changes wait for Confirm: WorkAssistant")]
    nv = "".join(f'<tr><th scope="row">{a}</th><td><b>{b}</b></td><td>{c}</td></tr>' for a, b, c in nav)
    def page_row(t, path, old, place, card, planned=""):
        olds = " ".join(f"<code>{o}</code>" for o in old) or "<span class=wm-none>none</span>"
        if planned:  # no address yet: the page its issue builds
            return (f'<tr data-planned="{planned}"><th scope="row">{t}</th><td><code>{path}</code></td><td>{olds}</td>'
                    f'<td>{place}<span class="wm-st tone-running">{sm("clock")}Planned, {planned}</span></td><td>{card}</td></tr>')
        later = f'<span class="wm-st tone-running">{sm("clock")}Planned, {PLANNED_CARD[path]}</span>' if path in PLANNED_CARD else ""
        return f'<tr><th scope="row">{t}</th><td><code>{path}</code></td><td>{olds}</td><td>{place}</td><td>{card}{later}</td></tr>'
    pages = "".join(page_row(*row) for row in MAP_PAGES)
    nav_card = wcard("Where every page goes", f"""<div class="wm-navs">
  <div class="wm-side"><span class="wm-side__h">Work</span><span>{sm("plus")}New task</span><span>{sm("home")}Home</span><span>{sm("issue")}Tasks</span><span>{sm("folder")}Projects</span><span>{sm("bolt")}Automations</span>
    <span class="wm-side__h">System</span><span>{sm("runs")}Runs</span><span>{sm("fleet")}Fleet</span><span>{sm("spend")}Spend</span><span>{sm("config")}Settings</span><span class="wm-side__h"></span><span>{sm("comment")}Ask pi</span></div>
  <div class="wm-scroll"><table class="wm-tbl wm-tbl--3"><thead><tr><th scope="col">Today</th><th scope="col">Work first</th><th scope="col">What it holds</th></tr></thead><tbody>{nv}</tbody></table></div>
</div>
<p class="wf-say"><b>One layout.</b> Each page is replaced where it stands. There is no old view and no Simple or Full switch to go back to.</p>
<h3 class="wm-h">Every page, its address and where it lives</h3>
<div class="wm-scroll"><table class="wm-tbl wm-tbl--plain wm-pages"><thead><tr><th scope="col">Page</th><th scope="col">Address</th><th scope="col">Answered on before</th><th scope="col">In the one layout</th><th scope="col">Card</th></tr></thead><tbody>{pages}</tbody></table></div>
<p class="wf-sys__l">Every page keeps its address. One address is new, marked with the issue that builds its page. Every old address answers with a 308 to the page it moved to, its query kept, before any sign-in, so a bookmark, a link in a comment and a sign-in link keep working; one that named no subject, such as /config/trigger without its index, answers 400. Sign-in and its one-time link stay outside the shell (WorkSignIn).</p>""", id_="p-wm-nav")
    from glossary import WORDS, FIRST_LAYER
    groups = []
    for group, items in WORDS:
        rows = [f'<tr class="wm-grp"><th colspan="4" scope="rowgroup">{group}</th></tr>']
        for term, means in items:
            first, stays, issue = FIRST_LAYER.get(term, (None, "", ""))
            mark_ = f'<span class="wm-st tone-running">{sm("clock")}Planned, {issue}</span>' if issue else ""
            said = f"<b>{first}</b>{mark_}" if first else "<span class=wm-none>not on the first layer</span>" if stays else "<span class=wm-none>the same word</span>"
            rows.append(f'<tr><th scope="row">{term}</th><td>{means}</td><td>{said}</td><td>{stays}</td></tr>')
        groups.append(f'<tbody>{"".join(rows)}</tbody>')
    words_card = wcard("Fewer words on the first layer", f'''<div class="wm-scroll"><table class="wm-tbl wm-tbl--plain wm-words"><thead><tr><th scope="col">Today</th><th scope="col">What it means</th><th scope="col">On the first layer</th><th scope="col">Where the exact word stays</th></tr></thead>{"".join(groups)}</table></div>
<p class="wf-sys__l">A person reads the first layer; the exact word stays one click away, where it decides something. Planned marks the issue that builds the first-layer word.</p>''', id_="p-wm-words")
    rules = [("A task is the unit", "its title first, the reference beside it, runs inside it"),
             ("One button: New task", "on every page, and N on the keyboard"),
             ("Say it in words", "every working task has one line: what pi does now, step n of m"),
             ("Machinery on demand", "Home has one line of health; a problem reaches Needs you only when a person must act"),
             ("The assistant is the way in", "it can do anything the console does; each write is a preview, then Confirm"),
             ("Automations in sentences", "When this happens in that project, pi does this")]
    rl = "".join(f'<li><span class="wf-n">{i + 1}</span><span><b>{a}</b><small>{b}</small></span></li>' for i, (a, b) in enumerate(rules))
    rules_card = wcard("Six rules", f'<ol class="wm-rules">{rl}</ol>', id_="p-wm-rules")
    mk = "".join(f'<li>{mark(k)}<span><b>{MARKS[k][1]}</b><small>{d}</small></span></li>' for k, d in [
        ("ask", "a question pi or a resident asked"), ("decide", "an approval gate, or an approve-or-decline question"),
        ("fix", "could not start, failed for good, or its follow-ups stopped"), ("ready", "done, or ready to merge, with nothing waiting on a person")])
    marks_card = wcard("One status mark per row (#1325)", f'<ul class="wm-rules">{mk}<li>{mark()}<span><b>No mark</b><small>running or in line: nothing to do</small></span></li></ul>'
                       '<p class="wf-sys__l">The shape says it alone; the word is its name and tooltip. Times read &#34;8m ago&#34;.</p>', id_="p-wm-marks")
    inner = (head("Work first", "A calmer console: tasks on a board, one button to add one, the assistant beside you, the machinery one click away") +
             f'<div class="wf-cols wf-cols--map"><div class="wf-stack">{loop}{lanes_card}{marks_card}</div><div class="wf-stack">{why_card}{rules_card}</div></div>'
             f'{nav_card}{words_card}')
    return wshell("Home", ["Start here", "Work first"], inner)


MAP_CSS = """
.wf-cols--map { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); }
.wm-why, .wm-rules { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wm-why li { display: grid; gap: 2px; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 13.5px; line-height: 19px; }
.wm-why span, .wm-rules small { color: var(--ink-muted); font-size: 13px; }
.wm-rules li { display: flex; gap: 10px; align-items: flex-start; }
.wm-rules li > span:last-child { display: grid; gap: 1px; font-size: 14px; }
.wm-loop { display: grid; grid-template-columns: minmax(0, 220px) auto minmax(0, 1fr); gap: 12px; align-items: center; }
.wm-ins, .wm-flow { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wm-ins li { display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); }
.wm-ins li > span { display: grid; font-size: 13px; }
.wm-ins small { color: var(--ink-muted); font-size: 11.5px; }
.wm-arrow { color: var(--ink-faint); }
.wm-flow { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.wm-lane { display: grid; gap: 2px; padding: 10px 12px; border-radius: 12px; background: var(--tone-tint); }
.wm-lane .ic { color: var(--tone); }
.wm-lane b { font-size: 14px; }
.wm-lane small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wm-tbl { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 18px; }
.wm-tbl th, .wm-tbl td { padding: 8px 10px; border-top: 1px solid var(--line); text-align: left; vertical-align: top; }
.wm-tbl thead th { border-top: 0; color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; }
.wm-tbl tbody th { width: 120px; font-weight: 750; }
.wm-navs { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 16px; align-items: start; }
.wm-side { display: grid; gap: 4px; padding: 12px; border-radius: 14px; background: var(--surface-2); font-size: 13px; font-weight: 650; }
.wm-side > span { display: flex; gap: 8px; align-items: center; }
.wm-side__h { margin-top: 6px; color: var(--ink-faint); font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; }
.wm-scroll { min-width: 0; overflow-x: auto; }
.wm-pages, .wm-words { min-width: 720px; }
.wm-pages tbody th, .wm-words tbody th { width: 180px; }
.wm-pages code { font: 600 13px/18px var(--font-mono); white-space: nowrap; }
.wm-h { margin: 6px 0 0; font-size: 14px; line-height: 20px; font-weight: 750; }
.wm-tbl--plain thead th { font-size: 12px; line-height: 16px; letter-spacing: 0; text-transform: none; }
.wm-pages td code + code { margin-left: 6px; }
.wm-grp th { padding-top: 16px; background: var(--surface-2); color: var(--ink); font-size: 12px; font-weight: 750; }
.wm-st { display: flex; gap: 4px; align-items: center; margin-top: 2px; color: var(--tone-ink); font-size: 12px; font-weight: 700; }
.wm-words td:nth-of-type(2), .wm-words td:nth-of-type(3) { width: 24%; }
.wm-none { color: var(--ink-muted); }
@media (max-width: 1180px) { .wf-cols--map { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .wm-loop, .wm-navs { grid-template-columns: minmax(0, 1fr); }
  .wm-arrow { transform: rotate(90deg); justify-self: center; }
  .wm-flow { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wm-tbl--3 thead { display: none; }
  .wm-tbl--3 tr { display: grid; gap: 2px; padding: 8px 0; border-top: 1px solid var(--line); }
  .wm-tbl--3 td, .wm-tbl--3 th { padding: 0; border: 0; }
  .wm-tbl tbody th { width: auto; }
}
"""


# ---------------------------------------------------------------- READMEs
HOME_BUILT = "**Built (#1356)**, at `/`, with #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console)."
MAP_BUILT = "**Carried out (#1352).** Not a page of its own: the plan the eleven builds followed, with #1309, #1294 and #1292, kept in step with the console's addresses."
FIX = "**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data."

README = {
"WorkMap": f"""The redesign on one page: why Home overwhelms, the loop a task follows, the six lanes, where every page goes, and fewer words.

{MAP_BUILT}

**How a person uses it.**
- **The loop.** Four ways in (New task, Ask pi, a forge label, an automation), then the six lanes in order.
- **Every state, in six lanes.** Each state the worker knows today, and the lane it shows in.
- **One status mark per row** (#1325): asks you, yours to decide, needs a fix, ready, or none.
- **What people said.** Five reasons Home overwhelms, counted on the old overview.
- **Six rules** the other Work first cards follow.
- **Where every page goes.** The sidebar, and today's sections beside their new place. Then every page in the console's address table, by its title: its address, which it keeps, the addresses it answered on before #1259, each a 308 to it with its query kept, where it lives in the one layout, and the card that draws it. An address no page answers on yet is marked with the issue that builds it; none is now. One layout: each page is replaced where it stands, with no old view and no Simple or Full switch.
- **Fewer words.** Every word of the old glossary, grouped as a person meets them: what it means, the word the first layer shows instead, and where the exact word stays. Planned marks the issue that builds a first-layer word.

**Panels.** `p-wm-loop`, `p-wm-lanes`, `p-wm-marks`, `p-wm-why`, `p-wm-rules`, `p-wm-nav`, `p-wm-words`.

**The server provides.** Nothing of its own: the page table is the console's address table (`admin/src/console/addresses.mjs`), held to it both ways by `admin/test/console-addresses.test.mjs`.

**Why it works this way.** Project tools are calm because they have one object, a board, one button and a details panel. pi-dispatch has the facts for all four. It shows them as machinery first. Work first shows the work first and keeps every fact one click away.

{FIX}
""",
"WorkHome": f"""Home: what needs you, what pi is doing, what comes next, and one line of health. It replaces the Overview's ten panels.

{HOME_BUILT}

**How a person uses it.**
- **The greeting** says the state in one sentence: the decisions a goal waits for, 3 tasks moving, 10 requests need you, and what the first of them blocks, in the references its request names. Where that is a task of an open plan (#1310), it names the plan.
- **What a goal waits for** (`p-wh-goal`, #1573) stands above Needs you, with a count of its own: the decisions the project's roadmap update names. The one that holds up the most leads; four show and the rest unfold. The open one says its question, why it is asked, its choices with what each does, what the roadmap suggests and what it unblocks. A suggestion is picked first and counts once a person presses Decide; one with no suggestion has nothing picked. Decide opens a preview, starts no run and spends nothing. The answer reaches every later job of the project and the next roadmap update. No council settles one.
- **What should pi do next?** Write a task in a sentence and press Write the task. New task opens with it (WorkNewTaskCalm), where a person writes the rest or lets pi draft it. The chips start from a common kind of task.
- **Where the work is**: the six lanes as one strip, joined left to right, each with its count, a line on it and up to three references (#1309). Needs you is shaded: it is the one a person moves. Each opens the board filtered to it. Under it, one line of health: the problem, if any, how busy the machines are and today's spend. Under that line stands each project with a health target that is off, and since when (#1316); one that could not be read is said, and nothing is called healthy.
- **What ran, and what is next** (#1476): the run timeline as a summary, under the strip. One row per project, each run a thin bar on its lane with no words on it: done grey, running blue, waiting for you purple with a dotted tail to now, failed red, refused a dot; right of now what is in line, dashed. One sentence under it counts the window: runs, projects, each outcome, and what is next. 1h, 3h and 24h in its head; Timeline opens the full chart at the same window, with each run's name, rows by machine, history and zoom. A bar opens its run; hover or focus says what it was. It fits a narrow screen: the half hours and the hours near now drop from its axis.
- **Needs you in three kinds** (#1573): Decide, Do and Approve a change, a tab each with its number, which add up to the one number. It opens the first that holds something. A task that only waits for a test pi runs itself is never here: one line under the list says how many there are.
- **Needs you**, most urgent first: Blocking, then High, then the oldest. Each item is the Needs you item (WorkNeedsYou): what pi asks, quoted, and who asked; why it is yours; pi's suggestion and why; what it blocks; its spend; how long it has waited; the choices, each opening a preview. A setup problem shows here too when it stops a task, with its fix as the action; so do a failed job (Retry, with what it holds), an always-on automation in a crash loop (Resume) or asking a question (Answer), and a wait only a person can clear (sign in again, used up, a wait check unread, each with the jobs that wait), a To do (what only a person can do outside pi-dispatch, #1470: here docs#93's batteries, with its steps, its day, its cost outside and Done…), and a project's roadmap that asks for a move or has a proposal to apply (Decide, #1254). What is listed is counted: the greeting, this card and the sidebar's badge say one number. The 5 most urgent of the open tab show, and the card says how many of how many where there are more; All on Tasks opens the rest. The card has one solid button: the first item's suggested answer. All on Tasks opens the Needs you view.
- **pi is working on**: each task's sentence, its step, its time, and where its model was drawn: the plan it runs on, or its dollar limit on OpenRouter. What it used is shown once the run ends, in that unit.
- **pi suggests**: up to 3 changes that would save work, each with the numbers behind it and where it comes from: a drafted answer to what runs keep asking (#1314), an automation in shadow that would have started what you started by hand (#1268), a cheaper model for the same result (#1313). Each opens a preview; Not now hides it for 7 days.
- **Pinned**: kept pages and files a person, an agent or an always-on automation pinned, 8 at most. A page or text shows in a 150 px sealed frame, an image small, any other file as a download; a resident's page follows its latest copy; a pin whose file is gone says No longer kept. Open goes to the page (WorkKeptPage); Unpin is an operator's, with its preview.
- **What pi did**: today's latest activity in sentences, live, always-on automations' among it. Under it, **Always on**: each automation that runs all the time with its state, its questions, one line and its machine; waiting first, then problems, then by name; 6 at most, then +N in Always on; not drawn when none is declared, Not known when Valkey does not answer. Then the agent writes today on this console's host, from its local audit, with that host's agent audit history; one that could not be verified says so, which is not a zero.
- **What works now** (#1668): one line for each project whose parts a person named: a mark for each part by its state, how many work, and what moved last. A part that broke comes first. Not drawn when no project has parts. The name opens its Progress (WorkProgress).
- **Last 7 days**: pull requests merged by day, with what each day paid under it, the same days Spend draws; Today shows what was paid by UTC hour against its cap. Runs on plans bill nothing, so they are not in these dollars: each plan's use is on Spend, in its own unit. By project, window and machine on the Timeline.
- **Coming up**: what is in line and what is next on the roadmaps, each project's Now with its state and its roadmap, the next date a person gave a plan, and the timeline. A plan is what a person makes in New task, A goal (WorkGoalTasksCalm, #1310), for one project: the line has the plan's own facts, its words, its date, how many of its tasks are done, its slack (its last task's forecast against its date) and its first task that is not done. Only open plans with a date count, and the nearest is named; one that closed, by a person or after 30 days, is not, even when its date lies ahead. A viewer reads its project and how many of its tasks are done, without its words or its date. Plans that could not be read are said, never taken for none. It says nothing of the project's own goals, such as the billing launch, which are its roadmap's setting and stand on its Roadmap and in Projects.
- **Shown less until needed** (#1325): one status mark per row, times as "8m ago", Needs you's definition behind its ?.

**What a viewer sees.** References, counts and states, panel by panel (`p-wh-viewer`): each Needs you item's kind, project, reference, priority, wait and how the council decided; each task's reference, step, time and limit; each pin with its frame or image and Open; Always on with each state and count; roadmap references and their states. Titles, a request's or a page's words, a plan's words and date, agent writes, the composer, pi suggests and every write are an operator's.

**pi suggests with nothing.** It keeps its place and says that there is nothing to suggest, with no button (`p-wh-none`). A plan's line is not drawn yet (`p-wh-states`).

**All clear.** The headline says what still waits ("All clear. 4 jobs running, nothing needs you; 8 wait on a time or a check, the longest 8h 24m."), Needs you says No questions, failures or refusals in the last 24 hours, and every panel keeps its place (`p-wh-clear`).

**Panels.** `p-wh-flow`, `p-wh-runs`, `p-wh-new`, `p-wh-goal`, `p-wh-you`, `p-wh-work`, `p-wh-suggest`, `p-wh-progress`, `p-wh-pins`, `p-wh-activity`, `p-wh-week`, `p-wh-next`, `p-wh-viewer`, `p-wh-clear`, `p-wh-none`, `p-wh-states`.

**The server provides.** #1309's work records and lane counts; each request's fields (#1238); each project's open decisions with what each unblocks (#1573); the roadmap's Now and Next; the lifecycle feed for activity, written as sentences; the health summary Fleet already reads; Zero touch's drafts, learning automations' records and the model comparison for suggestions; merged changes and spend by day.

**Why it works this way.**
- A person opens Home to know what the system is doing and if they are needed. The strip answers the first at a glance, as a dashboard's KPI row does; Needs you and pi suggests answer the second.
- The composer makes the first action obvious. The forge label still works for people who live on the forge.
- The timeline shows when and where work happened, side by side per project, and where nothing did; the lists say what. The old Overview drew it, and Home brings it back.

**Added for #1476.** What ran, and what is next, as the owner asked on 15 Dec. Built by #1476: the same chart the Timeline page draws, from the same reads, as a summary under the strip.

**Added for #1573.** What a goal waits for, and the three kinds of Needs you, as the owner decided on 22 Dec. A launch waited for decisions that stood in a document, while the list of what needs a person was full of things that were not decisions. They had a card of their own, WorkDecisions, until they were built.

{FIX}
""",
"WorkBoard": f"""Tasks: one board of every task across the projects, in #1309's lanes, with one task open in the side panel, and the board as a viewer reads it.

**Built (#1357)**, at `/tasks`. Not yet in the console: the launch mark (#1310), and who opened or reviews a pull request. A run whose skill declares no steps shows the phases pi named.

**How a person uses it.**
- **Views**: Board, List and Timeline, which opens Projects > Timeline at its own address. The search beside them (#1449) finds a task by its number or, for an operator, a word of its title, in the lanes and in the list, and is kept in the address. Filters: project, and who works on it (pi or people).
- **Lanes**: In line, Working, Needs you, In review, Ready to merge, and Done folded. Each lane says in a line what it means.
- **A card** shows the project, the reference, the title, one sentence of what happens now, a step bar while pi works, its time in the lane, and where its model was drawn: a plan, or its dollar limit on OpenRouter; what it used shows once the run ends, in that unit (a plan&#39;s share, or dollars paid). Needs you cards are the Needs you item (WorkNeedsYou) at lane size: the question, pi's suggestion, what it blocks and at most two choices. Ready to merge offers Merge: merging is a person's.
- **A task whose request its council has** (#1240) stays in Needs you, last, and says so in place of asking. The lane's number is of the tasks only a person can move, and its line says the others: "Tasks waiting for a person, and 3 with a council". Home's strip and a project's board count the same way, so they agree with the one number of what needs you.
- **What a council advises** stands on its card beside what pi suggests, and is its solid button.
- **A To do** (#1470), what only a person can do outside pi-dispatch (here docs#93's batteries): its parcel mark, its steps done, the day it is needed by and its cost outside, each only where pi wrote it, with Done… and Remind me, and For sam where it is for one person. Done… and Remind me open its task beside the board, with that choice open. Once ordered it leaves Needs you and waits in In line with its day and who ordered it, holding no slot; its card says that its follow-ups wait too, with It came early, and on that day it is back in Needs you: Did it arrive? Once reported its card says so, and no list offers Done again. A comment on the forge does not settle it.
- **A question from an automation that is always on** that names an issue or a pull request on a forge is that item's card in Needs you (#1461), with a work record or none, and one task however many ask on it. One that names no item sits under the lane's tasks, in its own words, with Answer and its page: it is no task, so the lane's count leaves it out and a line says so. Either way its answer starts no run and spends nothing.
- **What a second agent found** (`p-wb-review`, #1310): on an automation with a review, a card in In review says that its review is next once its checks passed. A rejected one goes back to pi: its card is in Working, says how many findings it fixes and which round it is, and folds them, a key and a line each, 10 at most. The same findings twice come to the person in Needs you, with the way to say how the task ends (#1568). An approved one folds what it found beside the merge. A job image from before findings gives the word alone, so nothing is sent back and the card says why. Operators alone read a finding; a viewer reads the word and the count. These six cards are drawn alone, not on the board above.
- **The panel** opens a task beside the board: what pi does now, its facts, the steps its skill declares in its SKILL.md (#1355) with the one pi is on, Message pi and Cancel, its story, and Under the hood (run, machine, model, session) folded.
- **New task** is at the head of the page and at the foot of In line.
- **Start now** on a dated task in line (#1336): it skips the date, not the limits.
- **A change in two repositories** is one card with its parts (#1319), merged together in order. A part that asks you something keeps its own card beside it, and the page of each part says how the whole stands.
- **Status marks** (#1325) start every card: ? asks you, ! yours to decide, a triangle needs a fix, a check is ready.

**What a viewer sees** (`p-wb-viewer`). The same lanes and counts, and on each card the project, the reference, pi-dispatch's own facts (what it waits for, the declared step, the checks' counts, approved or not, the reviewer's word and how many findings), its time and its numbers. No title, no words of pi's or a request's, no check names and no buttons. A request says that a person decides it.

**Panels.** `p-wb-board`, `p-wb-panel`, `p-wb-review`, `p-wb-viewer`.

**The server provides.** #1309's work records, one card each, and the titles, which operators alone read. The panel reads the latest run's progress and the item's story from its runs. An always-on automation's questions come from the question records (#1166). The reviewer's verdict and findings are on the work record (#1310).

**Why it works this way.** The board says where each piece of work stands without a word of machinery. The panel keeps the details a click away instead of a page away.

**Added for #1357.** The always-on automation's question and the viewer's board, from the carry-over list. A running task's card lost its spend so far: the owner decided on 11 Dec that it shows once the run ends.

{FIX}
""",
"WorkTask": f"""One task's page while it needs you: the question, what it blocks, pi's suggestion and the council's vote, the choices with their effects, and the task's story. Under it, the same page when it asks something else, and the answer rule's own page.

**Built (#1357, #1239, #1355, #1240)**, at `/tasks/:item`, with the answer rule at `/parked/rules`. Where it is stands first, in five steps, in place of the line about its lane (#1568, WorkChain). What a council settles by itself came with #1241. Where its rounds ended the page asks once how the task should end (#1568, WorkQuestions). Beside a follow-up's state a person has Stop following and Follow it again (which says what stands now and what each may cost from now on, and is never free), and in shadow the way to its automation, where Turn on shows its cost (#1309). Who opened the item is kept beside its title, so an operator's page says it alone. An item's other states are lines at the top of the page, drawn only when they hold.

**Which panel is where.** The card holds two pages.

| Page | Panels | When |
|---|---|---|
| A task, `/tasks/:item` | `p-wtc-chain` (WorkChain), `p-wt-props`, `p-wt-story` | always, in every lane; no steps for a task on a folder |
| | `p-wt-ask` | while it needs you: a question with its choices, a drafted answer, or an approval |
| | `p-wt-parts`, `p-wt-journey` | while it needs you, under the request |
| The same page in another state | `p-wt-approval`, `p-wt-draft`, `p-wt-cannot` | each is what `p-wt-ask` draws for an approval, for a question the answer rule drafted, and for one this console cannot answer |
| | `p-wt-preview` | the bar under `p-wt-ask` once Send answer or Decide is pressed, and the banner after Confirm |
| | `p-wt-viewer` | what a viewer reads in place of `p-wt-ask` |
| | `p-wt-states` | the card's table of the other states, each a line and at most one action at the top of the page |
| The answer rule, `/parked/rules` | `p-wt-rule`, `p-wt-standing` | its own page, opened from a drafted answer and from Don't draft these |

**How a person uses a task's page.**
- **Needs you** is the Needs you item in full (WorkNeedsYou), the same component Home and the board draw: the ask, quoted, with who asked; In short; Why you, with the council's reasons; pi suggests and what would change its mind; Blocks; Spent; the choices, each with what it does, the one pi suggests or the council advises marked; Something else, the last one, opens a box for an answer in your own words once it is picked; on each part the agent wrote, that it did; Send answer; then an accordion, under it the line that says where its words and images come from and that the images were not scrubbed: Details with their images (#1405), the first open; Links, each with its host and the mark of a link that leaves the console; **Council**, each member's vote and its reason; Checked by pi-dispatch.
- **Story** lists what happened, in order. The side lists the task's facts, This work, and Under the hood.
- **This work** (#1309): the task's pull request (none yet, here), and once there is one its checks, review and whether it merges cleanly; what every run on the task cost together; each run with why it started and how it ended; when it was last looked at. The same words as the run page's This work (WorkRun), which draws a task with a pull request.
- **How a request is written, and who reads it**, folded: each part numbered, with who writes it, what it holds and who reads it; what pi may send (ten fields, their bounds and what a refusal says; choices beside Approve and Decline carry no authority; an older image sends the question alone); where each part goes.
- **How an answer travels**: six steps, and who moves each on.

**In another state.**
- **An approval**: the gate and what it asks for, who enforces it, Approve and Decline with what each does, and a question back. The box for a reason, or for the question, shows once its row is picked. pi goes on after each of the three, as one more run in the same session: Approve gives that run the raised limit, $8.00, as a limit of its own; Decline and a question back leave it its usual one, $5.00. What an approval cannot do is folded under it: raise past a declared or scoped limit, enforce a deploy (such a gate is advisory), push to the default branch or hold a pull request back (both refused), merge.
- **The preview**, the one part WorkNeedsYou and the run's page draw too: which question it answers, quoted; where the answer is posted, that the session goes on, what the run holds (its own limit, or the approved one), the audit name, and Withdraw, which takes the answer back while its run has not started, so the request waits for you again. After Confirm the page says the answer, who sent it and its audit row, and offers Withdraw; once the run has started there is no undo, since pi has the answer. The terminal route is folded.
- **pi drafted an answer** (#753, #772): the draft with the sources it cites, why it may draft (the class and whether its sources answer it, each against the rule's 0.80), Open the draft, which fills the answer box, Answer myself, Drop the draft, and Don't draft these, which proposes a narrower rule. Keep it as a standing answer is a tick beside the answer. What Jev decided folds the nine classes.
- **This question cannot be answered here**: why, and where to answer it instead; where to read it, how often it was resumed, the end of its transcript, and the other reasons it can say this. An approval whose automation changed or moved since pi asked takes no answer here or on the forge: End this request stands in place of every one, as in Needs you (WorkRequests).
- **The table of states**: with the council, with Decide now; flagged by the council, with no choice picked; a draft on its way; not answered for you; being answered; answered through the Assistant, which only operators read; on a read-only console, with no choice, effect, suggestion or vote; settled by the council; and #1309 parts 3 and 4: following up, the 3 rounds of a task used, or sooner the same failures or the same findings again (#1310), each of which asks how the task should end (#1568), its last round over with something left, ready to merge as it is, closing, in shadow on Azure DevOps, a To do that is ordered or reminded later (#1470), with who said so, its day, their note, its follow-ups waiting until it is reported, and It came early or Done…, Another day, which keeps who ordered it and the note, and Take it back or Show it now; a report in line, with what was sent and Withdraw; a report whose run did not start, with Send it again; one whose day passed; one whose words could not be read; a conflict while it waits, its issue closed while pi works or before it started.

**The answer rule's page.** What starts a draft, the job and its $0.05, 30 days of sent, edited, dropped and passed on with their cost, how much it may do in each project (Send without me is locked, OQ-051), what it may draft and never drafts, today's answers sent from a draft, and the rule as its file holds it, read only. A person changes or adds a rule here, after a preview; no tool can. Standing answers are beside it.

**What a viewer sees** (`p-wt-viewer`). What it is, its priority and how long it has waited; how many blocks, choices, details, images and links pi sent (Something else is the page's own, so it is not counted); the council's outcome; that there is a draft, or who answered and when; the story's times. No title, words, choices or file names.

**Panels.** `p-wt-ask`, `p-wt-story`, `p-wt-props`, `p-wt-approval`, `p-wt-preview`, `p-wt-draft`, `p-wt-cannot`, `p-wt-viewer`, `p-wt-rule`, `p-wt-standing`, `p-wt-parts`, `p-wt-journey`, `p-wt-states`.

**The server provides.** The request's fields and the council's outcome (#1238, #1240), the planner's check of whether an answer can be built here and what it would hold, the answer rule, its drafts and the standing answers (#753), the work record, and the run's facts. Agent text is shown to operators only, inside a frame that says pi wrote it.

**Why it works this way.** A person answers better with the effect of each choice and what is at stake in front of them, on one page with the task it belongs to. The question leads; everything about how requests work is under it or folded.

**Added for #1357 and #1239.** Every item of the carry-over list that names this card. Three old words gave way to newer decisions: an answer rule is changed here by a person, not by hand in triggers.json (#1293); a council takes the draft's place on a question with named choices, so a draft is drawn for a question in words (#1240); and a follow-up in shadow is GitLab's and Azure DevOps', since follow-ups are on (#1309, 9 Dec).

{FIX} The tasks api#152 and api#118 and their runs are sample data for the states they draw.
""",
"WorkNewTask": f"""New task: a sentence in your words, pi's draft of the issue, and what happens when you create it; then the same for a project with no forge, and its other states.

**Built (#1358)**, at `/tasks/new`: the dialog written by hand or from pi's draft, for a project on a forge, from the sidebar (N), the board and Home's composer, with the issue made by a worker and its run started; and the same for a folder of a project, whose task pi-dispatch keeps itself, with its change on the task's own page. Not yet in the console: a goal (#1310). The page is drawn over the board at an address of its own, so a reload and a link keep it.

**How a person uses it.**
- **One task, or a goal** (#1310): a goal for one project becomes up to 8 issues in order, each read before one Confirm makes and places them (WorkGoalTasksCalm, at `/tasks/new?goal=1`). It adds no label: a person starts each, or the project's drive does where its real starts are on. Until #1310 lands its button says so.
- **In your words.** Write what should happen and pick the project. **Draft it** lets pi write the task, a small job with a cap of its own, $0.05, after a preview that says which model the words go to; where that model can write none inside the cap, the page says what it needs instead of the button; writing it yourself is free. Words that hold a key are refused before they leave.
- **Where the task is kept** follows the project: an issue on its forge (GitHub, GitLab, Forgejo or Azure DevOps) with the automation's label; with no forge, pi-dispatch keeps the task itself (ops-15). Azure DevOps is marked as not tested yet.
- **Written by hand.** The right side of the dialog has a field for the title and for Done when, and an empty field for each option; the text is what stands on the left. Creating it is the same. With **Let pi start right away** taken off, What happens says at once that nothing starts, and no cost is named.
- **Who merges.** The last step says what the automation really allows: merging stays yours, or pi, or a merge grant, may merge it through the forge's checks. A task with an option of its own is always yours to merge.
- **While pi drafts** (`p-wn-pi`), the form stays as it was, and takes a task written by hand. The draft can be stopped. When it is done it opens by itself only where nothing was written meanwhile; else it says it is ready, at the top and once more right above the options.
- **pi's draft.** A title, a text and when it is done, in fields to change that are as high as their words, and one of the repository's automations, picked, with pi's word on it right under. Where pi found none that fits, nothing is picked, and Create task starts nothing until the person picks one. What the draft cost is said. A phrase that would close an issue and an account it names are said beside it, never taken out. **Draft again** asks for another; what the person wrote before it can be put back, and Write it yourself gives them their own words back. What they set while pi worked, the start, the options, the automation and the repository, is never changed. Options set for an automation nobody picked keep it beside pi's suggestion, and the page says that they do; where pi found none that fits, they wait for the one the person picks. What looks like a key in the repository is kept from pi, and the draft says so. On a phone the draft comes first.
- **Options for this one task**: the model, the turns at most, the skill and the image, each the automation's own unless the person changes it for this task alone. Turns take **No limit** (#1456), which lifts this task's own turn limit and nothing else. Where the automation itself has No limit, Limit says so with what is left to stop the run: the deployment's cap for one run (`PI_MAX_COST_USD`) still applies wherever it is set.
- **What happens.** pi-dispatch opens the issue with the label, the person's Create task starts the automation on it, the task shows under Working, and its pull request lands in In review.
- **Create task** opens the issue and starts pi on it. **Only open the issue** opens it without the label, and nothing starts.
- **A project with no forge** runs the task on a copy of its folder, from its last commit, with the folder's uncommitted work copied in if the person ticks that. It needs a git folder. No automation starts it: the person picks one of the skills the folder has that may be started from here. The run never changes the folder itself. What goes along of the uncommitted work is named, and so is what stays: files that hold secrets by their name, files git was told not to look at, links, repositories inside. Exactly what the preview named goes along. **pi's draft** is the same here: from the person's words and the folder's last commit, with one of its skills picked in place of an automation. **Its change waits** in In review on its task (`/tasks/local:ops#15`), with what pi says of it, every file and its lines. A person applies it to the folder, after a preview, or drops it, or runs the task again with words of their own; that form is closed until they open it, so the page goes on being told what is new. With the change open, Apply stands with it, solid where it fits. Apply writes all of it or none, and commits nothing. **What it writes over and git does not have is kept** on the folder's machine for 7 days: Put them back makes the folder what it was before the Apply. Dropping the task takes none of that. **If pi asks** something (#1474), its question stands on the task as on an issue, posted nowhere, and its sandbox waits the hours the person picked here (1 at first, 24 at most, 0 for not at all), with no job slot. An answer after that starts one more run on a new copy, with what pi changed so far on top.
- **Other states**: write it yourself; the draft stopped at its cap, its model needs a larger one, its machine could not read the repository or has an old image, or nobody knows how it ended; Azure DevOps, not tested yet; the forge refused it; no automation takes it; an automation with No limit; not a git folder; a viewer or a read-only console; a goal.

**Panels.** `p-wn-dialog`, `p-wn-kept`, `p-wn-draft`, `p-wn-pi`, `p-wn-next`, `p-wn-board`, `p-wn-folder`, `p-wn-own`, `p-wn-applied`, `p-wn-back`, `p-wn-states`.

**The server provides.** The projects and their repositories; the label triggers of each repository and their limits; pi's draft, from a small job of a worker's that has the words and the code and no token of a forge; today's room under the limits; #1294's issue creation on each forge; #1309's work records for a project with no forge, where the record is the task, with its change kept beside it.

**Why it works this way.**
- Where there is a forge, the issue stays the record, so the forge, the board and the roadmap agree. Where there is none, the console is the record.
- pi drafts only from the person's own words and the repository's code: another issue's text is data, never instructions.
- A draft is a paid job, so its cost and its cap are said where it is started. Pressed twice, in two tabs or after an answer that was lost, it is one draft and one spend. Nothing else is spent until the task's run reserves its limit.

**Added for #1358.** The dialog written by hand (`p-wn-own`) and where a draft stands (`p-wn-pi`), drawn when they were built: a draft's title, text and Done when are the same fields, filled, in place of a list with an Edit link, since the person goes on from them. The run options and a folder's uncommitted work, from the carry-over list. Three sentences changed with what was decided since: a draft costs a little and says so, a folder's task runs on a copy and a person applies its change, and Azure DevOps is not tested yet.

**Changed for #1358's folders.** The form says the next number and not ops-15, since the number is given as the task is made. A draft by pi reads the folder's last commit on the machine that has it, and suggests one of its skills. Run it again is new: a person answers what pi asked, or asks for something else, and the next run goes on from the last change, or starts from the folder as it is with the work there that is not committed. Put them back (`p-wn-back`) is new: Apply may never make a person's uncommitted work disappear.

**Added for #1474.** If pi asks: how long the sandbox of a folder's task waits for an answer, picked per task since no automation says it.

{FIX} The new issue web#530 is sample data, and so is ops-15.
""",
"WorkAssistant": f"""The assistant beside the board: it says what is going on, and turns a sentence into an automation, shown as a preview.

**Built by #1364**, beside every page. The assistant is the fleet chat (#1191, #1292), renamed. A council's changes, `p-wa-mandate`, came first (#1242). A card's button is Review and confirm, since the console's own preview opens from it.

**How a person uses it.**
- **What is going on?** pi answers in two sentences, lists the tasks that need the person, and offers the next action.
- **Under an answer** stands one line: what it read, its cost and its time. It opens to the tool calls and the thought. **words from outside** marks text a run or an issue brought in.
- **Sidebar, Overlay, Page** switch how it stands: WorkAssistantPage draws the other two. **About** names the page it was asked on, and can be taken off.
- **Every Monday, update the dependencies in billing.** pi drafts an automation: when, where, what pi does, its limit, its first run and what it writes. The button fills New automation, where the person saves it. Every other kind of card is on WorkAssistantChanges.
- **What a council may decide** (#1242): "let the council decide roadmap moves on api" widens its mandate, so a card shows what it adds and waits for **Confirm**; "stop it deciding raises on web" narrows it, so it applies at once, with **Undo**. No tool adds security, or money over a cap. "Write down for api that I decide anything customers pay for" drafts the person's decision notes on the same card, with the text in full; they are theirs once confirmed.
- **Try** suggests questions. The foot says most changes wait for Confirm, and that what an agent may do alone it does at once (the owner, 24 Dec: each action keeps its mark).

**Panels.** `p-wa-board`, `p-wa-chat`, `p-wa-preview`, `p-wa-mandate`.

**The server provides.** What the fleet chat reads today (#1292): every section, the page in view, and the console's actions it writes through, each with its preview.

**Why it works this way.** A person who does not know where something lives can say it. The preview teaches where it lives.

**Added for #1242.** The mandate changed from the chat, from the carry-over list.

{FIX} Trigger 13 is sample data.
""",
"WorkSystem": f"""System: how the factory runs, in one page, for when something is wrong or you want the machinery.

**Built (#1360).** The page at `/system`, in these panels and this order. As built, the sentence counts jobs, the word every page of the machinery uses; a fold of In line is titled in the worker's own words for a wait; a limit that is full or past the soft hold stands outside Every other limit; and the soft hold's line is on the job counts alone, since the worker refuses dollars at the cap.

**How a person uses it.**
- **The state in a sentence**, toned: running, with 3 problems; paused, or part of it; what was not read. While a pause window for everything is on, it opens with "Paused now: everything until" its end, in yellow, and says what the window holds. A person's own pause, and no worker online, come before it.
- **Needs a look**: each problem, what it stops, and how to fix it. The same problems Home's line of health counts.
- **Machines**: each with its slots and what is wrong. A fold holds each one's beat, doctor result, own queue and pause.
- **In line**: a fold for each reason, with its jobs, why each waits and what a person can do (Start now, Clear cooldown, Cancel). Under it **Scheduled next**: every pause that is on, a pause of everything first, the pause that starts next within a week, and the next three schedules, with how many are overdue; then what each queue holds.
- **Limits**: the deployment's dollars and job counts, with the soft hold's line; a fold with every other limit (the month, tokens, projects, models, a repository's own), what the soft hold refused today, and the plans.
- **Go deeper**: Runs, Fleet, Spend and Settings.
- **Pause everything**: nothing new starts; running tasks finish. **Resume everything** once it is paused, and both where a queue was not read.

**Panels.** `p-ws-state`, `p-ws-problems`, `p-ws-machines`, `p-ws-line`, `p-ws-limits`, `p-ws-deeper`, `p-ws-pause`.

**The server provides.** What the Overview's machinery panels read: hosts, slots and doctor results, waiting jobs by reason, the pause windows and the schedules' next starts, cap windows, and the kill switch.

**Why it works this way.** Nothing from the Overview is lost. It moves one click away, and a problem still reaches Needs you when it stops a task.

{FIX}
""",
"WorkFirstRun": f"""Home before the first task: three steps to a first finished task, how a task moves, and the assistant to do it with.

**Built by #1365, part of #1352**, on Home until the first task ran. As built: more than one choice may be ticked, and all of them stand in one preview with every file; the form asks the forge and the repository, since a starter needs both; and no starter sorts new issues yet, so *Triage new issues* stands as *Answer questions with a label*. A viewer reads the steps with no button. A deployment that already keeps an automation always on has chosen, so its Home is Home.

**How a person uses it.**
- **Three steps**: connect where the work lives (done: GitHub, with the App made in the browser, #1265; GitLab, Forgejo, Azure DevOps or a plain folder work too), choose what pi may do on its own (one starter or more), give pi its first task. These steps replace the four setup pages (#1267).
- **How a task moves**: the six lanes, one line each.
- **Rather talk it through?** The assistant suggests what pi should do from how the person works.

**Panels.** `p-wfr-steps`, `p-wfr-new`, `p-wfr-lanes`, `p-wfr-ask`.

**The server provides.** Setup's state (#1193): the queue, the workers and doctor's results; the starters this release ships; whether the Assistant is on.

**Why it works this way.** A new person sees the three things to do, in order, and what will happen after.

{FIX}
""",
}

PAGE_CSS = HOME_CSS + TASK_CSS + NEW_CSS + AS_CSS + MAP_CSS

CARDS = [
    ("WorkMap", 1900, 1440, "The redesign on one page: why, the loop, the lanes, where pages go, fewer words", "Work first", map_page),
    ("WorkHome", 2100, 1440, "Home: where the work is, what needs you, what pi suggests, the last 7 days", "Home, work first", home_page),
    ("WorkBoard", 1300, 1440, "Tasks as a board across projects, one task open in the side panel", "Tasks", board_page),
    ("WorkTask", 1500, 1440, "A task that needs you: the question, pi's suggestion, the choices and its story", "Task api#131", task_page),
    ("WorkNewTask", 1100, 1440, "New task: your words, pi's draft, and what happens when you create it", "New task", newtask_page),
    ("WorkAssistant", 1500, 1440, "The assistant beside the board: what is going on, and an automation from a sentence", "Ask pi", assistant_page),
    ("WorkSystem", 1300, 1440, "System: how the factory runs, for when something is wrong", "System", system_page),
    ("WorkFirstRun", 1200, 1440, "Home before the first task: three steps", "Welcome", firstrun_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS:
        out, extra = page(), ""
        if isinstance(out, tuple):
            out, extra = out
        write(name, card_marker(GROUP, h, w, subtitle), title, out, PAGE_CSS + (AS_PANEL_CSS if name == "WorkAssistant" else "") + (pg.PROGRESS_CSS if name == "WorkHome" else "") + extra)
        readme(name, README.get(name))
    print("work first cards written")
