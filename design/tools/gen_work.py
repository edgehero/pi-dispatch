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
SIDEBAR_PROJECTS = [("api", "a", 5), ("web", "w", 5), ("billing", "b", 2), ("docs", "d", 1), ("ops", "o", 1)]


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
                f'<a href="#"><span class="wf-pdot wf-pdot--{k}" aria-hidden="true"></span>{p}<small>{n}</small></a>'
                for p, k, n in SIDEBAR_PROJECTS) + "</div>")
    tone, word = health
    system = "".join(item(i, n) for i, n in SYSTEM_NAV)
    return f"""<nav class="wf-side" aria-label="Console">
  <a class="wf-brand" href="#"><span class="brandpill__m">pi</span>pi-dispatch</a>
  <a class="btn btn--primary wf-new" href="#">{ic("plus", "ic ic--sm")}New task<kbd>N</kbd></a>
  <div class="wf-nav">{''.join(work)}</div>
  <div class="wf-navh"><span>System</span><a class="wf-health tone-{tone}" href="#"><span class="dot"></span>{word}</a></div>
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
    return f'<span class="wf-ptag wf-ptag--{p[0]}">{p}</span>'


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
    top = (f'<div class="ny__top">{mark(t["mk"])}{ptag(t["p"])}<span class="ny__ref">{t["ref"]}</span>'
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
        return f"""<article class="tk tk--you ny ny--card">{top}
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
    return f"""<li class="ny ny--row">{top}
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
    cls = f"tk tk--{lane}" + (" tk--open" if open_ else "")
    return f'<article class="{cls}">{top}{body}</article>'


def lane_col(key, name, tone, glyph, hint, tasks, folded=False, open_ref=None):
    n = DONE_TODAY if key == "done" else len(tasks)
    if folded:
        return f"""<section class="ln ln--fold" aria-label="{name}, {n}">
  <div class="ln__h tone-{tone}">{sm(glyph)}<h3>{name}</h3><span class="ln__n">{n}</span></div>
  <p class="ln__hint">{hint}</p>
  <a class="link" href="#">Show {n}</a>
</section>"""
    cards = "".join(task_card(t, key, open_=t["ref"] == open_ref) for t in tasks)
    add = f'<a class="ln__add" href="#">{sm("plus")}New task</a>' if key == "line" else ""
    return f"""<section class="ln ln--{key}" aria-label="{name}, {n}">
  <div class="ln__h tone-{tone}">{sm(glyph)}<h3>{name}</h3><span class="ln__n">{n}</span></div>
  <p class="ln__hint">{hint}</p>
  <div class="ln__cards">{cards}</div>{add}
