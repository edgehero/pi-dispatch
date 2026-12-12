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
- WorkAutomations: what makes pi start on its own, each as a sentence, and templates to add one.
- WorkSystem: System: is the factory healthy, and what it is doing, for when you want the machinery.
- WorkFirstRun: Home before the first task: three steps.

The sample is the December story the roadmap cards draw: the billing launch on 15 Jan, exports across api, web and
billing. The shell is drawn here (wshell): pulse's bar stays the built console's until #1352 is decided."""
import re
from pulse import *
from gen_config2 import code
from gen_roadmaps import sm

ISSUE = "#1352"
GROUP = "Work first"
HEALTH = ("attention", "1 problem")   # build3's network proxy is down: billing#260 could not start


def readme(name, text_):
    open(f"{ROOT}/{name}/README.md", "w").write(text_.strip() + "\n")


# ---------------------------------------------------------------- the shell: a sidebar, as project tools have
WORK_NAV = [("home", "Home"), ("issue", "Tasks"), ("folder", "Projects"), ("bolt", "Automations")]
SYSTEM_NAV = [("runs", "Runs"), ("fleet", "Fleet"), ("spend", "Spend"), ("config", "Settings")]
# A project's colour is its slot: the first four projects in the projects file's order (bundle.css `.wf-pdot--1` to `--4`),
# any other project faint ink. The console assigns the same slots in the same order.
PROJECT_SLOT = {"api": 1, "web": 2, "billing": 3, "docs": 4}
SIDEBAR_PROJECTS = [("api", 5), ("web", 5), ("billing", 2), ("docs", 1), ("ops", 1)]


def slot_class(base, project):
    slot = PROJECT_SLOT.get(project)
    return f"{base} {base}--{slot}" if slot else base


MARKS = {  # #1325's status slot: one mark, its shape alone says the state; the word is its name and tooltip
    "ask": ("?", "Asks you"), "decide": ("!", "Yours to decide"), "fix": (None, "Needs a fix"), "ready": (None, "Ready"),
}


def mark(kind=None):
    if not kind:
        return '<span class="mk" aria-hidden="true"></span>'
    glyph, word = MARKS[kind]
    inner = glyph if glyph else ic({"fix": "attention", "ready": "done"}[kind], "ic ic--sm")
    return f'<span class="mk mk--{kind}" role="img" aria-label="{word}" title="{word}">{inner}</span>'


def helpbtn(what):
    return f'<button class="wf-help" type="button" aria-label="What {what} means" title="What {what} means">?</button>'


def pi_avatar(size=""):
    return f'<span class="wf-pi{(" wf-pi--" + size) if size else ""}" aria-label="pi">pi</span>'


def person(initials, size=""):
    return f'<span class="wf-av{(" wf-av--" + size) if size else ""}" aria-label="{initials}">{initials}</span>'


def sidebar(active, needs=4, health=HEALTH, first_run=False):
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
                f'<a href="#"><span class="{slot_class("wf-pdot", p)}" aria-hidden="true"></span>{p}<small>{n}</small></a>'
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
    items = [("home", "Home"), ("issue", "Tasks"), ("plus", "New"), ("comment", "Ask pi"), ("fleet", "System")]
    out = []
    for icon, name in items:
        cur = ' aria-current="page"' if name == active else ""
        cls = ' class="wf-tab-new"' if name == "New" else ""
        out.append(f'<a href="#"{cur}{cls}>{ic(icon)}<span>{name}</span></a>')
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


def wshell(active, crumbs, inner, aside="", needs=4, health=HEALTH, first_run=False, tab="Home", ask=True):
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
  <div class="wf-card__h"><h2>{title}</h2>{helpbtn(help_) if help_ else ''}{f'<span class="wf-card__sub">{sub}</span>' if sub else ''}{f'<span class="wf-card__end">{end}</span>' if end else ''}</div>
  {body}
