"""Goals over time (#1674): many goals with their subgoals as rows, and what happened to each and when. The owner asked for it on 27 Dec:
a map says how goals hang together, and with fourteen of them it is a knot; it never said what happened.

A row is a goal. Its bar is its life: what state it was in from day to day, then dashed to its own day, or to the day it is proven. A mark on it is a thing that
happened. The list under it says the same in words, the newest first. One set of events feeds both, so they agree."""
from datetime import date
from pulse import ic
from gen_work import ptag, sm
from goals import SOLID, gicon, gmark

T0, NOW, T1 = date(2026, 10, 5), date(2026, 12, 9), date(2027, 3, 6)
D = lambda m, d: date(2027 if m < 6 else 2026, m, d)
X = lambda d: (d - T0).days / (T1 - T0).days * 100

# level, name, projects, state, day, says at the right, tone, life [(from, state)], marks [(day, kind)], subgoals (n, open)
GOALS = [
    (0, "Billing launch", ("api", "web", "billing"), "you", D(1, 15), "7 days of slack", "", [(D(10, 5), "work"), (D(12, 9), "you")], [(D(10, 19), "proven"), (D(11, 17), "back"), (D(12, 4), "moved"), (D(12, 7), "proven")], (4, True)),
    (1, "Exports are stable", ("api",), "you", D(1, 8), "2 days of slack", "", [(D(10, 26), "work"), (D(12, 9), "you")], [(D(12, 4), "moved")], None),
    (1, "Invoices are right", ("billing",), "work", D(1, 12), "3 days of slack", "", [(D(11, 9), "work")], [], (1, True)),
    (2, "Every invoice has its VAT", ("billing",), "work", D(1, 5), "4 days of slack", "", [(D(11, 30), "work")], [], None),
    (1, "Checkout works", ("web",), "proven", None, "since 7 Dec", "", [(D(10, 12), "work"), (D(11, 2), "done"), (D(11, 9), "proven"), (D(11, 17), "late"), (D(11, 24), "work"), (D(11, 30), "done"), (D(12, 7), "proven")], [(D(11, 2), "done"), (D(11, 9), "proven"), (D(11, 17), "back"), (D(11, 30), "done"), (D(12, 7), "proven")], None),
    (1, "Customers can sign in", ("web",), "proven", None, "since 19 Oct", "", [(D(10, 5), "work"), (D(10, 12), "done"), (D(10, 19), "proven")], [(D(10, 12), "done"), (D(10, 19), "proven")], None),
    (0, "Pages load in a second", ("web",), "late", D(12, 20), "3 days late", "attention", [(D(11, 2), "work"), (D(12, 8), "late")], [(D(11, 23), "moved"), (D(12, 8), "back")], (2, False)),
    (0, "A machine can fail", ("ops", "docs"), "you", D(2, 1), "20 days of slack", "", [(D(10, 19), "work"), (D(12, 9), "you")], [(D(11, 28), "proven")], (3, False)),
    (0, "The shop sells abroad", ("shop",), "work", D(2, 15), "9 days of slack", "", [(D(11, 16), "work")], [(D(12, 1), "done")], (5, False)),
    (0, "Customers help themselves", ("api", "web", "docs"), "you", D(3, 1), "14 days of slack", "", [(D(10, 5), "work"), (D(12, 9), "you")], [(D(10, 19), "proven")], (4, False)),
    (0, "The API is safe to build on", ("api",), "done", D(12, 14), "2 of 7 days", "", [(D(10, 12), "work"), (D(12, 7), "done")], [(D(11, 2), "proven"), (D(12, 7), "done")], (2, True)),
    (1, "Rate limits hold", ("api",), "done", D(12, 14), "2 of 7 days", "", [(D(11, 2), "work"), (D(12, 7), "done")], [(D(12, 7), "done")], None),
    (1, "Webhooks arrive", ("api",), "proven", None, "since 2 Nov", "", [(D(10, 12), "work"), (D(10, 26), "done"), (D(11, 2), "proven")], [(D(10, 26), "done"), (D(11, 2), "proven")], None),
]
KIND = {"done": ("done", "ok", "completed"), "proven": ("proven", "ok", "proven"), "moved": ("clock", "idle", "its day moved"), "back": ("failed", "failed", "it went back, or got late"), "you": ("comment", "parked", "it waited for you"), "made": ("plus", "idle", "it was made"), "work": ("running", "running", "it is worked on")}