</section>"""


def board(open_ref=None, id_="p-wb-board"):
    cols = "".join(lane_col(k, n, t, g, h, T[k], folded=(k == "done"), open_ref=open_ref) for k, n, t, g, h in LANES)
    return f'<div class="lanes" id="{id_}" data-panel role="region" aria-label="The board, by lane">{cols}</div>'


def toolbar(new=True):
    projs = '<div class="seg" role="group" aria-label="Project"><button aria-pressed="true">All</button>' + "".join(
        f'<button aria-pressed="false">{p}</button>' for p, _, _ in SIDEBAR_PROJECTS) + "</div>"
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
CSS = """
.wf { display: grid; grid-template-columns: 248px minmax(0, 1fr); align-items: start; min-height: 100%; }
.wf--aside { grid-template-columns: 248px minmax(0, 1fr) 392px; }
.wf-side { display: flex; flex-direction: column; gap: 6px; padding: 20px 14px 24px; align-self: stretch; border-right: 1px solid var(--line); background: var(--surface); }
.wf-brand { display: inline-flex; align-items: center; gap: 10px; padding: 4px 8px 12px; color: var(--ink); font-size: 16px; font-weight: 750; text-decoration: none; }
.wf-new { justify-content: flex-start; gap: 8px; margin-bottom: 10px; }
.wf-new kbd, .wf-ask kbd { margin-left: auto; padding: 0 6px; border-radius: 5px; background: rgba(127,127,127,.22); font: 600 11px/18px var(--font-sans); }
.wf-nav { display: grid; gap: 2px; }
.wf-nav > a, .wf-projs > a, .wf-ask { display: flex; align-items: center; gap: 10px; height: 38px; padding: 0 10px; border-radius: 10px; color: var(--ink-muted); font-size: 14px; font-weight: 600; text-decoration: none; }
.wf-nav > a:hover, .wf-projs > a:hover, .wf-ask:hover { background: var(--surface-2); color: var(--ink); }
.wf-nav > a[aria-current="page"] { background: var(--surface-2); color: var(--ink); font-weight: 750; }
.wf-badge { margin-left: auto; display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 20px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--parked); color: var(--on-parked); font-size: 12px; font-weight: 750; }
.wf-projs { display: grid; gap: 0; margin: 0 0 4px 22px; padding-left: 8px; border-left: 1px solid var(--line); }
.wf-projs > a { height: 30px; font-size: 13px; font-weight: 550; }
.wf-projs small { margin-left: auto; color: var(--ink-faint); font-size: 12px; }
.wf-pdot { width: 8px; height: 8px; border-radius: 3px; background: var(--ink-faint); }
.wf-pdot--a, .wf-ptag--a { --p: var(--running); }
.wf-pdot--w, .wf-ptag--w { --p: var(--ok); }
.wf-pdot--b, .wf-ptag--b { --p: var(--attention); }
.wf-pdot--d, .wf-ptag--d { --p: var(--parked); }
.wf-pdot--o, .wf-ptag--o { --p: var(--ink-faint); }
.wf-pdot { background: var(--p); }
.wf-navh { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 18px; padding: 6px 10px 2px; color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .06em; text-transform: uppercase; }
.wf-health { display: inline-flex; align-items: center; gap: 6px; color: var(--tone-ink); font-size: 12px; font-weight: 650; letter-spacing: 0; text-transform: none; text-decoration: none; }
.wf-health .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--tone); }
.wf-nav--sys > a { height: 34px; font-size: 13.5px; }
.wf-foot { display: grid; gap: 8px; margin-top: 22px; padding-top: 14px; border-top: 1px solid var(--line); }
.wf-ask { color: var(--ink); background: var(--surface-2); }
.wf-me { display: flex; align-items: center; gap: 10px; padding: 4px 6px; font-size: 13px; line-height: 16px; }
.wf-me > span:last-child { display: grid; }
.wf-me small { color: var(--ink-muted); font-size: 11px; }
.wf-pi, .wf-av { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; flex: none; font-size: 11px; font-weight: 800; }
.wf-pi { background: var(--ink); color: var(--surface); letter-spacing: -.02em; text-transform: none; }
.wf-av { background: var(--surface-3); color: var(--ink); }
.wf-pi--sm, .wf-av--sm { width: 22px; height: 22px; font-size: 9.5px; }
.wf-pi--lg { width: 36px; height: 36px; font-size: 13px; }
.wf-tabbar { display: none; }
.mk { display: inline-grid; place-items: center; flex: none; width: 18px; height: 18px; border-radius: 50%; font-size: 11.5px; font-weight: 900; line-height: 1; }
.mk--ask, .mk--decide { background: var(--parked); color: var(--on-parked); }
.mk--fix { color: var(--failed); }
.mk--fix .ic, .mk--ready .ic { width: 16px; height: 16px; }
.mk--ready { color: var(--ok); }
.wf-help { display: inline-grid; place-items: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 50%; background: var(--surface-2); color: var(--ink-muted); font-size: 12px; font-weight: 800; cursor: help; }
.tk__parts { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.tk__parts li { display: flex; gap: 8px; align-items: baseline; padding: 5px 8px; border-radius: 8px; background: var(--surface-2); font-size: 12.5px; }
.wf-applied { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 12px 14px; border-radius: 14px; background: var(--running-tint); color: var(--ink); font-size: 13.5px; line-height: 19px; }
.wf-applied > span { flex: 1 1 220px; }
.wf-applied .ic { color: var(--running-ink); }

.wf-main { display: grid; gap: 18px; align-content: start; min-width: 0; padding: 18px 28px 40px; }
.wf-top { display: flex; align-items: center; gap: 12px; min-width: 0; }
.wf-crumbs { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--ink-faint); font-size: 13px; font-weight: 650; white-space: nowrap; }
.wf-crumbs a { color: var(--ink-muted); text-decoration: none; }
.wf-crumbs [aria-current] { color: var(--ink); }
.wf-search { display: flex; align-items: center; gap: 8px; flex: 1 1 260px; max-width: 420px; height: 38px; margin-left: auto; padding: 0 14px; border-radius: var(--radius-pill); background: var(--surface); color: var(--ink-faint); min-width: 0; }
.wf-search input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 13px; outline: none; }
.wf-askbtn { background: var(--surface); }
.wf-head { display: flex; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
.wf-head h1 { font-size: 34px; line-height: 40px; font-weight: 800; letter-spacing: -.025em; }
.wf-sub { margin-top: 4px; color: var(--ink-muted); font-size: 15px; line-height: 22px; }
.wf-head__end { display: flex; align-items: center; gap: 8px; margin-left: auto; flex-wrap: wrap; }
.wf-views { display: flex; gap: 22px; border-bottom: 1px solid var(--line); }
.wf-views a { display: inline-flex; align-items: center; gap: 7px; padding: 8px 2px 10px; margin-bottom: -1px; border-bottom: 2px solid transparent; color: var(--ink-muted); font-size: 14px; font-weight: 650; text-decoration: none; }
.wf-views a[aria-current="page"] { border-color: var(--ink); color: var(--ink); }
.wf-tools { display: grid; gap: 12px; }
.wf-tools__f { display: flex; gap: 10px; flex-wrap: wrap; }

.wf-card { display: grid; gap: 12px; align-content: start; min-width: 0; padding: 20px; border-radius: var(--radius-lg); background: var(--surface); }
.wf-card__h { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.wf-card__h h2 { font-size: 16px; line-height: 22px; font-weight: 750; }
.wf-card__sub { color: var(--ink-muted); font-size: 13px; }
.wf-card__end { margin-left: auto; display: flex; gap: 8px; align-items: center; }
.wf-h3 { margin-top: 4px; font-size: 12px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; color: var(--ink-faint); }
.wf-ptag { flex: none; display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 7px 0 6px; border-radius: 6px; background: var(--surface-2); color: var(--ink); font-size: 11px; font-weight: 750; white-space: nowrap; }
.wf-ptag::before { content: ""; width: 7px; height: 7px; border-radius: 2px; background: var(--p, var(--ink-faint)); }

/* lanes and task cards */
.lanes { display: grid; grid-template-columns: repeat(5, minmax(248px, 1fr)) minmax(150px, .55fr); gap: 12px; overflow-x: auto; padding-bottom: 6px; align-items: start; }
.ln { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 10px; border-radius: 16px; background: color-mix(in srgb, var(--surface) 45%, transparent); }
.ln__h { display: flex; align-items: center; gap: 8px; padding: 2px 4px; }
.ln__h .ic { color: var(--tone); }
.ln__h h3 { font-size: 14px; font-weight: 750; }
.ln__n { display: inline-grid; place-items: center; min-width: 22px; height: 20px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--tone-tint); color: var(--tone-ink); font-size: 12px; font-weight: 750; }
.ln__hint { margin-top: -6px; padding: 0 4px; color: var(--ink-faint); font-size: 12px; line-height: 16px; }
.ln__cards { display: grid; gap: 10px; }
.ln__add { display: flex; align-items: center; justify-content: center; gap: 6px; height: 36px; border: 1.5px dashed var(--line-strong); border-radius: 12px; color: var(--ink-muted); font-size: 13px; font-weight: 650; text-decoration: none; }
.ln--you { background: color-mix(in srgb, var(--parked-tint) 70%, transparent); }
.tk { display: grid; gap: 8px; min-width: 0; padding: 12px 14px; border-radius: 14px; background: var(--surface); box-shadow: 0 1px 2px rgba(0,0,0,.05); }
.tk--open { outline: 2px solid var(--ink); outline-offset: -2px; }
.tk__top { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; min-width: 0; }
.tk__ref { color: var(--ink-muted); font: 600 11.5px/16px var(--font-mono); white-space: nowrap; }
.tk__flag { display: inline-flex; align-items: center; gap: 3px; color: var(--attention-ink); font-size: 11px; font-weight: 700; }
.tk__who { margin-left: auto; display: inline-flex; }
.tk__t { font-size: 14.5px; line-height: 20px; font-weight: 700; }
.tk__say { display: flex; gap: 6px; align-items: flex-start; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.tk__say .ic { flex: none; margin-top: 1px; color: var(--tone); }

/* the Needs you item (WorkNeedsYou): the type scale only (12/16, 14/20, 16/24, 13 mono), a row on surface-2 */
.nys { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.ny { display: grid; gap: 8px; min-width: 0; padding: 14px 16px; border-radius: var(--radius-md); background: var(--surface-2); box-shadow: inset 3px 0 0 var(--parked); }
.ny--card { padding: 12px 14px; background: var(--surface); box-shadow: inset 3px 0 0 var(--parked), 0 1px 2px rgba(0,0,0,.05); }
.ny__top { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-width: 0; font-size: 12px; line-height: 16px; }
.ny__ref { color: var(--ink-muted); font: 600 13px/16px var(--font-mono); white-space: nowrap; }
.ny__kind { color: var(--ink); font-weight: 700; }
.ny__prio { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px 0 6px; border-radius: var(--radius-pill); background: var(--surface-3); color: var(--ink); font-weight: 700; white-space: nowrap; }
.ny__when { margin-left: auto; color: var(--ink-muted); font-weight: 650; white-space: nowrap; }
.ny__t { font-size: 14px; line-height: 20px; font-weight: 700; }
.ny__q { display: grid; gap: 4px; margin: 0; padding: 10px 14px; border-radius: var(--radius-md); background: var(--surface); }
.ny--card .ny__q { padding: 8px 10px; background: var(--surface-2); }
.ny__q p, .ny__lead { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; margin: 0; color: var(--ink); font-size: 16px; line-height: 24px; font-weight: 600; }
.ny--card .ny__q p, .ny--card .ny__lead { font-size: 14px; line-height: 20px; }
.ny__q footer { margin: 0; color: var(--ink-muted); font-size: 12px; line-height: 20px; }
.ny__q footer .wf-pi { margin-right: 6px; vertical-align: middle; }
.ny--card .ny__q footer { display: none; }
.ny__f { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 14px; margin: 0; font-size: 14px; line-height: 20px; }
.ny__f > div { display: contents; }
.ny__f dt { color: var(--ink-muted); font-size: 12px; font-weight: 650; }
.ny__f dd { margin: 0; min-width: 0; }
.ny__s { margin: 0; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ny__s .ic { margin-right: 4px; vertical-align: -3px; }
.ny__s b { color: var(--ink); }
.ny__acts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ny__after { margin-left: 4px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
/* More from pi: the request's own fields, folded (#1239: details as <details>, no script) */
.ny__more .wf-fold { background: var(--surface); }
.ny__more > .wf-fold > summary b { color: var(--ink); }
.ny__more .wf-fold summary > span, .wf-task-more .wf-fold summary > span { color: var(--ink-muted); }
.ny__acc { display: grid; }
.ny__acc .wf-fold { border-radius: 0; background: none; box-shadow: inset 0 1px 0 var(--line); }
.ny__acc .wf-fold summary { padding: 10px 2px; }
.ny__acc .wf-fold__b { padding: 0 2px 12px 26px; }
.ny__short { margin: 0; font-size: 14px; line-height: 20px; }
.ny__short b { margin-right: 6px; }
.ny__body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.ny__figs { display: flex; flex-wrap: wrap; gap: 12px; }
.ny__fig { display: grid; gap: 6px; width: min(100%, 320px); margin: 0; }
.ny__img { display: block; border-radius: var(--radius-md); overflow: hidden; box-shadow: 0 0 0 1px var(--line); }
.ny__img:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.ny__fig figcaption { display: grid; gap: 2px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ny__fig figcaption span { font-family: var(--font-mono); }
.ny-img { display: block; width: 100%; height: auto; }
.ny-img .bg { fill: var(--surface); }
.ny-img .ln { fill: var(--surface-3); }
.ny-img .hl { fill: var(--attention-tint); }
.ny-img .av { fill: var(--surface-3); }
.ny-img .ok { fill: var(--ok); }
.ny-img .bad { fill: var(--failed); }
.ny-img .t { fill: var(--ink); font-family: var(--font-sans); font-size: 11px; }
.ny-img .t.b { font-weight: 700; }
.ny-img .t.f { fill: var(--ink-muted); }
.ny-img .t.m { font-family: var(--font-mono); }
.ny__list { display: grid; gap: 4px; margin: 0; padding-left: 18px; }
.ny__host { color: var(--ink-muted); font: 12px/16px var(--font-mono); }
.ny__src { margin: 4px 0 0; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
/* the item in full (its task): no frame of its own, the card is its frame */
.ny--full { gap: 12px; padding: 0; background: none; box-shadow: none; }
.ny--full .ny__q { background: var(--surface-2); }
.ny__opts { display: grid; gap: 8px; }
.ny__opt { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line-strong); cursor: pointer; }
.ny__opt input { margin-top: 3px; accent-color: var(--parked); }
.ny__opt > span { display: grid; gap: 2px; font-size: 14px; line-height: 20px; }
.ny__opt em { justify-self: start; padding: 0 8px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 12px; line-height: 20px; font-style: normal; font-weight: 700; }
.ny__opt small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ny__opt--rec { box-shadow: inset 0 0 0 2px var(--parked); }
.ny--full .ny__acc { margin-top: 4px; }
.tk__prog { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.tk__prog small { color: var(--ink-muted); font-size: 11.5px; font-weight: 650; white-space: nowrap; }
.tk__meta { display: flex; gap: 12px; flex-wrap: wrap; color: var(--ink-faint); font-size: 12px; font-weight: 600; }
.tk__acts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.tk__note { color: var(--ink-faint); font-size: 12px; }

/* panel */
.wf-panel { display: grid; gap: 14px; align-content: start; align-self: stretch; min-width: 0; padding: 18px 22px 28px; border-left: 1px solid var(--line); background: var(--surface); }
.wf-panel__top { display: flex; align-items: center; gap: 8px; }
.wf-panel__top .btn { margin-left: auto; }
.wf-x { width: 32px; height: 32px; background: var(--surface-2); }
.wf-panel__t { font-size: 22px; line-height: 28px; font-weight: 800; letter-spacing: -.015em; }
.wf-now { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 12px; background: var(--tone-tint); color: var(--tone-ink); font-size: 13.5px; line-height: 19px; }
.wf-now .ic { flex: none; margin-top: 2px; }
.wf-props { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; margin: 0; }
.wf-props > div { display: grid; gap: 3px; min-width: 0; }
.wf-props dt { color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; }
.wf-props dd { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 0; font-size: 13.5px; font-weight: 600; min-width: 0; }
.wf-steps { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.wf-step { display: flex; gap: 10px; align-items: center; padding: 7px 10px; border-radius: 10px; font-size: 13.5px; }
.wf-step--done { color: var(--ink-muted); }
.wf-step--done .ic { color: var(--ok); }
.wf-step--now { background: var(--running-tint); color: var(--running-ink); font-weight: 700; }
.wf-step--next { color: var(--ink-faint); }
.wf-panel__acts { display: flex; gap: 8px; flex-wrap: wrap; }
.wf-story { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; font-size: 13px; line-height: 18px; }
.wf-story li { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 8px; }
.wf-story li > span:first-child { color: var(--ink-faint); font: 600 12px/18px var(--font-mono); }
.wf-fold { border-radius: var(--radius-md); background: var(--surface-2); }
.wf-fold summary { display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: pointer; list-style: none; font-size: 14px; line-height: 20px; }
.wf-fold summary::-webkit-details-marker { display: none; }
.wf-fold summary > span { margin-left: auto; color: var(--ink-faint); font-size: 12px; }
.wf-fold[open] > summary .ic { transform: rotate(90deg); }
.wf-fold__b { padding: 2px 12px 12px; display: grid; gap: 8px; font-size: 14px; line-height: 20px; }

@media (max-width: 1180px) {
  .wf--aside { grid-template-columns: 220px minmax(0, 1fr); }
  .wf--aside > .wf-panel, .wf--aside > .as { grid-column: 2; border-left: 0; border-top: 1px solid var(--line); }
  .wf { grid-template-columns: 220px minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .wf, .wf--aside { grid-template-columns: minmax(0, 1fr); }
  .wf--aside > .wf-panel, .wf--aside > .as { grid-column: 1; }
  .wf-side { flex-direction: row; align-items: center; flex-wrap: wrap; padding: 12px 16px; border-right: 0; border-bottom: 1px solid var(--line); }
  .wf-side .wf-nav, .wf-side .wf-navh, .wf-side .wf-foot { display: none; }
  .wf-brand { padding: 0; margin-right: auto; }
  .wf-new { margin: 0; }
  .wf-new kbd { display: none; }
  .wf-main { padding: 14px 16px 24px; gap: 14px; }
  .wf-top { display: none; }
  .wf-head h1 { font-size: 28px; line-height: 34px; }
  .wf-views { gap: 16px; overflow-x: auto; }
  .wf-tools__f { flex-wrap: nowrap; overflow-x: auto; }
  .wf-props { grid-template-columns: minmax(0, 1fr); }
  .wf-panel { padding: 16px; }
  .lanes { grid-template-columns: repeat(5, minmax(260px, 80vw)) 170px; }
  .wf-tabbar { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); padding: 8px 6px 10px; border-top: 1px solid var(--line); background: var(--surface); }
  .wf-tabbar a { display: grid; justify-items: center; gap: 2px; color: var(--ink-muted); font-size: 10.5px; font-weight: 650; text-decoration: none; }
  .wf-tabbar a[aria-current="page"] { color: var(--ink); }
  .wf-tab-new .ic { width: 34px; height: 34px; padding: 8px; border-radius: 50%; background: var(--primary); color: var(--on-primary); }
}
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


def work_row(t):
    n, of = t["step"]
    label = t.get("steplabel", "step")
    return f"""<li class="wf-row">
  <div class="wf-row__m"><div class="tk__top">{ptag(t["p"])}<span class="tk__ref">{t["ref"]}</span></div>
    <b class="wf-row__t">{t["title"]}</b>
    <p class="tk__say tone-running">{sm("running")}<span>{t["say"]}</span></p>
    <div class="tk__prog">{pbar(n / of, "running", label=f"{label} {n} of {of}", h=6)}<small>{label} {n} of {of}</small></div></div>
  <div class="wf-row__n">{"".join(f"<span>{x}</span>" for x in t["meta"])}</div>
</li>"""


ACTIVITY = [
    ("8m ago", "pr", "pi opened <b>PR #529</b> for web#521, Empty state when an export is empty"),
    ("9m ago", "refused", "Refused: <b>billing#260</b> on build3, whose network proxy is down"),
    ("15m ago", "done", "sam approved <b>PR #523</b>: web#516 is ready to merge"),
    ("19m ago", "parked", "pi asked about <b>docs#88</b>: it could not tell which site"),
    ("26m ago", "parked", "pi asked about <b>api#131</b>; the council split, so it came to you"),
    ("30m ago", "failed", "2 checks failed on <b>PR #167</b>; pi is fixing them, try 1 of 3"),
    ("41m ago", "running", "pi started <b>web#520</b> from the label sam added"),
]


def activity(id_="p-wh-activity", n=7):
    rows = "".join(f'<li><span class="wf-act__t">{t}</span>{sm(g)}<span>{s}</span></li>' for t, g, s in ACTIVITY[:n])
    return wcard("What pi did", f'<ol class="wf-act">{rows}</ol><a class="link" href="#">All activity</a>', sub="today, newest first", id_=id_,
                 end=f'<span class="live live--sm" role="status"><span class="dot"></span>Live</span>')


def coming_up(id_="p-wh-next"):
    rows = [("api#163", "api", "Retry exports on HTTP 429", "in line: waits for a free machine"),
            ("api#147", "api", "Cursor pagination for /exports", "next on api&#39;s roadmap"),
            ("web#441", "web", "Empty states for exports", "next on web&#39;s roadmap")]
    li = "".join(f'<li>{ptag(p)}<span><b>{t}</b><small>{r} · {w}</small></span></li>' for r, p, t, w in rows)
    return wcard("Coming up", f"""<ul class="wf-next">{li}</ul>
  <p class="wf-goal">{sm("flag")}<span><b>Billing launch, 15 Jan.</b> 7 days of slack; api#131 is on its path.</span></p>""",
                 sub="from your roadmaps", id_=id_, end=f'<a class="link" href="#">Timeline</a>')


def system_card(id_="p-wh-system"):
    return wcard("System", f"""<p class="wf-sys tone-attention"><span class="dot"></span><span><b>1 problem.</b> build3&#39;s network proxy is down, so billing#260 could not start.</span></p>
  {meterrow("Spend today", "of $25.00", 0.6, "$15.04", "$25.00")}
  <p class="wf-sys__l">3 machines · 5 of 9 slots busy · 3 tasks in line, the longest 1h</p>""", id_=id_, end=btn("Open System", "ghost", "chev-r"))


# ---------------------------------------------------------------- WorkHome
def flow_strip(id_="p-wh-flow"):
    """The six lanes as one connected strip, left to right: where every task is now, and one line of health under it."""
    data = [("line", "3", "the longest waits 1h"), ("work", "3", "one fixes its own checks"), ("you", "4", "the first blocks the launch"),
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
  <p class="fl__h tone-attention"><span class="dot"></span><span><b>1 problem:</b> build3&#39;s network proxy is down, so billing#260 could not start.</span><span class="fl__hm">3 machines · 5 of 9 slots busy · $15.04 of $25.00 today</span><a class="link" href="#">System</a></p>
</section>"""


# The last 7 days: day, spent, pull requests merged. Home's chart and the Spend page draw the same days.
DAYS = [("Fri", 9.1, 3), ("Sat", 2.2, 0), ("Sun", 1.4, 1), ("Mon", 12.8, 5), ("Tue", 14.2, 6), ("Wed", 11.9, 4), ("Thu", 15.0, 5)]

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


def week_chart(id_="p-wh-week"):
    mx = max(m for _, _, m in DAYS)
    last = len(DAYS) - 1
    bars = "".join(f'<li title="{d}: {m} merged, ${v:.2f} spent"><span class="wk__v">{m if (m == mx or i == last) else ""}</span><span class="wk__b wk__b--{i}"></span>'
                   f'<small>{d}</small><span class="wk__s">${v:.0f}</span></li>' for i, (d, v, m) in enumerate(DAYS))
    merged, spent = sum(m for _, _, m in DAYS), sum(v for _, v, _ in DAYS)
    body = f"""<p class="wk__tot"><span><b>{merged}</b> merged</span><span><b>${spent:.2f}</b> spent</span><span><b>19</b> on pi&#39;s first push</span></p>
  <ol class="wk" aria-label="Pull requests merged by day, with what each day cost">{bars}</ol>
  <p class="wf-sys__l">Bars: pull requests merged. Under each day: what pi spent that day.</p>"""
    heights = "".join(f".wk__b--{i}{{height:{max(4, round(m / mx * 96))}px}}" for i, (_, _, m) in enumerate(DAYS))
    return wcard("Last 7 days", body, id_=id_, end='<a class="link" href="#">Spend</a>'), heights


def pinned(id_="p-wh-pins"):
    """Kept pages and files pinned to Home by a person, an agent or an always-on automation (8 at most)."""
    pins = [("decisions.html", "triage keeps it · pinned by ops", "page"), ("screenshot-after.png", "gh-4c2e, web#516 · pinned by pi", "image")]
    li = "".join(f'<li class="pin pin--{k}"><span class="pin__f" aria-hidden="true"></span><span><b>{n}</b><small>{w}</small></span><a class="link" href="#">Open</a></li>' for n, w, k in pins)
    return wcard("Pinned", f'<ul class="pins">{li}</ul>', sub="2 of 8", id_=id_, end='<a class="link" href="#">Kept pages</a>')


def home_page():
    you = "".join(you_row(t, solid=(i == 0)) for i, t in enumerate(T["you"]))
    work = "".join(work_row(t) for t in T["work"])
    week, heights = week_chart()
    left = (composer() +
            wcard("Needs you", f'<ul class="nys">{you}</ul>', sub="4, the most urgent first", id_="p-wh-you", end=f'<a class="link" href="#">All on Tasks</a>', help_="Needs you") +
            wcard("pi is working on", f'<ul class="wf-rows">{work}</ul>', sub="3", id_="p-wh-work", end=f'<a class="link" href="#">On the board</a>'))
    right = suggests() + pinned() + activity(n=5) + week + coming_up()
    inner = (head("Good afternoon, ops", "pi is working on 3 tasks. 4 need you; the first blocks the billing launch.") + flow_strip() +
             f'<div class="wf-cols"><div class="wf-stack">{left}</div><div class="wf-stack">{right}</div></div>')
    return wshell("Home", ["Home"], inner), heights


HOME_CSS = """
.fl { gap: 14px; }
.fl__row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 2px; }
.fl__s { position: relative; display: grid; gap: 2px; align-content: start; padding: 12px 14px 22px; border-radius: 12px; color: var(--ink); text-decoration: none; }
.fl__s--you { background: var(--parked-tint); }
.fl__l { display: flex; gap: 6px; align-items: center; color: var(--tone-ink); font-size: 13px; font-weight: 750; }
.fl__s b { font-size: 32px; line-height: 38px; font-weight: 800; letter-spacing: -.02em; }
.fl__s small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.fl__refs { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.fl__refs i { font-style: normal; font-family: var(--font-mono); font-size: 11.5px; padding: 1px 6px; border-radius: 6px; background: var(--surface-2); color: var(--ink-muted); }
.fl__s--you .fl__refs i { background: var(--surface); }
.fl__t { position: absolute; left: 0; right: 0; bottom: 6px; height: 6px; background: var(--tone); }
.fl__s:first-child .fl__t { border-radius: 4px 0 0 4px; }
.fl__s:last-child .fl__t { border-radius: 0 4px 4px 0; }
.fl__t::before { content: ""; position: absolute; left: 0; top: 50%; width: 12px; height: 12px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 3px var(--surface); transform: translate(-1px, -50%); }
.fl__s:first-child .fl__t::before { transform: translate(0, -50%); }
.fl__h { display: flex; gap: 8px 12px; align-items: center; flex-wrap: wrap; margin: 0; padding-top: 12px; border-top: 1px solid var(--line); font-size: 13.5px; line-height: 19px; }
.fl__h .dot { flex: none; width: 9px; height: 9px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 3px var(--tone-tint); }
.fl__hm { color: var(--ink-muted); font-size: 12.5px; }
.fl__h .link { margin-left: auto; }
.pins { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.pin { display: grid; gap: 6px; padding: 10px; border-radius: 12px; background: var(--surface-2); font-size: 13px; }
.pin small { display: block; color: var(--ink-muted); font-size: 12px; }
.pin__f { height: 64px; border-radius: 8px; box-shadow: inset 0 0 0 1.5px var(--line-strong); background: linear-gradient(180deg, transparent 55%, var(--running-tint) 55%); }
.pin--image .pin__f { background: var(--surface-3); }
.sgs { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.sg { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; padding: 12px; border-radius: 12px; background: var(--surface-2); }
.sg > .ic { margin-top: 2px; color: var(--primary); }
.sg__m { display: grid; gap: 4px; min-width: 0; }
.sg__m b { font-size: 14px; }
.sg__m p { margin: 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.sg__m small { color: var(--ink-faint); font-size: 12px; }
.sg .tk__acts { margin-top: 4px; }
.wf-card__h h2 .wf-pi { margin-right: 8px; vertical-align: 2px; }
.wk__tot { display: flex; gap: 6px 16px; flex-wrap: wrap; margin: 0; color: var(--ink-muted); font-size: 13px; }
.wk__tot b { color: var(--ink); font-size: 18px; font-weight: 800; }
.wk { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; align-items: end; margin: 0; padding: 0; list-style: none; }
.wk li { display: grid; justify-items: center; gap: 3px; }
.wk__v { min-height: 16px; color: var(--ink); font-size: 12px; font-weight: 750; }
.wk__b { width: 70%; max-width: 32px; border-radius: 4px 4px 0 0; background: var(--ok); }
.wk small { padding-top: 4px; color: var(--ink-muted); font-size: 12px; font-weight: 650; }
.wk__s { color: var(--ink-faint); font-size: 11.5px; }
.wf-cols { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 18px; align-items: start; }
.wf-stack { display: grid; gap: 18px; align-content: start; min-width: 0; }
.wf-compose { display: grid; gap: 10px; padding: 16px 18px; border-radius: var(--radius-lg); background: var(--surface); box-shadow: 0 0 0 1.5px var(--line-strong); }
.wf-compose--big { padding: 20px 22px; box-shadow: 0 0 0 2px var(--ink); }
.wf-compose__l { display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 750; }
.wf-compose__t { width: 100%; box-sizing: border-box; min-height: 52px; padding: 4px 0; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 15px; line-height: 22px; resize: vertical; outline: none; }
.wf-compose__t::placeholder { color: var(--ink-faint); }
.wf-compose__row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.wf-compose__row .btn { margin-left: auto; }
.wf-compose__hint { color: var(--ink-faint); font-size: 12.5px; }
.wf-compose__hint code, .wf-mono { font: 600 12px var(--font-mono); }
.wf-pick { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.wf-pick b { color: var(--ink); }
.wf-kept { display: grid; gap: 8px; padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); }
.wf-kept .wf-h4 { margin: 0; }
.wf-kept ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.wf-kept li { display: flex; gap: 8px; align-items: center; padding: 5px 8px; border-radius: 10px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wf-kept li .ic { flex: none; }
.wf-kept li b { margin-right: 6px; color: var(--ink); }
.wf-kept--on { background: var(--surface-2); }
.wf-chips { display: flex; gap: 8px; flex-wrap: wrap; }
.wf-chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: var(--radius-pill); background: var(--surface-2); color: var(--ink-muted); font-size: 12.5px; font-weight: 650; text-decoration: none; }
.wf-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.wf-tile { display: grid; gap: 2px; padding: 14px 16px; border-radius: var(--radius-lg); background: var(--surface); color: var(--ink); text-decoration: none; box-shadow: inset 0 3px 0 var(--tone); }
.wf-tile__l { color: var(--tone-ink); font-size: 13px; font-weight: 750; }
.wf-tile b { font-size: 34px; line-height: 40px; font-weight: 800; letter-spacing: -.02em; }
.wf-tile small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wf-rows { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.wf-row__m { display: grid; gap: 5px; min-width: 0; }
.wf-row__t { font-size: 15px; line-height: 21px; }
.wf-row__why { display: flex; gap: 10px; flex-wrap: wrap; color: var(--ink-faint); font-size: 12.5px; }
.wf-row__a { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.wf-row__n { display: grid; justify-items: end; gap: 2px; color: var(--ink-muted); font-size: 12.5px; font-weight: 650; white-space: nowrap; }
.wf-act { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wf-act li { display: grid; grid-template-columns: 58px 18px minmax(0, 1fr); gap: 6px; align-items: start; font-size: 13px; line-height: 18px; }
.wf-act__t { color: var(--ink-faint); font-size: 12px; font-weight: 600; white-space: nowrap; }
.wf-act .ic { margin-top: 1px; color: var(--ink-faint); }
.live--sm { height: 26px; padding: 0 10px; font-size: 12px; background: var(--ok-tint); }
.wf-next { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wf-next li { display: flex; gap: 10px; align-items: flex-start; }
.wf-next li > span { display: grid; gap: 1px; font-size: 13.5px; }
.wf-next .wf-ptag { flex: none; white-space: nowrap; }
.wf-next small { color: var(--ink-muted); font-size: 12px; }
.wf-goal { display: flex; gap: 8px; padding: 10px 12px; border-radius: 12px; background: var(--attention-tint); color: var(--attention-ink); font-size: 13px; line-height: 18px; }
.wf-goal .ic { flex: none; margin-top: 2px; }
.wf-sys { display: flex; gap: 8px; align-items: flex-start; font-size: 13.5px; line-height: 19px; }
.wf-sys .dot { flex: none; width: 9px; height: 9px; margin-top: 5px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 3px var(--tone-tint); }
.wf-sys__l { color: var(--ink-muted); font-size: 12.5px; }
@media (max-width: 1180px) { .wf-cols { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 1180px) { .fl__row { grid-template-columns: repeat(3, minmax(0, 1fr)); } .fl__s:nth-child(3) .fl__t { border-radius: 0 4px 4px 0; } .fl__s:nth-child(4) .fl__t { border-radius: 4px 0 0 4px; } }
@media (max-width: 760px) {
  .wf-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fl__row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wf-row { grid-template-columns: minmax(0, 1fr); }
  .wf-row__a, .wf-row__n { justify-content: flex-start; justify-items: start; }
  .wf-compose__row .btn { margin-left: 0; }
}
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
  <h3 class="wf-h3">Attempts</h3>
  <ul class="wf-att"><li>{code("gh-2f6a")}<span>asked you</span><span class="muted">15:02</span></li></ul>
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
.stts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.stts--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.stt { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 8px; padding: 12px; border-radius: 12px; background: var(--surface-2); }
.stt b { font-size: 14px; }
.stt p { margin: 2px 0 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.stt .tk__acts { margin-top: 8px; }
@media (max-width: 1180px) { .stts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) { .stts, .stts--2 { grid-template-columns: minmax(0, 1fr); } }
.wf-cols--task { grid-template-columns: minmax(0, 1fr) 360px; }
.wf-side2 { gap: 14px; }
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
@media (max-width: 1180px) { .wf-cols--task { grid-template-columns: minmax(0, 1fr); } }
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
.wf-say { color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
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
.wf-setup__s--done .wf-setup__n { background: var(--ok); color: var(--on-ok, #fff); }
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
           ("Parked", "Tasks, Needs you", "the lane, and each task&#39;s page: WorkBoard, WorkTask"),
           ("Runs", "System > Runs", "attempts, a live attempt, outcomes, zero touch: WorkRuns, WorkRunLive, WorkOutcomes, WorkZeroTouch"),
           ("Projects", "Projects", "overview, roadmap, views, knowledge, skills: WorkProject, WorkRoadmap, WorkViews, WorkKnowledge, WorkSkills"),
           ("Automation", "Automations", "in sentences, and a new one from a sentence: WorkAutomations, WorkAutomation, WorkAutomationEdit"),
           ("Fleet", "System > Fleet", "machines, and one in full: WorkFleet, WorkHost"),
           ("Spend", "System > Spend", "cost and what it delivered, models: WorkSpend, WorkModels"),
           ("Settings", "System > Settings", "general, secrets, access, what jobs hold, integrations: WorkSettings, WorkSecurity, WorkCredentials, WorkIntegrations"),
           ("Sign in, errors", "Sign in", "the one page outside the shell; a 404 keeps the sidebar: WorkSignIn"),
           ("Fleet chat", "Ask pi (Assistant)", "same powers; every write a preview: WorkAssistant")]
    nv = "".join(f'<tr><th scope="row">{a}</th><td><b>{b}</b></td><td>{c}</td></tr>' for a, b, c in nav)
    nav_card = wcard("Where every page goes", f"""<div class="wm-navs">
  <div class="wm-side"><span class="wm-side__h">Work</span><span>{sm("plus")}New task</span><span>{sm("home")}Home</span><span>{sm("issue")}Tasks</span><span>{sm("folder")}Projects</span><span>{sm("bolt")}Automations</span>
    <span class="wm-side__h">System</span><span>{sm("runs")}Runs</span><span>{sm("fleet")}Fleet</span><span>{sm("spend")}Spend</span><span>{sm("config")}Settings</span><span class="wm-side__h"></span><span>{sm("comment")}Ask pi</span></div>
  <table class="wm-tbl wm-tbl--3"><thead><tr><th scope="col">Today</th><th scope="col">Work first</th><th scope="col">What it holds</th></tr></thead><tbody>{nv}</tbody></table>
</div>
<p class="wf-say"><b>One layout.</b> Each page is replaced where it stands. There is no old view and no Simple or Full switch to go back to.</p>""", id_="p-wm-nav")
    words = [("run, job", "an attempt on a task", "Runs; a task&#39;s attempts; Under the hood"),
             ("parked, awaiting input", "Needs you", "the request itself"),
             ("trigger, resident, watch rule, dispatcher", "automation, with its kind in small type", "an automation&#39;s page"),
             ("slot, queue, waitlist, held, delayed, backoff", "In line, with why in words", "System, Fleet"),
             ("host, venue", "machine", "Fleet"),
             ("cap, reserve, hold", "limit; spent of its limit", "Spend"),
             ("fleet chat", "Assistant, opened with Ask pi", "")]
    wd = "".join(f'<tr><td>{a}</td><td><b>{b}</b></td><td>{c}</td></tr>' for a, b, c in words)
    words_card = wcard("Fewer words on the first layer", f'<table class="wm-tbl wm-tbl--3"><thead><tr><th scope="col">Today</th><th scope="col">Work first</th><th scope="col">Where the exact word stays</th></tr></thead><tbody>{wd}</tbody></table>',
                       id_="p-wm-words")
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
             f'<div class="wf-cols wf-cols--map"><div class="wf-stack">{loop}{lanes_card}{nav_card}</div><div class="wf-stack">{why_card}{rules_card}{marks_card}{words_card}</div></div>')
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
- **Where every page goes.** The sidebar, and today's sections beside their new place. One layout: each page is replaced where it stands, with no old view and no Simple or Full switch.
- **What people said.** Five reasons Home overwhelms, counted on the OverviewScreen card.
- **Six rules** the other Work first cards follow.
- **Fewer words.** Today's word, the word a person sees first, and where the exact word stays.

- **One status mark per row** (#1325): asks you, yours to decide, needs a fix, ready, or none.

**Panels.** `p-wm-loop`, `p-wm-lanes`, `p-wm-nav`, `p-wm-why`, `p-wm-rules`, `p-wm-marks`, `p-wm-words`.

**Why it works this way.** Project tools are calm because they have one object, a board, one button and a details panel. pi-dispatch has the facts for all four. It shows them as machinery first. Work first shows the work first and keeps every fact one click away.

{FIX}
""",
"WorkHome": f"""Home: what needs you, what pi is doing, what comes next, and one line of health. It replaces the Overview's ten panels.

{P}

**How a person uses it.**
- **The greeting** says the state in one sentence: 3 tasks moving, 4 need you, the first blocks the launch.
- **What should pi do next?** Write a task in a sentence and press Draft the task. pi drafts the issue in the New task dialog (WorkNewTask). The chips start from a common kind of task.
- **Where the work is**: the six lanes as one strip, joined left to right, each with its count, a line on it and up to three references (#1309). Needs you is shaded: it is the one a person moves. Each opens the board filtered to it. Under it, one line of health: the problem, if any, how busy the machines are and today's spend.
- **Needs you**, most urgent first: Blocking, then High, then the oldest. Each item is the Needs you item (WorkNeedsYou): what pi asks, quoted, and who asked; why it is yours; pi's suggestion and why; what it blocks; its spend; how long it has waited; the choices, each opening a preview. A setup problem shows here too when it stops a task, with its fix as the action. The card has one solid button: the first item's suggested answer. All on Tasks opens the Needs you view.
- **pi is working on**: each task's sentence, its step, its time and its spend against its limit.
- **pi suggests**: up to 3 changes that would save work, each with the numbers behind it and where it comes from: a drafted answer to what runs keep asking (#1314), an automation in shadow that would have started what you started by hand (#1268), a cheaper model for the same result (#1313). Each opens a preview; Not now hides it for 7 days.
- **Pinned**: kept pages and files a person, an agent or an always-on automation pinned, 8 at most; Open goes to the page (WorkKeptPage).
- **What pi did**: today's latest activity in sentences, live.
- **Last 7 days**: pull requests merged by day, with what each day cost under it, the same days Spend draws.
- **Coming up**: what is in line and what is next on the roadmaps, and the next goal date.
- **Shown less until needed** (#1325): one status mark per row, times as "8m ago", Needs you's definition behind its ?.

**Panels.** `p-wh-flow`, `p-wh-new`, `p-wh-you`, `p-wh-work`, `p-wh-suggest`, `p-wh-pins`, `p-wh-activity`, `p-wh-week`, `p-wh-next`.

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
- **Story** lists what happened, in order. The side lists the task's facts, its attempts, and Under the hood.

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