</section>"""


# ---------------------------------------------------------------- the sample: tasks in #1309's lanes
LANES = [
    ("line", "In line", "idle", "hourglass", "Started, waiting its turn"),
    ("work", "Working", "running", "running", "pi is on it"),
    ("you", "Needs you", "parked", "parked", "Only a person can move these"),
    ("review", "In review", "attention", "pr", "A pull request is open"),
    ("merge", "Ready to merge", "ok", "done", "Checks passed and approved"),
    ("done", "Done", "ok", "done", "Merged or closed today"),
]

# lane: list of tasks. Each: ref, project, title, sentence, extra dict
T = {
    "line": [
        dict(ref="api#163", p="api", title="Retry exports on HTTP 429", say="Waits for a free machine", meta=["4m in line"], crit=True),
        dict(ref="web#433", p="web", title="New checkout tests", say="Starts after web#415, which needs you", meta=["1h in line"], icon="chain"),
        dict(ref="local:site", p="ops", title="Tidy the site folder", say="Dated: starts at 03:00 UTC", meta=["scheduled"], icon="clock", act="Start now"),
    ],
    "work": [
        dict(ref="web#520", p="web", title="Date format for exports", say="Changing the date formatter", step=(3, 5), meta=["14m", "$0.38 of $2.00"], run="gh-8d14"),
        dict(ref="billing#261", p="billing", title="Usage metering for exports", say="Running the tests", step=(4, 5), meta=["41m", "$1.12 of $3.00"], run="gh-3c90", crit=True),
        dict(ref="api#165", p="api", title="Clear error for expired keys", say="Fixing 2 failed checks on PR #167", step=(1, 3), steplabel="follow-up", meta=["3m", "$0.06 of $1.00"], run="gh-5e7a"),
    ],
    # Needs you, most urgent first: blocking, then high, then the oldest. Each item is drawn by need() (WorkNeedsYou).
    # quote: the agent wrote the ask, so it shows quoted and plain; otherwise pi-dispatch wrote it. at: UTC, the fixture's day.
    "you": [
        dict(ref="api#131", p="api", title="Export limit: per API key or per account?", mk="ask", kind="Question", quote=True,
             ask="Per API key, or per account? The issue mentions both.", run="gh-2f6a", auto="Triage new api issues", host="mini1", at="15:13", since="26m",
             came="the council split: 2 members chose per API key, the maintainer was unsure",
             suggest="Per API key", sure="likely", reason="the issue&#39;s example counts requests per key, and billing meters per key",
             blocks="api#140 and billing#270, on the launch path: 15 Jan, 7 days of slack", blocks_short="api#140, billing#270",
             spent="$0.12 of its $1.00 limit; it holds no slot while it waits", spent_short="$0.12 of $1.00",
             btns=[("Per API key", ""), ("Per account", ""), ("Something else", "edit")], after="Each opens a preview first. pi goes on in gh-2f6a where it stopped.",
             prio="blocking", crit=True),
        dict(ref="web#415", p="web", title="Finish the browser tests", mk="decide", kind="Approval", quote=True,
             ask="Raise this task&#39;s limit from $5.00 to $8.00 to finish 14 flaky tests?", run="gh-7b21", auto="Fix frontend issues", host="mini2", at="15:27", since="12m",
             came="web&#39;s council is in shadow: it would approve, 3 of 3, and leaves the choice to you",
             suggest="Approve", sure="sure", reason="the 14 tests left fail the same way as the 11 it fixed",
             blocks="web#433, New checkout tests", blocks_short="web#433",
             spent="$4.71 of its $5.00 limit; approving allows $3.00 more", spent_short="$4.71 of $5.00",
             btns=[("Approve $8.00", "spend"), ("Decline", "")], after="Approve is paid, so its preview is yellow. Decline ends gh-7b21 and keeps its branch.",
             prio="high"),
        dict(ref="docs#88", p="docs", title="Move the changelog", mk="ask", kind="Question", quote=True,
             ask="Which site should host the changelog, docs or the main site?", run="gh-6d3b", auto=None, host="mini1", at="15:20", since="19m",
             came="the council did not run: docs has fewer than 5 earlier decisions and no notes",
             suggest=None, reason="the issue names neither site",
             blocks="nothing", blocks_short="nothing", spent="$0.08 of its $1.00 limit", spent_short="$0.08 of $1.00",
             btns=[("Answer", "comment")], after="Opens a box for your words, then a preview.", prio="normal"),
        dict(ref="billing#260", p="billing", title="Round refunds to the cent", mk="fix", kind="Setup problem", quote=False, verb="Refused",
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
             say="Merged together: api first, then web", meta=["1h", "$1.94"]),
    ],
    "merge": [
        dict(ref="web#516", p="web", title="Sort exports by date", say="PR #523 · approved by sam · checks passed", meta=["52m", "$0.71"], merge=True),
    ],
    "done": [
        dict(ref="api#157", p="api", title="Bump the SDK pin", say="Merged 11:20", meta=["$0.22"]),
        dict(ref="web#512", p="web", title="Fix the date picker", say="Merged 09:41", meta=["$0.64"]),
    ],
}
DONE_TODAY = 6


def ptag(p):
    return f'<span class="{slot_class("wf-ptag", p)}">{p}</span>'


# ---------------------------------------------------------------- More from pi: the rest of a request (#1238, #1239)
# The request's own fields, folded under the item: In short (the agent's summary), Details (up to 6 titled sections of plain
# text, each with up to 2 images the attempt kept: #1405), what each choice does, what would change pi's mind, Links (up to 8,
# https, host shown, never fetched) and Checked by pi-dispatch. Images are kept files of the attempt that asked, drawn
# from the console's own address; `img` names the mock drawn in place of the file (shot_svg).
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
                 ("Answering holds", "1 job slot and $1.00, its limit")]),
    "web#415": dict(
        short="11 of the 25 flaky browser tests are fixed for $4.71. The other 14 fail the same way, so pi asks for $3.00 more to finish them in this run.",
        details=[("Which tests are left", "The 14 left all time out waiting for the checkout frame (checkout.spec.ts, payment.spec.ts). The 11 fixed had the same timeout: the fix waits for the frame to load instead of a fixed 2 seconds.",
                  [("test-report.png", "58 KB", "tests", "The last test run: 11 passed, 14 timed out on the checkout frame")])],
        effects=[("Approve $8.00", "pi goes on in gh-7b21 with up to $3.00 more"), ("Decline", "gh-7b21 stops; its 11 fixes stay on its branch")],
        change="the 14 fail for a different reason than the 11",
        links=[("The flaky test list", "github.com")],
        checked=[("Asked", "15:27 UTC by gh-7b21, Fix frontend issues on mini2"), ("Approving holds", "up to $3.00 more in each dollar window that applies")]),
    "docs#88": dict(
        short="The changelog moves out of the repository&#39;s root. pi needs to know which site hosts it before it moves the file and its links.",
        details=[("Where it could go", "docs.acme.dev builds from docs/ and has a release notes page. The main site builds from site/ and links to the changelog from its footer. Either is one move and a redirect.", [])],
        effects=[("Answer", "your words go to pi as the answer")], change=None, links=[],
        checked=[("Asked", "15:20 UTC by gh-6d3b on mini1"), ("Waiting behind it", "nothing")]),
}
for _t in T["you"]:
    _t.update(NEED_MORE.get(_t["ref"], {}))


def shot_svg(kind, label):
    """A mock of a kept image, drawn in place of the file a request names. The console shows the file itself."""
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
    return f'<svg class="ny-img" viewBox="0 0 320 160" role="img" aria-label="{label}"><rect class="bg" x="0" y="0" width="320" height="160"/>{body}</svg>'


def need_more_parts(t, short=True, effects=True, change=True):
    """In short and the accordion: the request's own fields, each saying who wrote it."""
    acc = []
    for i, (title, body, imgs) in enumerate(t.get("details", [])):
        figs = "".join(f"""<figure class="ny__fig"><a class="ny__img" href="#" aria-label="Open {f} full size">{shot_svg(kind, cap)}</a>
  <figcaption>{cap}<span>{f} · {size} · kept by {t["run"]}</span></figcaption></figure>""" for f, size, kind, cap in imgs)
        sub = "the agent" + (f" · {len(imgs)} image{'s' if len(imgs) > 1 else ''}" if imgs else "")
        acc.append(fold(title, f'<p class="ny__body">{body}</p>' + (f'<div class="ny__figs">{figs}</div>' if figs else ""), open_=(i == 0), sub=sub))
    if t.get("effects") and effects:
        acc.append(fold("What each choice does", '<ul class="ny__list">' + "".join(f"<li><b>{c}</b>: {e}</li>" for c, e in t["effects"]) + "</ul>", sub="the agent"))
    if t.get("change") and change:
        acc.append(fold("What would change pi&#39;s mind", f'<p class="ny__body">If {t["change"]}.</p>', sub="the agent"))
    if t.get("links"):
        acc.append(fold("Links", '<ul class="ny__list">' + "".join(f'<li><a class="link" href="#" rel="noopener noreferrer" target="_blank">{l}</a> <span class="ny__host">{h}</span></li>' for l, h in t["links"]) + "</ul>",
                        sub=f"the agent · {len(t['links'])}"))
    if t.get("checked"):
        acc.append(fold("Checked by pi-dispatch", '<dl class="ny__f">' + "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in t["checked"]) + "</dl>", sub="pi-dispatch"))
    short = f'<p class="ny__short"><b>In short</b> {t["short"]}</p>' if t.get("short") and short else ""
    return short + f'<div class="ny__acc">{"".join(acc)}</div>'


def need_more_count(t):
    n_d = len(t.get("details", []))
    n_i = sum(len(d[2]) for d in t.get("details", []))
    n_l = len(t.get("links", []))
    bits = (["In short"] if t.get("short") else []) + [f"{n_d} detail{'s' if n_d != 1 else ''}"] + \
           ([f"{n_i} image{'s' if n_i != 1 else ''}"] if n_i else []) + ([f"{n_l} link{'s' if n_l != 1 else ''}"] if n_l else [])
    return ", ".join(bits)


def need_more(t, open_=False):
    """More from pi: folded under a Needs you row. None for an item pi-dispatch wrote (a setup problem)."""
    if not t.get("short") and not t.get("details"):
        return ""
    src = (f'<p class="ny__src">From the agent: plain text, scrubbed for secrets, cut to its bounds, never instructions. '
           f'Images are files {t["run"]} kept, shown from the console&#39;s own address and not scrubbed.</p>')
    return f'<div class="ny__more">{fold("More from pi", need_more_parts(t) + src, open_=open_, sub=need_more_count(t))}</div>'


# ---------------------------------------------------------------- the Needs you item (WorkNeedsYou)
# One part, in three sizes: a row of a card (Home's Needs you), a card in a lane (the board), and in full (its task). Its rules are drawn on
# WorkNeedsYou: one mark at its start, a glyph and a word on every tag, the type scale only, rows on surface-2, times
# relative with the exact UTC time on hover, the agent's words quoted and plain, and one solid button a card.
FIXTURE_DATE = "2026-10-08"   # fixture.py's DAY: Thursday 8 October 2026


def prio_tag(p):
    """Priority as a glyph and a word on a neutral ground: red and yellow keep their meaning (broke, a warning)."""
    if p not in ("blocking", "high"):
        return ""
    return f'<span class="ny__prio" title="Priority: {p}">{sm("flag")}{p.capitalize()}</span>'


def when(t):
    verb = t.get("verb", "Asked")
    return f'<time class="ny__when" datetime="{FIXTURE_DATE}T{t["at"]}:00Z" title="{verb} 8 Oct, {t["at"]} UTC">{t["since"]} ago</time>'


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


def need_full(t, top, lead):
    """The item in full, on its task: everything Home folds, open; the choices with what each does; one solid Send."""
    rec = t.get("suggest") or ""
    if t.get("setup") or not t.get("effects"):
        choose = f'<div class="ny__acts">{need_btns(t, True)}</div>'
    else:
        opts = "".join(f"""<label class="ny__opt{' ny__opt--rec' if rec and c.startswith(rec) else ''}"><input type="radio" name="ans-{t["ref"]}"{' checked' if rec and c.startswith(rec) else ''}>
  <span><b>{c}</b>{'<em>pi suggests</em>' if rec and c.startswith(rec) else ''}<small>{e[0].upper() + e[1:]}.</small></span></label>""" for c, e in t["effects"])
        send = "Send answer" if t["mk"] == "ask" else "Decide"
        choose = (f'<div class="ny__opts" role="radiogroup" aria-label="Your answer">{opts}</div>'
                  f'<div class="ny__acts">{btn(send, "answer", "comment")}<span class="ny__after">{t["after"].replace("Each opens a preview first.", "Opens a preview first.")}</span></div>')
    sug = (f'<b>{t["suggest"]}</b>, {t["sure"]}: {t["reason"]}.' + (f' It would change its mind if {t["change"]}.' if t.get("change") else "")
           if t.get("suggest") else f'nothing: {t["reason"]}.')
    why = t["came"] + ('. <a class="link" href="#">Their reasons</a>' if "council" in t["came"] and "did not run" not in t["came"] else "")
    facts = [("Why you", why), ("What to do", t["fix"]) if t.get("fix") else ("pi suggests", sug), ("Blocks", t["blocks"]), ("Spent", t["spent"])]
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in facts)
    short = f'<p class="ny__short"><b>In short</b> {t["short"]}</p>' if t.get("short") else ""
    more = need_more_parts(t, short=False, effects=False, change=False) if (t.get("details") or t.get("links") or t.get("checked")) else ""
    return f"""<div class="ny ny--full">{top}
  <b class="ny__t">{t["title"]}</b>
  {lead}
  {short}
  <dl class="ny__f">{dl}</dl>
  {choose}
  {more}
</div>"""


def need(t, size="row", solid=False):
    """One Needs you item. size: "row" for a card's rows (Home), "card" for a lane (the board), "full" for its task."""
    by = t.get("by") or pi_avatar("sm") + f'pi asked in {code(t["run"])}'
    by += f', {t["auto"]}' if t.get("auto") else ""
    by += f' on {t["host"]}' if t.get("host") else ""
    if t.get("quote"):
        lead = f'<blockquote class="ny__q"><p>&#8220;{t["ask"]}&#8221;</p><footer>{by}</footer></blockquote>'
    else:
        lead = f'<p class="ny__lead">{t["ask"]}</p>'
    kind = f'<span class="ny__kind">{t["kind"]}</span>' if size != "card" else ""   # a lane card is narrow: its mark names the kind
    top = (f'<div class="ny__top">{mark(t["mk"])}{ptag(t["p"]) if t.get("p") else ""}<span class="ny__ref">{t["ref"]}</span>'
           f'{kind}{prio_tag(t.get("prio"))}{when(t)}</div>')
    if size == "full":
        return need_full(t, top, lead)
    if size == "card":
        if t.get("fix"):
            sug = ""
        elif t.get("suggest"):
            sug = f'<p class="ny__s">pi suggests <b>{t["suggest"]}</b>, {t["sure"]}</p>'
        else:
            sug = '<p class="ny__s">pi has no suggestion</p>'
        blocks = f'<p class="ny__s">{sm("chain")}Blocks {t["blocks_short"]}</p>' if t["blocks_short"] != "nothing" else ""
        if t.get("short") or t.get("details"):
            blocks += f'<p class="ny__s">{sm("layers")}More on its task: {need_more_count(t)}</p>'
        return f"""<article class="tk ny ny--card">{top}
  <b class="ny__t">{t["title"]}</b>
  {lead}
  {sug}{blocks}
  <div class="ny__acts">{need_btns(t, True, most=2)}</div>
  <p class="tk__meta"><span>{t["spent_short"]}</span><span>{code(t["run"])}</span></p>
</article>"""
    if t.get("fix"):
        first = ("What to do", t["fix"])
    elif t.get("suggest"):
        first = ("pi suggests", f'<b>{t["suggest"]}</b>, {t["sure"]}: {t["reason"]}')
    else:
        first = ("pi suggests", f'nothing: {t["reason"]}')
    facts = [("Why you", t["came"]), first, ("Blocks", t["blocks"]), ("Spent", t["spent"])]
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in facts)
    return f"""<li class="ny">{top}
  <b class="ny__t">{t["title"]}</b>
  {lead}
  <dl class="ny__f">{dl}</dl>
  {need_more(t)}
  <div class="ny__acts">{need_btns(t, solid)}<span class="ny__after">{t["after"]}</span></div>
</li>"""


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
    meta = t.get("meta", [])
    if meta and not compact:
        body += '<div class="tk__meta">' + "".join(f"<span>{x}</span>" for x in meta) + "</div>"
    cls = "tk" + (" tk--open" if open_ else "")
    return f'<article class="{cls}">{top}{body}</article>'


def lane_col(key, name, tone, glyph, hint, tasks, folded=False, open_ref=None):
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
  <div class="ln__cards">{cards}</div>{add}
</section>"""


def board(open_ref=None, id_="p-wb-board"):
    cols = "".join(lane_col(k, n, t, g, h, T[k], folded=(k == "done"), open_ref=open_ref) for k, n, t, g, h in LANES)
    return f'<div class="lanes" id="{id_}" data-panel role="region" aria-label="The board, by lane">{cols}</div>'


def toolbar(new=True):
    projs = '<div class="seg" role="group" aria-label="Project"><button aria-pressed="true">All</button>' + "".join(
        f'<button aria-pressed="false">{p}</button>' for p, _ in SIDEBAR_PROJECTS) + "</div>"
    who = ('<div class="seg" role="group" aria-label="Who works on it"><button aria-pressed="true">Everyone</button>'
           '<button aria-pressed="false">pi</button><button aria-pressed="false">People</button></div>')
    return f"""<div class="wf-tools">
  {views(["Board", "List", "Timeline"], "Board")}
  <div class="wf-tools__f">{projs}{who}</div>
</div>"""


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
                  ("Model", code("anthropic/claude-sonnet-5-5")), ("Session", code("pi/issue-520"))])
    return f"""<aside class="wf-panel" id="p-wb-panel" data-panel aria-label="Task web#520">
  <div class="wf-panel__top"><span class="tk__ref">web#520</span><a class="btn btn--sm btn--ghost" href="#">Open page{sm("chev-r")}</a><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <h2 class="wf-panel__t">Date format for exports</h2>
  <p class="wf-now tone-running">{sm("running")}<span><b>Change the code</b> · step 3 of 5 · 14m</span></p>
  {props([("Status", badge("running", "Working")), ("Project", ptag("web") + " acme/web"), ("Who", pi_avatar("sm") + " pi, flow fix"),
          ("Started by", '<a class="link" href="#">Fix frontend issues</a>'), ("Spent", "$0.38 of its $2.00 limit"), ("On the roadmap", "Now, in web")])}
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
# the columns and the state tiles) live in components/bundle.css since #1356, so the console can paste them; what
# stays here is each page's own, and the Needs you item's until the pull request that builds it.
CSS = """
.wf-applied { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 12px 14px; border-radius: 14px; background: var(--running-tint); color: var(--ink); font-size: 13.5px; line-height: 19px; }
.wf-applied > span { flex: 1 1 220px; }
.wf-applied .ic { color: var(--running-ink); }

/* panel */
.wf-panel { display: grid; gap: 14px; align-content: start; align-self: stretch; min-width: 0; padding: 18px 22px 28px; border-left: 1px solid var(--line); background: var(--surface); }
.wf-panel__top { display: flex; align-items: center; gap: 8px; }
.wf-panel__top .btn { margin-left: auto; }
.wf-x { width: 32px; height: 32px; background: var(--surface-2); }
.wf-panel__t { font-size: 22px; line-height: 28px; font-weight: 800; letter-spacing: -.015em; }
.wf-now { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 12px; background: var(--tone-tint); color: var(--tone-ink); font-size: 13.5px; line-height: 19px; }
.wf-now .ic { flex: none; margin-top: 2px; }
.wf-panel__acts { display: flex; gap: 8px; flex-wrap: wrap; }
.wf-story { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; font-size: 13px; line-height: 18px; }
.wf-story li { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 8px; }
.wf-story li > span:first-child { color: var(--ink-faint); font: 600 12px/18px var(--font-mono); }

@media (max-width: 760px) { .wf-panel { padding: 16px; } }
"""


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
    {btn("Draft the task", "primary", "edit", sm=False)}
  </div>
  <div class="wf-chips" aria-label="Start from">{chips}</div>