def ev(kind, at, title=""):
    """A mark on a goal's bar, in the middle of its row."""
    path = {"done": "M-3.4 .2l2.3 2.4 4.4-4.8", "proven": "M-4.6 .3l2 2.1 3.7-4.2M-.4 2l.4.4 4.6-5.2", "back": "M-2.6-2.6l5.2 5.2M2.6-2.6l-5.2 5.2", "moved": "M-2.8 0h5M.4-2.4l2.4 2.4-2.4 2.4", "you": "M0-3.4v3.6M0 3v.2", "made": "M0-3v6M-3 0h6"}[kind]
    return f'<svg x="{at:.2f}%" y="16" overflow="visible"><g class="gt-e gt-e--{SOLID.get(kind, kind)}"><title>{title or KIND[kind][2]}</title><circle r="7.5"/><path d="{path}"/></g></svg>'


def life(row):
    """What a goal was from day to day until now, then dashed until its own day."""
    _, name, _, state, day, *_, spans, marks, _ = row
    out = "".join(f'<line class="gt-m" x1="{X(D(m, 1)):.2f}%" x2="{X(D(m, 1)):.2f}%" y1="0" y2="32"/>' for m in (11, 12, 1, 2, 3))
    edge = [s for s, _ in spans[1:]] + [NOW]
    out += "".join(f'<rect class="gt-b gt-b--{SOLID.get(k, k)}" x="{X(a):.2f}%" y="11" width="{max(X(b) - X(a), 1.4):.2f}%" height="10" rx="5"/>' for (a, k), b in zip(spans, edge))
    if day and state == "done":
        out += f'<rect class="gt-d gt-d--ok" x="{X(NOW):.2f}%" y="11.5" width="{X(day) - X(NOW):.2f}%" height="9" rx="4.5"/>'
    elif day and state != "proven":
        out += f'<rect class="gt-d" x="{X(NOW):.2f}%" y="11.5" width="{X(day) - X(NOW):.2f}%" height="9" rx="4.5"/><rect class="gt-f{" gt-f--late" if state == "late" else ""}" x="{X(day):.2f}%" y="6" width="3" height="20" rx="1.5"/>'
    out += f'<line class="gt-n" x1="{X(NOW):.2f}%" x2="{X(NOW):.2f}%" y1="0" y2="32"/>' + "".join(ev(k, X(d)) for d, k in marks)
    word = {"work": "worked on", "you": "waits for you", "late": "late", "done": "completed", "proven": "proven"}
    says = ", ".join(f"{word[k]} from {a.day} {a:%b}" for a, k in spans) + (f", {'proven from' if state == 'done' else 'its day is'} {day.day} {day:%b}" if day else "")
    return f'<svg class="gt-x" height="32" role="img" aria-label="{name}: {says}">{out}</svg>'


def goal_time(rows=GOALS, head=True, base=0):
    li = "".join(f'<li class="gt-r gt-r--{lv - base}"><a class="gt-a" href="#">' + (f'<span class="gt-k" aria-hidden="true">{ic("chev" if n[1] else "chev-r", "ic ic--sm")}</span>' if n else '<span class="gt-k"></span>') +
                 f'{gmark(st)}<span class="gt-t"><b>{name}</b><small>{"".join(ptag(p) for p in ps)}{f"<span>{n[0]} subgoal{chr(115) if n[0] > 1 else str()}</span>" if n and not n[1] else ""}</small></span></a>{life(r)}<span class="gt-s{f" tone-{tone}" if tone else ""}">{"<b>Completed</b>" if st == "done" else "<b>Proven</b>" if st == "proven" else f"<b>{day.day} {day:%b}</b>" if day else ""}{says}</span></li>'
                 for r in rows for lv, name, ps, st, day, says, tone, _, _, n in [r])
    axis = '<svg class="gt-x" height="20" aria-hidden="true">' + "".join(f'<text x="{X(D(m, 1)) + .6:.2f}%" y="13">{t}</text>' for m, t in ((11, "Nov"), (12, "Dec"), (1, "Jan"), (2, "Feb"), (3, "Mar"))) + f'<text x=".2%" y="13">Oct</text></svg>'
    key = '<p class="gt-key">' + "".join(f'<span><svg width="16" height="16" aria-hidden="true"><svg x="8" y="8" overflow="visible">{ev(k, 0).split(">", 1)[1].rsplit("</svg>", 1)[0]}</svg></svg>{t}</span>' for k, t in (("done", "completed"), ("proven", "proven"), ("moved", "its day moved"), ("back", "it went back"))) + '<span><i class="gt-kd"></i>its day</span><span><i class="gt-kn"></i>today</span></p>'
    return f'<ul class="gt">{f"<li class=gt-h aria-hidden=true><span></span>{axis}<span></span></li>" if head else ""}{li}</ul>{key if head else ""}'


def happened(rows):
    """What happened, the newest first: when, what, and what it did to a goal. rows: day or time, kind, title, text, effect"""
    return '<ul class="ha">' + "".join(f'<li><a href="#"><time>{t}</time><i class="gl-m gl-m--ev tone-{KIND[k][1]}" role="img" aria-label="{KIND[k][2]}">{gicon(KIND[k][0])}</i><span><b>{a}</b>{f"<small>{b}</small>" if b else ""}</span>{f"<em>{c}</em>" if c else ""}</a></li>' for t, k, a, b, c in rows) + "</ul>"


EVENTS = [
    ("15:13", "you", "Exports are stable waits for you", "Per API key or per account?", ""), ("14:49", "back", "Pages load in a second is late", "Cache the export list failed twice", "from 1 day early"),
    ("7 Dec", "proven", "Checkout works is proven", "3 tests passed in its 7 days", "Billing launch: 2 of 4"),
    ("7 Dec", "done", "Rate limits hold is completed", "", "proven from 14 Dec"), ("4 Dec", "moved", "sam moved Exports are stable", "from 5 to 8 Jan", "Billing launch: 10 to 7 days"),
]
# the slack of one goal from the day it was made: (day, days of slack, what happened)
SLACK = [(D(10, 5), 24, ""), (D(10, 26), 21, ""), (D(11, 17), 12, ""), (D(11, 30), 5, ""), (D(12, 4), 8, ""), (D(12, 9), 2, "")]
EXPORTS = [
    ("15:13", "you", "pi asked: per API key or per account?", "2 tasks wait behind it", "8 to 2 days"), ("4 Dec", "moved", "sam moved its day from 5 to 8 Jan", "", "5 to 8 days"),
    ("30 Nov", "back", "Export filters came back from review", "a test failed on large exports", "12 to 5 days"), ("17 Nov", "moved", "Export filters took longer than planned", "", "21 to 12 days"),
    ("26 Oct", "work", "The first task started", "Export filters", "24 to 21 days"), ("5 Oct", "made", "ops made this goal", "for Billing launch", "24 days"),
]


def slack_line(rows=SLACK):
    """How much room a goal had, from the day it was made. A step down is where it lost time."""
    a, b = rows[0][0], date(2027, 1, 8)
    x, most = lambda d: (d - a).days / (b - a).days * 100, 26
    y = lambda v: 92 - v / most * 78
    out = f'<line class="gt-m" x1="0" x2="100%" y1="92" y2="92"/>'
    for (d, v, _), nxt in zip(rows, [r[0] for r in rows[1:]] + [None]):
        end = x(nxt) if nxt else x(d) + 1.2
        out += f'<rect class="sk-b{" sk-b--low" if v < 5 else ""}" x="{x(d):.2f}%" y="{y(v):.1f}" width="{max(end - x(d) - .35, .8):.2f}%" height="{92 - y(v):.1f}" rx="3"/><text class="sk-t" x="{x(d) + .8:.2f}%" y="{y(v) - 6:.1f}">{v}</text>'
    out += "".join(f'<text class="sk-a" x="{x(d):.2f}%" y="108"{" text-anchor=end" if t == "8 Jan" else ""}>{t}</text>' for d, t in ((a, "5 Oct"), (D(11, 2), "2 Nov"), (NOW, "today"), (b, "8 Jan")))
    return f'<svg class="gt-x sk" height="112" role="img" aria-label="Days of slack: {", ".join(f"{v} from {d.day} {d:%b}" for d, v, _ in rows)}">{out}</svg>'