</section>"""


def tiles(id_="p-wh-counts"):
    data = [("you", "Needs you", "parked", "4", "the first blocks the launch path"), ("work", "Working", "running", "3", "one fixes its own checks"),
            ("review", "In review", "attention", "3", "1 ready to merge"), ("done", "Done today", "ok", "6", "$2.10 spent on them")]
    out = "".join(f'<a class="wf-tile tone-{t}" href="#"><span class="wf-tile__l">{l}</span><b>{n}</b><small>{s}</small></a>' for k, l, t, n, s in data)
    return f'<div class="wf-tiles" id="{id_}" data-panel>{out}</div>'


def you_row(t, full=True, solid=False):
    """A Needs you item as a row of a card (Home). The card has one solid button: the first row's."""
    return need(t, "row", solid=solid)


def meta_of(t):
    """A running task's time and its limit: the spend is said once the run ends (the owner's decision of 11 Dec)."""
    return [re.sub(r"^\$[0-9.]+ of (\$[0-9.]+)$", r"limit \1", x) for x in t["meta"]] + ["spent: shown when the run ends"]


def work_row(t):
    n, of = t["step"]
    label = t.get("steplabel", "step")
    return f"""<li class="wf-row">
  <div class="wf-row__m"><div class="tk__top">{ptag(t["p"])}<span class="tk__ref">{t["ref"]}</span></div>
    <b class="wf-row__t">{t["title"]}</b>
    <p class="tk__say tone-running">{sm("running")}<span>{t["say"]}</span></p>
    <div class="tk__prog">{pbar(n / of, "running", label=f"{label} {n} of {of}", h=6)}<small>{label} {n} of {of}</small></div></div>
  <div class="wf-row__n">{"".join(f"<span>{x}</span>" for x in meta_of(t))}</div>
</li>"""


ACTIVITY = [
    ("6m ago", "bolt", "<b>inbox-desk</b>, always on, asked a question on its page"),
    ("8m ago", "pr", "pi opened <b>PR #529</b> for web#521, Empty state when an export is empty"),
    ("9m ago", "refused", "Refused: <b>billing#260</b> on build3, whose network proxy is down"),
    ("15m ago", "done", "sam approved <b>PR #523</b>: web#516 is ready to merge"),
    ("19m ago", "parked", "pi asked about <b>docs#88</b>: it could not tell which site"),
    ("26m ago", "parked", "pi asked about <b>api#131</b>; the council split, so it came to you"),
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
    return wcard("What pi did", f'<ol class="wf-act">{rows}</ol>{foot}<a class="link" href="#">All activity</a>', sub="today, newest first", id_=id_,
                 end=f'<span class="live live--sm" role="status"><span class="dot"></span>Live</span>')


def coming_up(id_="p-wh-next"):
    rows = [("api#163", "api", "Retry exports on HTTP 429", "in line: waits for a free machine"),
            ("api#147", "api", "Cursor pagination for /exports", "next on api&#39;s roadmap"),
            ("web#441", "web", "Empty states for exports", "next on web&#39;s roadmap")]
    li = "".join(f'<li>{ptag(p)}<span><b>{t}</b><small>{r} · {w}</small></span></li>' for r, p, t, w in rows)
    now = [("api", "api#131 waits for you, api#165 being worked", "and 1 more"), ("web", "web#415 waits for you, web#520 being worked", ""),
           ("billing", "billing#261 being worked", "")]
    nl = "".join(f'<li>{ptag(p)}<span><b>Now</b><small>{r}{" " + more if more else ""} · <a class="link" href="#">Its roadmap</a></small></span></li>' for p, r, more in now)
    return wcard("Coming up", f"""<ul class="wf-next">{li}</ul>
  <h3 class="wf-h3">Now on each roadmap</h3><ul class="wf-next">{nl}</ul>
  <p class="wf-goal">{sm("flag")}<span><b>Billing launch, 15 Jan.</b> 7 days of slack; api#131 is on its path.</span></p>""",
                 sub="from your roadmaps", id_=id_, end=f'<a class="link" href="#">Timeline</a>')


def system_card(id_="p-wh-system"):
    return wcard("System", f"""<p class="wf-sys tone-attention"><span class="dot"></span><span><b>1 problem.</b> build3&#39;s network proxy is down, so billing#260 could not start.</span></p>
  {meterrow("Spend today", "of $25.00", 0.6, "$15.04", "$25.00")}
  <p class="wf-sys__l">3 machines · 5 of 9 slots busy · 3 tasks in line, the longest 1h</p>""", id_=id_, end=btn("Open System", "ghost", "chev-r"))


# ---------------------------------------------------------------- WorkHome
# Rows Home's Needs you draws beside the tasks' four (#1356's carry-over), in the console's words (panels/overview.mjs):
# a failed job with Retry, an always-on automation in a crash loop, a wait only a person can clear and an always-on
# automation's question. With the four tasks that is 8; Home shows the 5 most urgent (Blocking, then High, then the oldest).
HOME_MORE = [
    dict(ref="gh-7c21", p="web", title="Cache the export list", mk="fix", kind="Failed job", quote=False, verb="Failed",
         ask="Failed: gh-7c21 stopped on its second attempt.", run="gh-7c21", host="mini2", at="14:49", since="50m",
         came="a failed job stays in its queue until a person retries or removes it",
         fix="<b>Retry</b> it, or <b>Remove</b> it from its queue", blocks="nothing", blocks_short="nothing",
         spent="$0.62 over 2 attempts", spent_short="$0.62",
         btns=[("Retry", "rerun"), ("Open the run", "chev-r")],
         after="It holds 1 job slot and $2.00 (the per-job cap) in each dollar window that applies, until it settles.", prio="normal", setup=True),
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
    dict(ref="inbox-desk", p="", title="inbox-desk resident asks", mk="ask", kind="Always on asks", quote=False, verb="Asked",
         ask="Awaiting input.", run="res-inbox", host="mini1", at="15:33", since="6m",
         came="an always-on automation asked a person on its page",
         reason="an always-on automation&#39;s question carries no suggestion", blocks="nothing", blocks_short="nothing",
         spent="$0.08 of its $2.00 day", spent_short="$0.08 of $2.00",
         btns=[("Answer", "comment"), ("Open its page", "chev-r")], after="Answer opens it on Parked, where its question is answered.", prio="normal"),
]

# Always on (#1356's carry-over), as the console draws it (panels/residents.mjs RESIDENT_STATE_WORDS, its chip): each
# automation that runs all the time with its state (its tone and glyph), its questions, one line and its machine; waiting
# first, then problems, then by name; 6 at most, then how many more in Residents. The line is its state's sentence, or a
# running one's page words, which are an operator's; a viewer reads the state's sentence.
ALWAYS = [("inbox-desk", "running", "running", "Running", "1 question", "sorting new support issues", "mini1"),
          ("ops-desk", "failed", "failed", "Crash loop", "", "Stopped at 15:18 after 5 failures in 10 minutes", "mini1"),
          ("docs-bot", "running", "running", "Running", "", "writing the changelog", "build3"),
          ("lint-desk", "running", "running", "Running", "", "watching web&#39;s pull requests", "mini2"),
          ("release-desk", "attention", "pause", "Paused", "", "Paused by ops at 14:02", "mini1"),
          ("roadmap-desk", "running", "running", "Running", "", "reading api&#39;s roadmap", "mini2"),
          ("triage-desk", "running", "running", "Running", "", "labelling issues", "mini2")]


def always_on(words=True):
    def one(n, t, g, state, asks, line, h):
        bits = [state] + ([asks] if asks else []) + ([line] if line and words else []) + [h]
        return f'<a class="chip tone-{t}" href="#" title="{n}: {" · ".join(bits)}">{sm(g)}<b>{n}</b><span>{" · ".join(bits)}</span></a>'
    return f'<h3 class="wf-h3">Always on</h3><div class="wf-chips">{"".join(one(*x) for x in ALWAYS[:6])}<a class="link" href="#">+{len(ALWAYS) - 6} in Residents</a></div>'


def waiting_panel(title, issues, sentence, id_=""):
    """A Home panel whose source is not built yet (#1356): its title, and one tile naming the issue that fills it."""
    return wcard(title, state_tile(None, f"Waits for {issues}", sentence), id_=id_)


def flow_strip(id_="p-wh-flow"):
    """The six lanes as one connected strip, left to right: where every task is now, and one line of health under it."""
    data = [("line", "3", "the longest waits 1h"), ("work", "3", "one fixes its own checks"), ("you", "4", "4 tasks; the first blocks the launch"),
            ("review", "3", "checks or a review pending"), ("merge", "1", "merging is yours"), ("done", str(DONE_TODAY), "today, $2.10 spent on them")]
    lane = {k: (n, t, g) for k, n, t, g, _ in LANES}
    cells = []
    for k, num, line in data:
        n, t, g = lane[k]
        cur = " fl__s--you" if k == "you" else ""
        refs = "".join(f'<i>{x["ref"]}</i>' for x in T[k][:3])
        cells.append(f'<a class="fl__s tone-{t}{cur}" href="#"><span class="fl__l">{sm(g)}{n}</span><b>{num}</b><small>{line}</small><span class="fl__refs">{refs}</span><span class="fl__t" aria-hidden="true"></span></a>')
    return f"""<section class="wf-card fl" id="{id_}" data-panel aria-label="Where the work is">
  <div class="wf-card__h"><h2>Where the work is</h2><span class="wf-card__sub">14 tasks in 5 projects, left to right</span><span class="wf-card__end"><a class="link" href="#">Open the board</a></span></div>
  <div class="fl__row">{"".join(cells)}</div>
  <p class="fl__h tone-attention"><span class="dot"></span><span><b>3 problems:</b> build3&#39;s network proxy is down, so billing#260 could not start; ops-desk is in a crash loop; claude-team needs signing in again.</span><span class="fl__hm">3 machines · 5 of 9 slots busy · $15.04 of $25.00 today</span><a class="link" href="#">System</a></p>
</section>"""


# The last 7 days: day, spent, pull requests merged. Home's chart and the Spend page draw the same days.
DAYS = [("Fri", 9.1, 3), ("Sat", 2.2, 0), ("Sun", 1.4, 1), ("Mon", 12.8, 5), ("Tue", 14.2, 6), ("Wed", 11.9, 4), ("Thu", 15.04, 5)]

SUGGEST = [
    ("comment", "Answer what runs keep asking", "&#34;Which command runs the export tests?&#34; came up 6 times in api this week. pi drafted the instruction.",
     "Zero touch", "Try it on the 6 runs"),
    ("flag", "Let web&#39;s roadmap start its next items", "In shadow it would have started the 2 items you started by hand this week, in the same order.",
     "web roadmap, in shadow", "Turn it on"),
    ("spend", "Docs fixes on the cheap model", "claude-haiku-5-5 merges 88% of its runs at $0.21 a change. Docs fixes run on claude-sonnet-5-5 at $1.10.",
     "Models", "Compare"),
]


def suggests(id_="p-wh-suggest"):
    li = "".join(f"""<li class="sg">{sm(i)}<div class="sg__m"><b>{t}</b><p>{w}</p><small>from {src}</small>
    <div class="tk__acts">{btn(a, "", "")}{btn("Not now", "ghost")}</div></div></li>""" for i, t, w, src, a in SUGGEST)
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
        out.append(f'<g><title>{d}: {m} merged, ${v:.2f} spent</title><rect class="b" x="{x - 11:.0f}" y="{118 - h}" width="22" height="{h}" rx="4"/>{lab}'
                   f'<text class="t" x="{x:.0f}" y="136">{d}</text><text class="s" x="{x:.0f}" y="152">${v:.0f}</text></g>')
    label = "Pull requests merged by day, and what each day cost: " + ", ".join(f"{d} {m} merged, ${v:.2f}" for d, v, m in days)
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
  <p class="wf-sys__l">Bars: pull requests merged. Under each day: what pi spent that day, for the whole deployment. By project, window and machine on the <a class="link" href="#">Timeline</a>.</p>"""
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


def home_page():
    # Blocking, then High, then the oldest: the 5 most urgent of the 8 (WorkNeedsYou's order).
    items = sorted(T["you"] + HOME_MORE, key=lambda t: ({"blocking": 0, "high": 1}.get(t.get("prio"), 2), -minutes(t["since"])))
    you = "".join(you_row(t, solid=(i == 0)) for i, t in enumerate(items[:5]))
    work = "".join(work_row(t) for t in T["work"])
    left = (composer() +
            wcard("Needs you", f'<ul class="nys">{you}</ul>', sub="5 of 8, the most urgent first", id_="p-wh-you", end=f'<a class="link" href="#">All on Tasks</a>', help_="Needs you") +
            wcard("pi is working on", f'<ul class="wf-rows">{work}</ul>', sub="3", id_="p-wh-work", end=f'<a class="link" href="#">On the board</a>'))
    right = suggests() + pinned() + activity(n=5, home=True) + week_chart() + coming_up()
    # What a viewer sees, panel by panel (design README, the viewer rule; REQ-CONSOLE-SECURITY (l)).
    viewer = wcard("As a viewer", props([
        ("The greeting", "8 things need you, 3 tasks are moving. No goal named."),
        ("Where the work is", "each lane&#39;s count and references, and the health line&#39;s counts"),
        ("Needs you", "each item as WorkNeedsYou draws a viewer&#39;s row: its kind, project, reference, priority and how long it has waited"),
        ("pi is working on", "each task&#39;s reference, step, time and limit; no title and no sentence"),
        ("Pinned", "each pin with its frame or image and Open; no Unpin"),
        ("What pi did", "what happened to which reference, and Always on with each state, count and the state&#39;s sentence; no titles, no page words and no agent writes"),
        ("Last 7 days", "as an operator sees it"),
        ("Coming up", "references and their states; no goal")]) +
        '<p class="wf-sys__l">The composer, pi suggests and every write are an operator&#39;s.</p>', id_="p-wh-viewer")
    clear = wcard("Needs you", state_tile("ready", "All clear", "No questions, failures or refusals in the last 24 hours."), sub="0, nothing needs you", id_="p-wh-clear")
    waiting = waiting_panel("pi suggests", "#1314, #1268 and #1313", "Suggestions come from what runs keep asking, what you start by hand and what models cost. They show here once those land.", id_="p-wh-waiting")
    states = wcard("Home in every state", f"""<div class="stts">{"".join([
        state_tile("ready", "All clear", "The headline: All clear. 4 jobs running, nothing needs you; 8 wait on a time or a check, the longest 8h 24m. Needs you says so, as drawn beside; every panel keeps its place."),
        state_tile(None, "As a viewer", "References, counts and states, panel by panel, as drawn beside."),
        state_tile(None, "On a read-only console", "No Retry, Resume, Answer, choices, Start the proxy, Unpin, Draft the task, pi suggests&#39; buttons or Not now; every Open stays."),
        state_tile("fix", "Not read", "Valkey did not answer: the greeting, the strip, the badge and Needs you say what they could not read, never 0; Always on says Not known; agent writes could not be verified from this console host&#39;s audit log, which is not a zero."),
        state_tile(None, "First run", "Until a job has run, Home leads with setting up (WorkFirstRun), its panels under it."),
        state_tile(None, "No always-on automation", "Always on is not drawn at all."),
        state_tile(None, "Today", "Last 7 days&#39; Today: the deployment&#39;s settled spend by UTC hour, $15.04 of $25.00, 60% of the cap.", today_svg()),
        state_tile(None, "Waits only a person can clear", "Used up, sign in again and a wait check unread join Needs you by age, each with the jobs that wait and Open (WorkNeedsYou)."),
        state_tile(None, "What should pi do next?", "Waits for #1358: the composer drafts a task once New task lands. Hidden to a viewer and on a read-only console."),
        state_tile(None, "pi suggests", "Waits for #1314, #1268 and #1313, as drawn beside."),
        state_tile(None, "Last 7 days, merged", "Waits for #1308: the bars count merged pull requests, and on pi&#39;s first push, once outcomes land; the spend by day shows now."),
        state_tile(None, "The council in Why you", "Waits for #1240: until then Why you says why the request came to a person, without the council&#39;s count."),
        state_tile(None, "Images in More from pi", "Wait for #1405: until then a detail shows its words alone."),
        state_tile(None, "Kept pages", "Waits for #1271: until then Pinned has no Kept pages link."),
        state_tile(None, "Coming up&#39;s goal date", "Waits for #1310: a goal and its slack show once goals land.")])}</div>""", id_="p-wh-states")
    inner = (head("Good afternoon, ops", "pi is working on 3 tasks. 8 things need you; the first blocks the billing launch.") + flow_strip() +
             f'<div class="wf-cols"><div class="wf-stack">{left}</div><div class="wf-stack">{right}</div></div>' +
             f'<div class="wf-cols"><div class="wf-stack">{viewer}</div><div class="wf-stack">{clear}{waiting}</div></div>' + states)
    return wshell("Home", ["Home"], inner, needs=8, health=("attention", "3 problems"))


def minutes(since):
    """"26m", "1h 5m" or "2h" in minutes, for the oldest-first order."""
    h = re.search(r"(\d+)h", since); m = re.search(r"(\d+)m", since)
    return (int(h.group(1)) * 60 if h else 0) + (int(m.group(1)) if m else 0)


HOME_CSS = """
.live--sm { height: 26px; padding: 0 10px; font-size: 12px; background: var(--ok-tint); }
"""


# ---------------------------------------------------------------- WorkBoard
def board_page():
    inner = (head("Tasks", "Everything pi works on, across 5 projects, by where it stands",
                  end=btn("Filter", "", "eye") + btn("New task", "primary", "plus", sm=False)) + views(["Board", "Needs you"], "Board", "Tasks views") + toolbar() + board(open_ref="web#520"))
    return wshell("Tasks", ["Tasks", "Board"], inner, aside=task_panel(), tab="Tasks")


# ---------------------------------------------------------------- WorkTask (a task that needs you)
def task_page():
    t = T["you"][0]
    ask = wcard("Needs you", need(t, "full"), id_="p-wt-ask", sub="the Needs you item in full (WorkNeedsYou)")
    story = [("30 Nov", "issue", "lee opened the issue"), ("6 Dec 15:01", "tag", "the triage automation added <b>pi:triage</b>"),
             ("15:02", "running", "pi started (attempt gh-2f6a)"), ("15:09", "edit", "pi read the code and wrote its plan"),
             ("15:13", "parked", "pi asked; the council looked first"), ("15:14", "fleet", "the council split; it came to you")]
    st = "".join(f'<li><span>{w}</span>{sm(g)}<span>{s}</span></li>' for w, g, s in story)
    story_card = wcard("Story", f'<ol class="wf-act wf-act--wide">{st}</ol>', id_="p-wt-story", sub="what happened, in order")
    hood = props([("Run", code("gh-2f6a") + " · attempt 1"), ("Machine", "mini1, local"), ("Model", code("anthropic/claude-sonnet-5-5")),
                  ("Council run", code("gh-c41e"))])
    side = f"""<aside class="wf-card wf-side2" id="p-wt-props" data-panel aria-label="About this task">
  {props([("Status", badge("awaiting", "Needs you") + " 26m"), ("Project", ptag("api") + " acme/api"), ("Who", pi_avatar("sm") + " pi, flow triage"),
          ("Started by", '<a class="link" href="#">Triage new api issues</a>'), ("Spent", "$0.12 of its $1.00 limit"), ("On the roadmap", "Now, on the launch path")])}
  <h3 class="wf-h3">This work</h3>
  {props([("Pull request", "none yet: pi asked before it pushed"), ("Spent on it", "$0.12 across 1 run")])}
  <ul class="wf-att"><li>{code("gh-2f6a")}<span>the first run: asked you</span><span class="muted">$0.12 · 26m ago</span></li></ul>
  <p class="wf-sys__l">Looked at 6m ago.</p>
  {fold("Under the hood", hood, sub="run, machine, model")}
</aside>"""
    inner = (head(t["title"], f'{ptag("api")} <span class="tk__ref">api#131</span> · opened by lee · pi has been on it 26m',
                  end=btn("Open on GitHub", "ghost", "globe") + btn("Message pi", "", "steer")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{ask}{story_card}</div>{side}</div>' + task_states())
    return wshell("Tasks", ["Tasks", "api#131"], inner, tab="Tasks")


def state_tile(m, title, text, act=""):
    return f"""<article class="stt">{mark(m)}<div><b>{title}</b><p>{text}</p>{f'<div class="tk__acts">{act}</div>' if act else ''}</div></article>"""


def task_states(id_="p-wt-states"):
    """#1309 parts 3 and 4 on a task's page: follow-ups and a closed item, each leading with one sentence and one action."""
    tiles = "".join([
        state_tile("fix", "Follow-ups stopped", "api#165&#39;s pull request #167 failed the same 2 checks after 3 tries. pi stops and hands it to you.",
                   btn("Try once more", "", "rerun") + btn("Stop following", "ghost")),
        state_tile(None, "Following up", "Checks failed at 4f2a1c0: pi fixes them in the same session, try 1 of 3, within the task&#39;s limit.", ""),
        state_tile(None, "In shadow", "Would ask the job to fix 2 failed checks. Nothing is sent until follow-ups are on for its automation.", '<a class="link" href="#">Turn on</a>'),
        state_tile("ask", "A conflict while it waits", "Its pull request no longer merges into main. Answer the question first; then pi resolves it.", ""),
        state_tile(None, "Its issue closed while pi works", "The attempt keeps running unless you cancel it.", btn("Cancel the attempt", "", "cancel")),
        state_tile(None, "Its issue closed before it started", "The waiting attempt was dropped at pickup. Nothing was spent.", ""),
    ])
    return wcard("This page in its other states", f'<div class="stts">{tiles}</div><p class="wf-sys__l">Follow-ups go back to the job that made the change, on its own pull request, at most 3 times, never for the same failures twice (#1309).</p>', id_=id_)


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
.wf-act--wide li { grid-template-columns: 84px 18px minmax(0, 1fr); }
.wf-att { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.wf-att li { display: flex; gap: 10px; align-items: center; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); font-size: 13px; }
.wf-att li > :last-child { margin-left: auto; }
"""


# ---------------------------------------------------------------- WorkNewTask
def newtask_page():
    draft = props([("Title", "<b>Export button: show it is busy, and ignore a second click</b>"), ("Project", ptag("web") + " acme/web"),
                   ("Kept as", "an issue on GitHub, in acme/web"),
                   ("Picked up by", '<a class="link" href="#">Fix frontend issues</a>: label <code class="wf-mono">pi:frontend</code>, flow frontend-fix'),
                   ("Limit", "$2.00 a run; today has $9.96 left")])
    done_when = '<ul class="wf-dw"><li>The button shows a spinner while an export runs.</li><li>A second click does nothing until the export ends.</li><li>A test covers both.</li></ul>'
    steps = [("issue", "pi-dispatch opens <b>web#530</b> on acme/web, with the label pi:frontend."),
             ("bolt", "<b>Fix frontend issues</b> picks it up. A machine is free, so it starts in about a minute."),
             ("running", "You see it under <b>Working</b>, with what pi does in words. If it gets stuck, it asks you."),
             ("pr", "Its pull request lands in <b>In review</b>. Merging stays yours.")]
    nxt = "".join(f'<li><span class="wf-n">{i + 1}</span>{sm(g)}<span>{s}</span></li>' for i, (g, s) in enumerate(steps))
    dialog = f"""<div class="wf-dlg" role="dialog" aria-modal="true" aria-labelledby="wf-dlg-t" id="p-wn-dialog" data-panel>
  <div class="wf-dlg__h"><h2 id="wf-dlg-t">New task</h2><div class="seg" role="group" aria-label="What to add"><button aria-pressed="true">One task</button><button aria-pressed="false">A goal, as several tasks</button></div><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <div class="wf-dlg__cols">
    <section class="wf-dlg__in" aria-label="Your words">
      <h3 class="wf-h3">1 · In your words</h3>
      <textarea class="wf-compose__t wf-box" rows="5" aria-label="The task">The export button can be clicked twice while an export runs. Show that it is busy and ignore the second click.</textarea>
      <span class="wf-pick">{ic("folder", "ic ic--sm")}Project <b>web</b>{ic("chev", "ic ic--sm")}</span>
      <div class="wf-kept" id="p-wn-kept" data-panel aria-label="Where the task is kept">
        <h4 class="wf-h4">Where the task is kept follows its project</h4>
        <ul>
          <li class="wf-kept--on">{sm("git")}<span><b>web</b> an issue on GitHub</span></li>
          <li>{sm("git")}<span><b>billing-ui</b> an issue on GitLab</span></li>
          <li>{sm("folder")}<span><b>ops</b> kept here as ops-15, run in its folder on mini1</span></li>
        </ul>
        <p class="wf-hint">Forgejo and Azure DevOps work as GitHub does. Without a forge, the change waits in In review and applying it to the folder is yours.</p>
      </div>
      <p class="wf-hint">pi reads only what you write here and acme/web&#39;s code. It drafts; you decide.</p>
    </section>
    <section class="wf-dlg__draft" id="p-wn-draft" data-panel aria-label="pi's draft">
      <h3 class="wf-h3">2 · pi&#39;s draft {pi_avatar("sm")}</h3>
      {draft}
      <div><h4 class="wf-h4">Done when</h4>{done_when}</div>
      <a class="link" href="#">Edit the draft</a>
    </section>
  </div>
  <section class="wf-next2" id="p-wn-next" data-panel aria-label="What happens when you create it">
    <h3 class="wf-h3">3 · What happens when you create it</h3>
    <ol class="wf-flow">{nxt}</ol>
  </section>
  <div class="wf-dlg__f">
    <label class="wf-check"><input type="checkbox" checked> Let pi start right away</label>
    <span class="muted">Nothing is spent until its run reserves its limit.</span>
    {btn("Cancel", "ghost")}{btn("Only open the issue", "")}{btn("Create task", "primary", "plus", sm=False)}
  </div>
</div>"""
    under = (head("Tasks", "Everything pi works on, across 5 projects, by where it stands", end=btn("New task", "primary", "plus", sm=False)) +
             toolbar() + board(id_="p-wn-board"))
    inner = f'<div class="wf-under" aria-hidden="true">{under}</div><div class="wf-scrim">{dialog}</div>'
    return wshell("Tasks", ["Tasks", "New task"], inner, tab="New")


NEW_CSS = """
.wf-under { grid-area: 2 / 1; display: grid; gap: 18px; opacity: .35; filter: saturate(.4); pointer-events: none; max-height: 620px; overflow: hidden; }
.wf-main:has(.wf-scrim) { grid-template-rows: auto auto; }
.wf-scrim { grid-area: 2 / 1; z-index: 1; display: grid; justify-items: center; align-items: start; padding-top: 24px; }
.wf-dlg { display: grid; gap: 18px; width: min(920px, 100%); box-sizing: border-box; padding: 24px; border-radius: 22px; background: var(--surface); box-shadow: 0 24px 60px rgba(0,0,0,.18), 0 0 0 1px var(--line); }
.wf-dlg__h { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.wf-dlg__h .wf-x { margin-left: auto; }
.wf-dlg__h h2 { font-size: 22px; font-weight: 800; }
.wf-dlg__cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 18px; }
.wf-dlg__in, .wf-dlg__draft { display: grid; gap: 12px; align-content: start; min-width: 0; }
.wf-dlg__draft { padding: 16px; border-radius: 16px; background: var(--surface-2); }
.wf-dlg__draft .wf-props { grid-template-columns: minmax(0, 1fr); }
.wf-box { padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.wf-hint { color: var(--ink-faint); font-size: 12.5px; line-height: 17px; }
.wf-h3 .wf-pi { vertical-align: middle; margin-left: 4px; }
.wf-h4 { margin-bottom: 6px; font-size: 13px; font-weight: 750; }
.wf-dw { display: grid; gap: 4px; margin: 0; padding-left: 18px; font-size: 13.5px; line-height: 19px; }
.wf-next2 { display: grid; gap: 10px; }
.wf-flow { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.wf-flow li { display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: 6px; align-items: start; padding: 12px; border-radius: 14px; background: var(--surface-2); font-size: 13px; line-height: 18px; }
.wf-flow .ic { margin-top: 1px; color: var(--ink-muted); }
.wf-n { display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--ink); color: var(--surface); font-size: 11px; font-weight: 800; }
.wf-dlg__f { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding-top: 14px; border-top: 1px solid var(--line); font-size: 13px; }
.wf-dlg__f > .btn:first-of-type { margin-left: auto; }
.wf-check { display: inline-flex; gap: 8px; align-items: center; font-weight: 650; }
.wf-check input { accent-color: var(--ink); }
@media (max-width: 1180px) { .wf-flow { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .wf-dlg { padding: 16px; }
  .wf-dlg__cols, .wf-flow { grid-template-columns: minmax(0, 1fr); }
  .wf-dlg__f > .btn:first-of-type { margin-left: 0; }
}
"""


# ---------------------------------------------------------------- WorkAssistant
def assistant_panel():
    def me(t, txt):
        return f'<li class="as-me"><span class="as-time">ops · {t}</span><p>{txt}</p></li>'

    def pi(t, body, foot=""):
        return f'<li class="as-pi"><span class="as-time">{pi_avatar("sm")} pi · {t}</span><div class="as-b">{body}</div>{f"<small>{foot}</small>" if foot else ""}</li>'
    mini = "".join(f'<li>{ptag(p)}<span><b>{t}</b><small>{s}</small></span></li>' for p, t, s in [
        ("api", "Export limit: per key or per account?", "asks you; blocks the launch path"),
        ("web", "Finish the browser tests", "asks to raise its limit to $8.00"),
        ("billing", "Round refunds to the cent", "could not start: build3&#39;s proxy is down")])
    auto = f"""<div class="as-card" id="p-wa-preview" data-panel>
  <div class="as-card__h">{sm("bolt")}<b>New automation</b><span class="badge tone-idle">preview</span></div>
  {props([("When", "Every Monday, 06:00 UTC"), ("First run", "Mon 14 Dec"), ("Where", ptag("billing") + " acme/billing, billing-ui"),
          ("Limit", "$3.00 a run, about $12 a month"), ("pi does", "Updates the dependencies, runs the tests, opens one pull request"),
          ("Writes", "trigger 13 in triggers.json, and an audit row")])}
  <div class="as-card__a">{btn("Confirm", "confirm", "done")}{btn("Change", "")}<span class="muted">Nothing starts until you confirm.</span></div>
</div>"""
    msgs = (me("15:38", "what&#39;s going on?") +
            pi("15:38", f"""<p><b>3 tasks are moving and 4 need you.</b> The most urgent:</p><ul class="as-mini">{mini}</ul>
  <p>Everything else is normal: 5 of 9 slots busy, $15.04 of today&#39;s $25.00.</p>
  <div class="as-acts">{btn("Answer api#131", "answer", "parked")}{btn("Open build3", "", "fleet")}</div>""", "read Home, Tasks and System · $0.004") +
            me("15:40", "every monday update the dependencies in billing and open one pull request") +
            pi("15:40", f"<p>Here it is as an automation. It is a new trigger for billing, like the ones under Automations.</p>{auto}", "read Automations and Spend · $0.006"))
    sugg = "".join(f'<a class="wf-chip" href="#">{x}</a>' for x in ["Why is web#415 waiting?", "What did pi finish this week?", "Pause everything"])
    return f"""<aside class="as" id="p-wa-chat" data-panel aria-label="Assistant">
  <div class="as-h">{pi_avatar()}<div><b>Assistant</b><small>{sm("running")}Ready · sees the board you have open</small></div><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <ol class="as-msgs">{msgs}</ol>
  <div class="wf-chips as-sugg" aria-label="Try">{sugg}</div>
  <div class="as-in"><textarea rows="2" aria-label="Ask pi" placeholder="Ask pi, or describe a task"></textarea>{btn("Send", "primary", sm=False)}</div>
  <p class="as-foot">The assistant does what you can do in the console. Every change is a preview first.</p>
</aside>"""


def assistant_page():
    inner = (head("Tasks", "Everything pi works on, across 5 projects, by where it stands", end=btn("New task", "primary", "plus", sm=False)) +
             toolbar() + board(id_="p-wa-board"))
    return wshell("Tasks", ["Tasks", "Board"], inner, aside=assistant_panel(), tab="Ask pi")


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
.as-mini li > span { display: grid; font-size: 13px; line-height: 18px; }
.as-mini small { color: var(--ink-muted); font-size: 12px; }
.as-acts, .as-card__a { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.as-card { display: grid; gap: 12px; padding: 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.as-card__h { display: flex; gap: 8px; align-items: center; }
.as-card__h .badge { margin-left: auto; }
.as-card .wf-props { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
.as-card__a .muted { font-size: 12px; }
.as-in { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; padding: 10px; border-radius: 16px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.as-in textarea { border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 14px; resize: none; outline: none; }
.as-foot { color: var(--ink-faint); font-size: 12px; line-height: 16px; }
"""


# ---------------------------------------------------------------- WorkAutomations
AUTOS_W = [
    ("forge", "bolt", "Fix frontend issues", "web", "When an issue in <b>web</b> gets the label <code class='wf-mono'>pi:frontend</code>, pi fixes it and opens a pull request.", "6 tasks this week · $4.10", "on"),
    ("forge", "bolt", "Triage new api issues", "api", "When an issue in <b>api</b> gets the label <code class='wf-mono'>pi:triage</code>, pi sorts it, and asks when it is unsure.", "11 this week · $1.20", "on"),
    ("forge", "bolt", "Fix api issues", "api", "When an issue in <b>api</b> gets the label <code class='wf-mono'>pi:fix</code>, pi fixes it and opens a pull request.", "9 tasks this week · $6.30", "on"),
    ("forge", "bolt", "Fix billing issues", "billing", "When an issue in <b>billing</b> gets the label <code class='wf-mono'>pi:fix</code>, pi fixes it and opens a pull request.", "4 tasks this week · $5.80", "on"),
    ("forge", "comment", "Answer @pi in comments", "web", "When someone writes <b>@pi</b> in a comment, pi does what it asks, in the same session.", "4 this week · $0.90", "on"),
    ("forge", "pr", "Review merge requests", "billing", "When a merge request opens or changes in <b>billing-ui</b>, pi reviews it.", "3 this week · $0.60", "on"),
    ("time", "clock", "Tidy the site folder", "ops", "<b>Every night at 03:00 UTC</b>, pi tidies the site folder on mini1.", "7 this week · $0.35", "on"),
    ("time", "clock", "Weekly report", "ops", "<b>Every Monday at 06:00 UTC</b>, pi writes the week&#39;s report in the pm folder.", "1 this week · $0.40", "on"),
    ("always", "beat", "triage", "api", "<b>Always on:</b> sorts new api issues into the labels they need next. <a class='link' href='#'>Message it</a>", "running 47m · $0.41 today", "on"),
    ("plan", "flag", "web roadmap", "web", "When a <b>Now</b> slot on web&#39;s roadmap frees, pi would start the next item. It starts nothing yet.", "would have started 2", "shadow"),
    ("plan", "fleet", "api council", "api", "Before a question reaches you, <b>3 models</b> vote. Today they would have settled 1 of 2.", "9 of 10 toward its bar", "shadow"),
]
KINDS = [("forge", "When something happens on the forge"), ("time", "On a schedule"), ("always", "Always on"), ("plan", "Learning: in shadow they record; a workflow runs each step as a job")]


def auto_row(k, icon, name, p, sentence, stat, state):
    sw = (f'<span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="{name} on"></span>' if state == "on" else
          f'<span class="badge tone-idle">{ic("eye")}shadow</span>')
    return f"""<li class="wf-auto">
  <span class="wf-auto__i">{sm(icon)}</span>
  <div class="wf-auto__m"><div class="tk__top"><b>{name}</b>{ptag(p)}</div><p>{sentence}</p></div>
  <span class="wf-auto__s">{stat}</span>
  {sw}
</li>"""


def automations_page():
    groups = ""
    for k, title in KINDS:
        rows = "".join(auto_row(*a) for a in AUTOS_W if a[0] == k)
        groups += f'<div class="wf-autog"><h3 class="wf-h3">{title}</h3><ul class="wf-autos">{rows}</ul></div>'
    lst = wcard("Your automations", groups, sub=f"{len(AUTOS_W)} · each says when pi starts, and what it does", id_="p-wau-list",
                end='<div class="seg" role="group" aria-label="Project"><button aria-pressed="true">All</button><button aria-pressed="false">api</button><button aria-pressed="false">web</button><button aria-pressed="false">billing</button><button aria-pressed="false">ops</button></div>')
    tpl = [("bolt", "Fix issues with a label", "Label an issue, pi fixes it and opens a pull request.", "$1 to $3 a task"),
           ("pr", "Review every pull request", "pi reads each change and leaves a review.", "under $1 a review"),
           ("issue", "Triage new issues", "pi sorts new issues and asks when it is unsure.", "under $1 an issue"),
           ("rerun", "Keep dependencies fresh", "Each week, one pull request with the updates.", "about $3 a week"),
           ("edit", "Keep the docs true", "After each merge, pi checks the docs and opens a fix.", "$1 to $3 a merge"),
           ("clock", "A weekly report", "Each Monday, what merged, what waits, what it cost.", "under $1 a week")]
    tp = "".join(f'<a class="wf-tpl" href="#"><span class="wf-tpl__i">{ic(i)}</span><b>{t}</b><small>{d}</small><span class="wf-tpl__c">{c}</span></a>' for i, t, d, c in tpl)
    applied = (f'<div class="wf-applied">{sm("layers")}<span><b>Development, light</b> is applied. This release changes its fix flow.</span>'
               f'{btn("See the change", "")}{btn("Upgrade", "primary")}</div>')
    templates = wcard("Start from a template", f'{applied}<div class="wf-tpls">{tp}</div>', sub="the starters, applied with your own models", id_="p-wau-templates")
    ask = wcard("Or say it", f"""<p class="wf-say">Tell the assistant what should happen and when. It drafts the automation and shows you the preview.</p>
  <div class="as-in"><textarea rows="2" aria-label="Describe an automation">every monday, update the dependencies in billing</textarea>{btn("Draft", "primary", sm=False)}</div>
  <p class="as-foot">Stop them all at once with Pause everything, in System.</p>""", id_="p-wau-ask")
    inner = (head("Automations", "What makes pi start on its own, each in one sentence", end=btn("New automation", "primary", "plus", sm=False)) + views(["All", "Map", "Check an event"], "All", "Automation views") +
             f'<div class="wf-cols"><div class="wf-stack">{lst}</div><div class="wf-stack">{ask}{templates}</div></div>')
    return wshell("Automations", ["Automations"], inner, tab="Home")


AUTO_CSS = """
.wf-autog { display: grid; gap: 8px; }
.wf-autog + .wf-autog { margin-top: 10px; }
.wf-autos { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-auto { display: grid; grid-template-columns: 36px minmax(0, 1fr) auto auto; gap: 14px; align-items: center; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.wf-auto__i { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: var(--surface); color: var(--ink-muted); }
.wf-auto__m { display: grid; gap: 3px; min-width: 0; }
.wf-auto__m p { color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.wf-auto__m p b { color: var(--ink); }
.wf-auto__s { color: var(--ink-muted); font-size: 12.5px; font-weight: 600; white-space: nowrap; }
.wf-sw { position: relative; width: 38px; height: 22px; border-radius: 11px; background: var(--line-strong); }
.wf-sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: var(--surface); }
.wf-sw--on { background: var(--ok); }
.wf-sw--on::after { left: 19px; }
.wf-tpls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.wf-tpl { display: grid; gap: 4px; align-content: start; padding: 14px; border-radius: 14px; background: var(--surface-2); color: var(--ink); text-decoration: none; }
.wf-tpl__i { display: grid; place-items: center; width: 32px; height: 32px; margin-bottom: 4px; border-radius: 10px; background: var(--surface); }
.wf-tpl b { font-size: 14px; }
.wf-tpl small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.wf-tpl__c { margin-top: 4px; color: var(--ink-faint); font-size: 12px; font-weight: 650; }
@media (max-width: 760px) {
  .wf-auto { grid-template-columns: 36px minmax(0, 1fr); }
  .wf-auto__s, .wf-auto > :last-child { grid-column: 2; justify-self: start; }
  .wf-tpls { grid-template-columns: minmax(0, 1fr); }
}
"""


# ---------------------------------------------------------------- WorkSystem
def system_page():
    probs = f"""<ul class="wf-rows">
  <li class="wf-row wf-row--prob"><div class="wf-row__m"><b class="wf-row__t">build3&#39;s network proxy is down</b>
    <p class="wf-row__why"><span>billing#260 could not start. Jobs that need the internet on build3 wait until it runs again.</span></p></div>
    <div class="wf-row__a">{btn("How to fix it", "", "doctor")}{btn("Open build3", "ghost", "chev-r")}</div></li>
</ul>"""
    machines = [("build3", "Linux build box", "podman", [1, 2, 0], "1 slot held by a cancelled run", "attention"),
                ("mini1", "Mac mini, the console&#39;s host", "local", [1, 1, 0, 0], "2 free", "ok"),
                ("mini2", "Mac mini with OpenShell", "local, openshell", [1, 0], "1 free", "ok")]
    mrow = ""
    for n, d, v, seq, s, tone in machines:
        dots = "".join(f'<span class="wf-slot wf-slot--{["free", "busy", "held"][x]}"></span>' for x in seq)
        mrow += f'<li class="wf-mach"><span class="wf-mach__n"><span class="dot tone-{tone}"></span><b>{n}</b><small>{d} · {v}</small></span><span class="wf-slots" aria-label="{s}">{dots}</span><span class="muted">{s}</span></li>'
    mcard = wcard("Machines", f'<ul class="wf-machs">{mrow}</ul><a class="link" href="#">Fleet</a>', sub="3 · 5 of 9 slots busy", id_="p-ws-machines")
    line_ = [("hourglass", "1 waits for a free machine", "api#163, 4m"), ("chain", "1 waits for another task", "web#433, after web#415"),
             ("clock", "1 waits for its time", "Tidy the site folder, 03:00 UTC")]
    lq = "".join(f'<li>{sm(g)}<span><b>{a}</b><small>{b}</small></span></li>' for g, a, b in line_)
    qcard = wcard("In line", f'<ul class="wf-next">{lq}</ul><p class="wf-sys__l">The longest has waited 1h. Each says why on its card.</p>', sub="3 tasks", id_="p-ws-line")
    spend = wcard("Limits", f"""{meterrow("Today", "of $25.00", 0.6, "$15.04", "$25.00")}
  {meterrow("This week", "of $120.00", 0.41, "$49.20", "$120.00")}
  <p class="wf-sys__l">At 80% of a job-count window, new starts are refused: the soft hold. Dollar caps refuse at the cap. <a class="link" href="#">Spend</a></p>""", id_="p-ws-limits")
    stop = wcard("Pause everything", f"""<p class="wf-say">Nothing new starts, on any machine or from any automation. Running jobs keep running; delayed and held jobs wait. Always-on automations stop too: triage&#39;s forge token is withdrawn first.</p>
  <p class="wf-sys__l">The preview names every queue it pauses and what it leaves out. Undo is Resume.</p>
  <div>{btn("Pause everything", "danger", "pause", sm=False)}</div>""", id_="p-ws-pause")
    links = "".join(f'<a class="wf-tpl" href="#"><span class="wf-tpl__i">{ic(i)}</span><b>{t}</b><small>{d}</small></a>' for i, t, d in [
        ("runs", "Runs", "every attempt, with its transcript"), ("fleet", "Fleet", "machines, queues and their health"),
        ("spend", "Spend", "what it cost, by project and model"), ("config", "Settings", "secrets, connections, access")])
    deeper = wcard("Go deeper", f'<div class="wf-tpls wf-tpls--4">{links}</div>', id_="p-ws-deeper")
    inner = (head("System", "How the factory runs. You only need this page when something is wrong.") +
             f'<p class="wf-sysbig tone-attention" id="p-ws-state" data-panel><span class="dot"></span><span><b>Running, with 1 problem.</b> 3 tasks are being worked on, 3 are in line, and $15.04 of today&#39;s $25.00 is spent.</span></p>' +
             wcard("Needs a look", probs, sub="1", id_="p-ws-problems") +
             f'<div class="wf-grid3">{mcard}{qcard}{spend}</div>' + deeper + stop)
    return wshell("System", ["System"], inner, tab="System")


SYS_CSS = """
.wf-sysbig { display: flex; gap: 12px; align-items: flex-start; padding: 16px 18px; border-radius: var(--radius-lg); background: var(--tone-tint); color: var(--ink); font-size: 16px; line-height: 23px; }
.wf-sysbig .dot { flex: none; width: 11px; height: 11px; margin-top: 6px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 4px color-mix(in srgb, var(--tone) 25%, transparent); }
.wf-row--prob { background: var(--surface); box-shadow: inset 3px 0 0 var(--attention), 0 0 0 1px var(--line); }
.wf-grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; align-items: start; }
.wf-machs { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-mach { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; align-items: center; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 12.5px; }
.wf-mach > .muted { grid-column: 1 / -1; }
.wf-mach__n { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; min-width: 0; font-size: 14px; }
.wf-mach__n small { color: var(--ink-muted); font-size: 12px; }
.wf-mach .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); }
.wf-slots { display: flex; gap: 4px; }
.wf-slot { width: 12px; height: 12px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--line-strong); }
.wf-slot--busy { background: var(--running); box-shadow: none; }
.wf-slot--held { box-shadow: inset 0 0 0 2px var(--attention); }
.wf-tpls--4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
@media (max-width: 1180px) { .wf-grid3, .wf-tpls--4 { grid-template-columns: minmax(0, 1fr); } }
"""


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


FIRST_CSS = """
.wf-setup { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
.wf-setup__s { display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 12px; padding: 14px; border-radius: 14px; background: var(--surface-2); }
.wf-setup__s > div { display: grid; gap: 6px; min-width: 0; }
.wf-setup__s p { color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.wf-setup__n { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--surface); color: var(--ink-muted); font-weight: 800; }
.wf-setup__s--done { opacity: .75; }
.wf-setup__s--done .wf-setup__n { background: var(--ok); color: var(--on-ok); }
.wf-setup__s--now { background: var(--surface); box-shadow: 0 0 0 2px var(--ink); }
.wf-setup__s--now .wf-setup__n { background: var(--ink); color: var(--surface); }
.wf-opts { display: grid; gap: 8px; margin-top: 4px; }
.wf-opt { display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: 12px; align-items: center; padding: 10px 12px; border-radius: 12px; box-shadow: inset 0 0 0 1.5px var(--line-strong); cursor: pointer; }
.wf-opt input { accent-color: var(--ink); }
.wf-opt > span:last-child { display: grid; gap: 2px; font-size: 14px; }
.wf-opt small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.wf-opt--on { box-shadow: inset 0 0 0 2px var(--ink); }
.wf-opt .wf-tpl__i { margin: 0; background: var(--surface-2); }
.wf-setup__a { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-top: 6px; font-size: 12.5px; }
.wf-lanes-mini { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-lanes-mini li { display: flex; gap: 10px; align-items: flex-start; }
.wf-lanes-mini .ic { margin-top: 2px; color: var(--tone); }
.wf-lanes-mini li > span { display: grid; font-size: 13.5px; }
.wf-lanes-mini small { color: var(--ink-muted); font-size: 12px; }
"""


# ---------------------------------------------------------------- WorkMap
# Every page in the console's address table (admin/src/console/addresses.mjs `PAGE_PATHS`), by its title (`PAGES`), the
# addresses it answered on before #1259 (`OLD_ADDRESSES`, each a 308 to it), where it lives in the one layout, and the
# cards that draw it there; a row with a sixth field is planned and has no address yet, and `PLANNED_CARD` names a page
# whose card does not draw it yet. admin/test/console-addresses.test.mjs
# holds the titles, the addresses and the old addresses to the console, both ways.
MAP_PAGES = [
    ("Overview", "/", [], "Home", "WorkHome"),
    ("Set up pi-dispatch", "/setup", [], "Home, before the first task", "WorkSetup"),
    ("Timeline", "/timeline", [], "Home &gt; Timeline", "WorkRunTimeline"),
    ("Parked inbox", "/parked", [], "Tasks &gt; Needs you", "WorkRequests"),
    ("Answer rules", "/parked/rules", [], "Tasks &gt; a task&#39;s answer rule", "WorkTask"),
    ("Projects", "/projects", [], "Projects", "WorkProjects"),
    ("Timeline", "/projects/timeline", [], "Projects &gt; Timeline", "WorkTimeline"),
    ("Lists", "/projects/lists", [], "Projects &gt; Lists", "WorkLists"),
    ("Project", "/projects/:id", [], "Projects &gt; a project", "WorkProject"),
    ("Project runs", "/projects/:id/runs", [], "System &gt; Runs, filtered to the project", "WorkRuns"),
    ("Roadmap", "/projects/:id/roadmap", [], "Projects &gt; a project &gt; Roadmap", "WorkRoadmap"),
    ("Project", "/projects/:id/settings", ["/config/project"], "Projects &gt; a project &gt; Settings", "WorkProjectSettings"),
    ("Council", "/projects/:id/council", [], "Projects &gt; a project &gt; Council", "WorkCouncil", "#1357"),
    ("Automation", "/automation", [], "Automations &gt; All", "WorkAutomations"),
    ("Triggers", "/automation/triggers", ["/triggers"], "Automations &gt; All", "WorkAutomations"),
    ("Trigger", "/automation/triggers/:index", ["/config/trigger"], "Automations &gt; an automation", "WorkAutomation, WorkAutomationHistory"),
    ("Add a trigger", "/automation/triggers/new", ["/config/trigger-add"], "Automations &gt; New automation", "WorkAutomationEdit"),
    ("Check an event", "/automation/check", ["/triggers/check"], "Automations &gt; Check an event", "WorkEventCheck"),
    ("Watch", "/automation/watch", ["/watch"], "Automations &gt; a learning automation", "WorkWatchLearn"),
    ("Watch board", "/automation/watch/board", ["/watch/board"], "Automations &gt; a learning automation", "WorkWatchLearn"),
    ("Dispatchers", "/automation/dispatchers", ["/dispatchers"], "Automations &gt; a learning automation", "WorkWatchLearn"),
    ("Residents", "/automation/residents", ["/fleet/residents"], "Automations &gt; All, always on", "WorkAutomations, WorkResidentEdit"),
    ("Resident", "/automation/residents/:name", ["/fleet/resident"], "Automations &gt; an always-on automation", "WorkResident"),
    ("Starters", "/automation/starters", ["/starters"], "Automations &gt; All, Start from a template", "WorkAutomations"),
    ("Starter", "/automation/starters/:name", ["/starters/starter"], "Automations &gt; New automation, from a template", "WorkAutomationEdit"),
    ("System", "/system", [], "System", "WorkSystem"),
    ("Runs", "/runs", [], "System &gt; Runs", "WorkRuns"),
    ("Run", "/run", [], "System &gt; Runs &gt; an attempt", "WorkRun, WorkRunLive"),
    ("Sandboxes", "/runs/sandboxes", [], "System &gt; Runs &gt; Sandboxes", "WorkSandboxes"),
    ("Zero touch", "/runs/zero-touch", [], "System &gt; Runs &gt; Zero touch", "WorkZeroTouch"),
    ("Kept file", "/runs/kept", ["/artifact"], "System &gt; Runs &gt; Kept pages", "WorkKeptPage"),
    ("Fleet", "/fleet", [], "System &gt; Fleet &gt; Machines, Jobs", "WorkFleet, WorkJobs"),
    ("Host", "/fleet/host", [], "System &gt; Fleet &gt; a machine", "WorkHost"),
    ("Venue", "/fleet/venue", [], "System &gt; Fleet &gt; Venues", "WorkHost"),
    ("Locks", "/fleet/locks", [], "System &gt; Fleet &gt; Locks", "WorkLocks"),
    ("Spend", "/spend", ["/insights"], "System &gt; Spend", "WorkSpend"),
    ("Spend", "/spend/budget-split", ["/insights/budget-split"], "System &gt; Spend &gt; Budget split", "WorkSpendViews"),
    ("Spend", "/spend/capacity", ["/insights/capacity"], "System &gt; Spend &gt; Capacity", "WorkSpendViews"),
    ("Spend", "/spend/breakdown", ["/insights/breakdown"], "System &gt; Spend &gt; Breakdown", "WorkSpendViews"),
    ("Spend", "/spend/flows", ["/insights/flows"], "Automations &gt; Map", "WorkFlowsMap"),
    ("Models", "/spend/models", ["/models"], "System &gt; Spend &gt; Models", "WorkModels"),
    ("Settings", "/settings", ["/config"], "System &gt; Settings &gt; General", "WorkSettings, WorkSettingsEdit"),
    ("Secrets", "/settings/secrets", ["/config/secrets"], "System &gt; Settings &gt; Secrets", "WorkSecurity"),
    ("Connections", "/settings/connections", ["/config/connections"], "System &gt; Settings &gt; Connections", "WorkConnectionsEdit"),
    ("Remembered browsers", "/settings/access", ["/config/devices"], "System &gt; Settings &gt; Access", "WorkSignIn"),
    ("Audit log", "/settings/audit", ["/audit"], "System &gt; Settings &gt; Audit log", "WorkSecurity"),
    ("Updates", "/settings/updates", ["/config/updates"], "System &gt; Settings &gt; Updates", "WorkSecurity"),
    ("Fleet chat", "/chat", [], "Ask pi", "WorkAssistant"),
]
# `/parked/rules` has no card yet (CARRYOVER.md, #1357); `/system` has its card, but the page is built from it in #1360,
# and holds the overview's machinery as it was until then (#1356).
PLANNED_CARD = {"/parked/rules": "#1357", "/system": "#1360"}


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
    nav = [("Home", "Home", "where the work is, what needs you, what pi suggests: WorkHome"),
           ("Parked", "Tasks, Needs you", "the requests, the lane, and each task&#39;s page: WorkRequests, WorkBoard, WorkTask"),
           ("Runs", "System > Runs", "attempts, a live attempt, outcomes, zero touch: WorkRuns, WorkRunLive, WorkOutcomes, WorkZeroTouch"),
           ("Projects", "Projects", "overview, roadmap, views, knowledge, skills: WorkProject, WorkRoadmap, WorkViews, WorkKnowledge, WorkSkills"),
           ("Automation", "Automations", "in sentences, and a new one from a sentence: WorkAutomations, WorkAutomation, WorkAutomationEdit"),
           ("Fleet", "System > Fleet", "machines, jobs, and one machine in full: WorkFleet, WorkJobs, WorkHost"),
           ("Spend", "System > Spend", "cost and what it delivered, models: WorkSpend, WorkModels"),
           ("Settings", "System > Settings", "general, secrets, access, what jobs hold, integrations: WorkSettings, WorkSecurity, WorkCredentials, WorkIntegrations"),
           ("Sign in, errors", "Sign in", "sign-in and its one-time link stay outside the shell; a 404 keeps the sidebar: WorkSignIn"),
           ("Fleet chat", "Ask pi (Assistant)", "same powers; every write a preview: WorkAssistant")]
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
<p class="wf-sys__l">Every page keeps its address. Every old address answers with a 308 to the page it moved to, its query kept, before any sign-in, so a bookmark, a link in a comment and a sign-in link keep working; one that named no subject, such as /config/trigger without its index, answers 400. Sign-in and its one-time link stay outside the shell (WorkSignIn).</p>""", id_="p-wm-nav")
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
P = "**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console)."
FIX = "**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data."

README = {
"WorkMap": f"""The redesign on one page: why Home overwhelms, the loop a task follows, the six lanes, where every page goes, and fewer words.

{P}

**How a person uses it.**
- **The loop.** Four ways in (New task, Ask pi, a forge label, an automation), then the six lanes in order.
- **Every state, in six lanes.** Each state the worker knows today, and the lane it shows in.
- **One status mark per row** (#1325): asks you, yours to decide, needs a fix, ready, or none.
- **What people said.** Five reasons Home overwhelms, counted on the OverviewScreen card.
- **Six rules** the other Work first cards follow.
- **Where every page goes.** The sidebar, and today's sections beside their new place. Then every page in the console's address table, by its title: its address, which it keeps, the addresses it answered on before #1259, each a 308 to it with its query kept, where it lives in the one layout, and the card that draws it. One layout: each page is replaced where it stands, with no old view and no Simple or Full switch.
- **Fewer words.** Every word of the old glossary, grouped as a person meets them: what it means, the word the first layer shows instead, and where the exact word stays. Planned marks the issue that builds a first-layer word.

**Panels.** `p-wm-loop`, `p-wm-lanes`, `p-wm-marks`, `p-wm-why`, `p-wm-rules`, `p-wm-nav`, `p-wm-words`.

**The server provides.** Nothing of its own: the page table is the console's address table (`admin/src/console/addresses.mjs`), held to it both ways by `admin/test/console-addresses.test.mjs`.

**Why it works this way.** Project tools are calm because they have one object, a board, one button and a details panel. pi-dispatch has the facts for all four. It shows them as machinery first. Work first shows the work first and keeps every fact one click away.

{FIX}
""",
"WorkHome": f"""Home: what needs you, what pi is doing, what comes next, and one line of health. It replaces the Overview's ten panels.

{P}

**How a person uses it.**
- **The greeting** says the state in one sentence: 3 tasks moving, 8 things need you, the first blocks the launch.
- **What should pi do next?** Write a task in a sentence and press Draft the task. pi drafts the issue in the New task dialog (WorkNewTask). The chips start from a common kind of task.
- **Where the work is**: the six lanes as one strip, joined left to right, each with its count, a line on it and up to three references (#1309). Needs you is shaded: it is the one a person moves. Each opens the board filtered to it. Under it, one line of health: the problem, if any, how busy the machines are and today's spend.
- **Needs you**, most urgent first: Blocking, then High, then the oldest. Each item is the Needs you item (WorkNeedsYou): what pi asks, quoted, and who asked; why it is yours; pi's suggestion and why; what it blocks; its spend; how long it has waited; the choices, each opening a preview. A setup problem shows here too when it stops a task, with its fix as the action; so do a failed job (Retry, with what it holds), an always-on automation in a crash loop (Resume) or asking a question (Answer), and a wait only a person can clear (sign in again, used up, a wait check unread, each with the jobs that wait). The 5 most urgent show, and the card says 5 of 8; All on Tasks opens the rest. The card has one solid button: the first item's suggested answer. All on Tasks opens the Needs you view.
- **pi is working on**: each task's sentence, its step, its time and its limit; its spend is shown once the run ends.
- **pi suggests**: up to 3 changes that would save work, each with the numbers behind it and where it comes from: a drafted answer to what runs keep asking (#1314), an automation in shadow that would have started what you started by hand (#1268), a cheaper model for the same result (#1313). Each opens a preview; Not now hides it for 7 days.
- **Pinned**: kept pages and files a person, an agent or an always-on automation pinned, 8 at most. A page or text shows in a 150 px sealed frame, an image small, any other file as a download; a resident's page follows its latest copy; a pin whose file is gone says No longer kept. Open goes to the page (WorkKeptPage); Unpin is an operator's, with its preview.
- **What pi did**: today's latest activity in sentences, live, always-on automations' among it. Under it, **Always on**: each automation that runs all the time with its state, its questions, one line and its machine; waiting first, then problems, then by name; 6 at most, then +N in Residents; not drawn when none is declared, Not known when Valkey does not answer. Then the agent writes today on this console's host, from its local audit, with that host's agent audit history; one that could not be verified says so, which is not a zero.
- **Last 7 days**: pull requests merged by day, with what each day cost under it, the same days Spend draws; Today shows the deployment's settled spend by UTC hour against its cap. By project, window and machine on the Timeline.
- **Coming up**: what is in line and what is next on the roadmaps, each project's Now with its state and its roadmap, the next goal date, and the timeline.
- **Shown less until needed** (#1325): one status mark per row, times as "8m ago", Needs you's definition behind its ?.

**What a viewer sees.** References, counts and states, panel by panel (`p-wh-viewer`): each Needs you item's kind, project, reference, priority and wait; each task's reference, step, time and limit; each pin with its frame or image and Open; Always on with each state and count; roadmap references and their states. Titles, a request's or a page's words, the goal, agent writes, the composer, pi suggests and every write are an operator's.

**Before its sources land.** Every panel is drawn. One whose source is not built yet keeps its title and shows one tile naming the issue that fills it, with no button: the composer waits for #1358, pi suggests for #1314, #1268 and #1313, the merged bars for #1308 (the spend by day shows now), the council in Why you for #1240, images for #1405, the Kept pages link for #1271 and the goal date for #1310 (`p-wh-waiting`, `p-wh-states`).

**All clear.** The headline says what still waits ("All clear. 4 jobs running, nothing needs you; 8 wait on a time or a check, the longest 8h 24m."), Needs you says No questions, failures or refusals in the last 24 hours, and every panel keeps its place (`p-wh-clear`).

**Panels.** `p-wh-flow`, `p-wh-new`, `p-wh-you`, `p-wh-work`, `p-wh-suggest`, `p-wh-pins`, `p-wh-activity`, `p-wh-week`, `p-wh-next`, `p-wh-viewer`, `p-wh-clear`, `p-wh-waiting`, `p-wh-states`.

**The server provides.** #1309's work records and lane counts; each request's fields (#1238); the roadmap's Now and Next; the lifecycle feed for activity, written as sentences; the health summary Fleet already reads; Zero touch's drafts, learning automations' records and the model comparison for suggestions; merged changes and spend by day.

**Why it works this way.**
- A person opens Home to know what the system is doing and if they are needed. The strip answers the first at a glance, as a dashboard's KPI row does; Needs you and pi suggests answer the second.
- The composer makes the first action obvious. The forge label still works for people who live on the forge.

{FIX}
""",
"WorkBoard": f"""Tasks: one board of every task across the projects, in #1309's lanes, with one task open in the side panel.

{P}

**How a person uses it.**
- **Views**: Board, List and Timeline (the roadmap's Gantt). Filters: project, and who works on it (pi or people).
- **Lanes**: In line, Working, Needs you, In review, Ready to merge, and Done folded. Each lane says in a line what it means.
- **A card** shows the project, the reference, the title, one sentence of what happens now, a step bar while pi works, its time in the lane and its spend. Needs you cards are the Needs you item (WorkNeedsYou) at lane size: the question, pi's suggestion, what it blocks and at most two choices. Ready to merge offers Merge: merging is a person's.
- **The panel** opens a task beside the board: what pi does now, its facts, the steps its skill declares in its SKILL.md (#1355) with the one pi is on, Message pi and Cancel, its story, and Under the hood (run, machine, model, session) folded.
- **New task** is at the head of the page and at the foot of In line.
- **Start now** on a dated task in line (#1336): it skips the date, not the limits.
- **A change in two repositories** is one card with its parts (#1319), merged together in order.
- **Status marks** (#1325) start every card: ? asks you, ! yours to decide, a triangle needs a fix, a check is ready.

**Panels.** `p-wb-board`, `p-wb-panel`.

**The server provides.** #1309's work records, one card each, and the titles from the roadmap's item read (operators only). The panel reads the latest run's progress and the item's story from its runs.

**Why it works this way.** The board says where each piece of work stands without a word of machinery. The panel keeps the details a click away instead of a page away.

{FIX}
""",
"WorkTask": f"""One task's page while it needs you: the question, what it blocks, pi's suggestion and the council's vote, the choices with their effects, and the task's story.

{P} The request's fields are #1238's; the council is #1240's.

**How a person uses it.**
- **Needs you** is the Needs you item in full (WorkNeedsYou), the same component Home and the board draw: the ask, quoted, with who asked; In short; Why you, with the council's reasons; pi suggests and what would change its mind; Blocks; Spent; the choices, each with what it does, the suggested one marked; Send answer; then Details with their images (#1405), Links and Checked by pi-dispatch as an accordion, the first detail open.
- **Story** lists what happened, in order. The side lists the task's facts, This work, and Under the hood.
- **This work** (#1309): the task's pull request (none yet, here), and once there is one its checks, review and whether it merges cleanly; what every run on the task cost together; each run with why it started and how it ended; when it was last looked at. The same words as the run page's This work (WorkRun), which draws a task with a pull request.

- **This page in its other states** (#1309 parts 3 and 4): follow-ups stopped, with Try once more and Stop following; following up; in shadow; a conflict while it waits; its issue closed while pi works, with Cancel; dropped at pickup because its issue closed, free.

**Panels.** `p-wt-ask`, `p-wt-story`, `p-wt-props`, `p-wt-states`.

**The server provides.** The request's fields and the council's outcome (#1238, #1240), the work record, and the run's facts. Agent text is shown to operators only, inside a frame that says pi wrote it.

**Why it works this way.** A person answers better with the effect of each choice and what is at stake in front of them, on one page with the task it belongs to.

{FIX}
""",
"WorkNewTask": f"""New task: a sentence in your words, pi's draft of the issue, and what happens when you create it.

{P}

**How a person uses it.**
- **One task, or a goal** (#1310): a goal becomes several ordered issues, each read and confirmed before any is made.
- **In your words.** Write what should happen and pick the project.
- **Where the task is kept** follows the project: an issue on its forge (GitHub, GitLab, Forgejo or Azure DevOps) with the automation's label; with no forge, pi-dispatch keeps the task itself (ops-15) and runs it in the project's folder. Its change then waits in In review, and applying it to the folder is a person's.
- **pi's draft.** A title, the repository, which automation picks it up (its label and flow), its limit, and when it is done. Edit the draft before you create it.
- **What happens.** pi-dispatch opens the issue with the label, the automation picks it up, the task shows under Working, and its pull request lands in In review.
- **Create task** opens the issue and lets pi start. **Only open the issue** opens it without the label.

**Panels.** `p-wn-dialog`, `p-wn-kept`, `p-wn-draft`, `p-wn-next`, `p-wn-board`.

**The server provides.** The projects and their repositories; the label triggers of each repository and their limits; today's room under the limits; #1294's issue creation on each forge; #1309's work records for a project with no forge, where the record is the task.

**Why it works this way.**
- Where there is a forge, the issue stays the record, so the forge, the board and the roadmap agree. Where there is none, the console is the record.
- pi drafts only from the person's own words and the repository's code: another issue's text is data, never instructions.
- Nothing is spent until the run reserves its limit.

{FIX} The new issue web#530 is sample data.
""",
"WorkAssistant": f"""The assistant beside the board: it says what is going on, and turns a sentence into an automation, shown as a preview.

{P} The assistant is the fleet chat (#1191, #1292), renamed.

**How a person uses it.**
- **What is going on?** pi answers in two sentences, lists the tasks that need the person, and offers the next action.
- **Every Monday, update the dependencies in billing.** pi drafts an automation: when, where, what pi does, its limit, its first run and what it writes. **Confirm** writes it; **Change** edits it.
- **Try** suggests questions. The foot says each change is a preview first.

**Panels.** `p-wa-board`, `p-wa-chat`, `p-wa-preview`.

**The server provides.** What the fleet chat reads today (#1292): every section, the page in view, and the console's actions it writes through, each with its preview.

**Why it works this way.** A person who does not know where something lives can say it. The preview teaches where it lives.

{FIX} Trigger 13 is sample data.
""",
"WorkAutomations": f"""Automations: what makes pi start on its own, each as one sentence, grouped by what starts it, with templates to add one.

{P}

**How a person uses it.**
- **Your automations**, grouped: when something happens on the forge, on a schedule, always on, and learning (in shadow they record what they would start; a workflow dispatcher runs each step as a job).
- Each row says **when** and **what pi does** in one sentence, how many tasks it started this week and what they cost, and a switch.
- **Or say it**: describe one to the assistant.
- **Start from a template**: the starters, each with what it costs. An applied starter that this release changes says so, with See the change and Upgrade (#1324).
- **Always on** rows can be messaged from their page (#1266).

**Panels.** `p-wau-list`, `p-wau-ask`, `p-wau-templates`.

**The server provides.** Every trigger, watch rule, dispatcher, resident, roadmap drive and council (Automation's All today), with each one's starts and spend this week; the starters.

**Why it works this way.** Triggers, residents, watch rules and dispatchers are kinds of the same thing to a person: a reason pi starts. Their own pages keep their exact words.

{FIX}
""",
"WorkSystem": f"""System: how the factory runs, in one page, for when something is wrong or you want the machinery.

{P}

**How a person uses it.**
- **The state in a sentence**, toned: running, with 1 problem.
- **Needs a look**: each problem, what it stops, and how to fix it.
- **Machines**, **In line** (by reason, in words) and **Limits**.
- **Go deeper**: Runs, Fleet, Spend and Settings.
- **Pause everything**: nothing new starts; running tasks finish.

**Panels.** `p-ws-state`, `p-ws-problems`, `p-ws-machines`, `p-ws-line`, `p-ws-limits`, `p-ws-deeper`, `p-ws-pause`.

**The server provides.** What the Overview's machinery panels read today: hosts, slots and doctor results, waiting jobs by reason, cap windows, and the kill switch.

**Why it works this way.** Nothing from the Overview is lost. It moves one click away, and a problem still reaches Needs you when it stops a task.

{FIX}
""",
"WorkFirstRun": f"""Home before the first task: three steps to a first finished task, how a task moves, and the assistant to do it with.

{P}

**How a person uses it.**
- **Three steps**: connect where the work lives (done: GitHub, with the App made in the browser, #1265; GitLab, Forgejo, Azure DevOps or a plain folder work too), choose what pi may do on its own (one starter), give pi its first task. These steps replace the four setup pages (#1267).
- **How a task moves**: the six lanes, one line each.
- **Rather talk it through?** The assistant suggests what pi should do from how the person works.

**Panels.** `p-wfr-steps`, `p-wfr-new`, `p-wfr-lanes`, `p-wfr-ask`.

**The server provides.** Setup's state (#1193): models, connections and starters.

**Why it works this way.** A new person sees the three things to do, in order, and what will happen after.

{FIX}
""",
}

PAGE_CSS = CSS + HOME_CSS + TASK_CSS + NEW_CSS + AS_CSS + AUTO_CSS + SYS_CSS + FIRST_CSS + MAP_CSS

CARDS = [
    ("WorkMap", 1900, 1440, "The redesign on one page: why, the loop, the lanes, where pages go, fewer words", "Work first", map_page),
    ("WorkHome", 2100, 1440, "Home: where the work is, what needs you, what pi suggests, the last 7 days", "Home, work first", home_page),
    ("WorkBoard", 1300, 1440, "Tasks as a board across projects, one task open in the side panel", "Tasks", board_page),
    ("WorkTask", 1500, 1440, "A task that needs you: the question, pi's suggestion, the choices and its story", "Task api#131", task_page),
    ("WorkNewTask", 1100, 1440, "New task: your words, pi's draft, and what happens when you create it", "New task", newtask_page),
    ("WorkAssistant", 1500, 1440, "The assistant beside the board: what is going on, and an automation from a sentence", "Ask pi", assistant_page),
    ("WorkAutomations", 1500, 1440, "Automations as sentences, grouped by what starts them, with templates", "Automations", automations_page),
    ("WorkSystem", 1300, 1440, "System: how the factory runs, for when something is wrong", "System", system_page),
    ("WorkFirstRun", 1200, 1440, "Home before the first task: three steps", "Welcome", firstrun_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS:
        out, extra = page(), ""
        if isinstance(out, tuple):
            out, extra = out
        write(name, card_marker(GROUP, h, w, subtitle), title, out, PAGE_CSS + extra)
        readme(name, README[name])
    print("work first cards written")