TIME_CSS = """
.gl-2--in.gl-2--in { gap: 40px; align-items: center; } .gl-2 { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 18px; align-items: start; } .gl-2 > .wf-stack { display: grid; gap: 18px; } .sk-l { margin: 0 0 4px; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .sk { margin-bottom: 6px; } @media (max-width: 760px) { #p-wgp-story .ha li:nth-child(n + 4) { display: none; } .gl-2, .gl-2 > .wf-stack { grid-template-columns: minmax(0, 1fr); gap: 12px; } }
.gt, .ha { margin: 0; padding: 0; list-style: none; } .gt > li { display: grid; grid-template-columns: 330px minmax(0, 1fr) 128px; gap: 18px; align-items: center; } .gt-r { border-top: 1px solid var(--line); min-height: 52px; } .gt-h + .gt-r { border-top: 0; } .gt-r--1, .gt-r--2 { border-top: 0; min-height: 44px; }
.gt-a { display: flex; align-items: center; gap: 10px; min-width: 0; color: var(--ink); text-decoration: none; } .gt-r--1 .gt-a { padding-left: 30px; } .gt-r--2 .gt-a { padding-left: 60px; } .gt-k { flex: none; display: inline-flex; width: 16px; color: var(--ink-muted); } .gt-t { display: grid; gap: 2px; min-width: 0; font-size: 14.5px; line-height: 19px; } .gt-r--0 .gt-t b { font-size: 15.5px; } .gt-r--1 .gt-t b, .gt-r--2 .gt-t b { font-weight: 600; font-size: 14px; } .gt-t small { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .gt-r--1 .gl-m, .gt-r--2 .gl-m { width: 20px; height: 20px; border-radius: 6px; } .gt-a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.gt-r--1 .gt-t, .gt-r--2 .gt-t { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.gt-x { display: block; width: 100%; overflow: visible; } .gt-x text { fill: var(--ink-muted); font-size: 12.5px; } .gt-m { stroke: var(--line); stroke-width: 1; } .gt-n { stroke: var(--running); stroke-width: 2; } .gt-b--work { fill: var(--running); opacity: .55; } .gt-b--you { fill: var(--parked); } .gt-b--late { fill: var(--failed); } .gt-b--reached { fill: var(--ok); } .gt-b--done { fill: var(--ok); opacity: .45; } .gt-d--ok.gt-d--ok { stroke: var(--ok); } .gt-d { fill: none; stroke: var(--line-strong); stroke-width: 1.2; stroke-dasharray: 4 4; } .gt-f { fill: var(--ink); } .gt-f--late { fill: var(--failed); }
.gt-e circle { fill: var(--surface); stroke: var(--ink-muted); stroke-width: 1.6; } .gt-e path { fill: none; stroke: var(--ink); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; } .gt-e--reached circle { fill: var(--ok); stroke: var(--surface); } .gt-e--reached path { stroke: var(--on-ok, var(--surface)); stroke-width: 1.4; } .gt-e--done circle { fill: var(--ok-tint); stroke: var(--ok); } .gt-e--done path { stroke: var(--ok-ink); } .gt-e--back circle { fill: var(--failed); stroke: var(--surface); } .gt-e--back path { stroke: var(--surface); } .gt-e--you circle { fill: var(--parked); stroke: var(--surface); } .gt-e--you path { stroke: var(--surface); }
.gt-s { display: grid; justify-items: end; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; text-align: right; } .gt-s b { color: var(--ink); font-size: 14px; line-height: 18px; } .gt-s.tone-attention { color: var(--failed-ink, var(--attention-ink)); font-weight: 650; }
.gt-key { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .gt-key > span { display: inline-flex; align-items: center; gap: 6px; } .gt-key svg { overflow: visible; } .gt-kd { width: 3px; height: 14px; border-radius: 2px; background: var(--ink); } .gt-kn { width: 2px; height: 14px; background: var(--running); }
.gl-pick + .ha { margin-top: 8px; } .gl-pick .chip { border: 0; } .flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; } .ha a { position: relative; display: grid; grid-template-columns: 48px 24px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 8px 20px 8px 0; color: var(--ink); text-decoration: none; font-size: 14px; line-height: 19px; } .ha li + li { border-top: 1px solid var(--line); } .ha time { color: var(--ink-muted); font-size: 12.5px; font-variant-numeric: tabular-nums; } .ha small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ha em { max-width: 200px; color: var(--ink-muted); font-size: 13px; line-height: 17px; font-style: normal; text-align: right; } .ha b { font-weight: 600; }
.ha a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); } .gl-m--ev { background: var(--tone-tint); color: var(--tone-ink); }
.sk-b { fill: var(--running); opacity: .5; } .sk-b--low { fill: var(--parked); opacity: 1; } .gt-x .sk-t { fill: var(--ink); font-size: 13px; font-weight: 700; } .gt-x .sk-a { font-size: 12px; }
@media (max-width: 760px) { .gt > li { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 10px 0; } .gt > .gt-h { display: none; } .gt-r > .gt-x { grid-column: 1 / -1; grid-row: 2; } .gt-r--1, .gt-r--2 { padding: 4px 0; } .gt-r--1 .gt-a { padding-left: 16px; } .gt-r--2 .gt-a { padding-left: 32px; } .gt-r--1 .gt-t small, .gt-r--2 .gt-t small { display: none; } .ha a { grid-template-columns: 24px minmax(0, 1fr); gap: 2px 12px; } .ha time { grid-column: 2; grid-row: 1; } .ha i { grid-row: 1 / span 3; align-self: start; margin-top: 2px; } .ha em { grid-column: 2; grid-row: 1; justify-self: end; max-width: none; font-size: 12.5px; } .ha a > span { grid-column: 2; } }
"""
