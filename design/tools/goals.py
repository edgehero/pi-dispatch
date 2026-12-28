"""Goals that help goals: the sample and its drawing. One set of goals for the five cards that show them (gen_work24.py), so they agree.
A goal can help several others; a task belongs to one goal, and its goal is what helps several.

A goal ends in two steps (#1723): completed, once its tasks are done and its parts work, and proven, once that held for 7 days with a test
that passed. A subgoal has both as well, and a goal has each once all of its subgoals do. The marks: one check, then two."""
from pulse import ic
from progress import CHECKS, gicon
from gen_work import ptag

GST = {"ok": ("done", "ok", "Done"), "proven": ("proven", "ok", "Proven"), "done": ("done", "ok", "Completed, not proven yet"), "work": ("running", "running", "Being worked on"), "you": ("comment", "parked", "Waits for you"), "late": ("attention", "attention", "Late"), "no": ("clock", "idle", "Not started"), "line": ("hourglass", "idle", "In line")}
SOLID = {"proven": "reached", "ok": "reached"}   # the class of the full green mark kept its name, so 40 cards did not change for it
TOP = [("launch", "Billing launch", "15 Jan", "On time, 7 days of slack"), ("self", "Customers help themselves", "1 Mar", "On time, 14 days of slack")]
#       id, name, project, the goals it helps, state, its day or since when; in the order that keeps the lines of the map apart
SUBS = [("checkout", "Checkout works", "web", ("launch",), "proven", "proven since 7 Dec"), ("invoices", "Invoices are right", "billing", ("launch",), "work", "by 12 Jan"),
        ("exports", "Exports are stable", "api", ("launch", "self"), "you", "by 8 Jan"), ("signin", "Customers can sign in", "web", ("launch", "self"), "proven", "proven since 19 Oct"),
        ("schedule", "Customers can schedule an export", "api", ("self",), "no", "by 15 Jan"),
        ("answers", "Customers find the answer", "docs", ("self",), "no", "by 15 Feb")]

# A third goal, whose work is done: the goals the map draws leave it out. id, name, project, the goal, state, what it says, its tasks
DONE = [("limits", "Rate limits hold", "api", ("safe",), "done", "2 of 7 days", 3), ("webhooks", "Webhooks arrive", "api", ("safe",), "proven", "since 2 Nov", 5)]
SAFE = ("safe", "The API is safe to build on")
# when each is completed and proven: the day it was, or the day it is to be, and how many of the 7 days went by
ENDS = {"launch": ("", "by 15 Jan", "from 22 Jan", 0), "self": ("", "by 1 Mar", "from 8 Mar", 0), "exports": ("", "by 8 Jan", "from 15 Jan", 0), "schedule": ("", "by 15 Jan", "from 22 Jan", 0),
        "safe": ("done", "7 Dec", "from 14 Dec", 2), "limits": ("done", "7 Dec", "from 14 Dec", 2), "webhooks": ("proven", "26 Oct", "2 Nov", 7), "checkout": ("proven", "30 Nov", "7 Dec", 7), "signin": ("proven", "12 Oct", "19 Oct", 7),
        "invoices": ("", "by 12 Jan", "from 19 Jan", 0), "answers": ("", "by 15 Feb", "from 22 Feb", 0)}

IN_NOW = {"invoices": "1 in Now", "exports": "3 in Now", "schedule": "2 in Now", "answers": "nothing in Now"}   # what the roadmaps hold for each
# api's roadmap by goal: the lanes the Roadmap cards draw, each item in the row of its goal. (state, title)
ROAD = [("exports", "2 days of slack", [("you", "Export limit"), ("work", "Clear error for expired keys"), ("work", "Export filters")], [("you", "Rate limit docs page"), ("line", "Retry exports on HTTP 429")], []),
        ("schedule", "25 days of slack", [("no", "Keep an export schedule"), ("no", "Mail a link when it is done")], [("no", "Run the exports that are due"), ("no", "Document scheduled exports")], []),
        (None, "", [], [("no", "Cursor pagination"), ("no", "Refund events in exports")], [("no", "A read-only GraphQL API"), ("no", "Export the audit log")])]
NAME = {k: n for k, n, *_ in TOP} | {s[0]: s[1] for s in SUBS}


# What a goal is for, in one sentence of the person who made it.
WHAT = {"launch": "Customers pay for their exports, and every invoice is right.", "self": "Customers make, plan and find an export without asking us.",
        "exports": "Every export finishes or says why, also when many ask at once.", "safe": "Another team can build on the API without asking us first."}


def subs_of(goal):
    return [s for s in SUBS if goal in s[3]]


def ended(goal):
    """How many of its subgoals are proven, how many are completed (a proven one is), and how many there are."""
    m = [s[4] for s in (*SUBS, *DONE) if goal in s[3]]
    return m.count("proven"), m.count("proven") + m.count("done"), len(m)


def counted(goal):
    """The same in words. Completed is only said where it is another number."""
    p, d, n = ended(goal)
    return f"{p} of {n} proven" if p == d else f"{d} of {n} completed, {p} proven"


def gmark(state):
    glyph, tone, word = GST[state]
    return f'<i class="gl-m gl-m--{SOLID.get(state, state)} tone-{tone}" role="img" aria-label="{word}" title="{word}">{gicon(glyph)}</i>'


def gmarks(goal):
    """One mark for each subgoal: what waits for you first, then what is worked on, what has not started, what is completed, what is proven."""
    order = sorted((s for s in (*SUBS, *DONE) if goal in s[3]), key=lambda s: ("late", "you", "work", "no", "done", "proven").index(s[4]))
    return f'<span class="gl-ms">{"".join(gmark(s[4]) for s in order)}</span>'


def projects_of(goal):
    """The projects that have work for a goal: those of its subgoals, each once, in the order of the sidebar."""
    mine = {s[2] for s in subs_of(goal)}
    return "".join(ptag(p) for p in ("api", "web", "billing", "docs", "ops") if p in mine)


def goal_row(g):
    """A goal as one line, with the projects that work toward it: Home and the goals another goal helps."""
    gid, name, day, slack = g
    return f'<li><a class="gl-row" href="#"><span class="gl-row__n"><b>{name}</b><small>{day}</small></span>{gmarks(gid)}<span class="gl-row__s"><span class="gl-ps">{projects_of(gid)}</span>{slack}<span>{counted(gid)}</span></span></a></li>'


def goal_map():
    """The map: subgoals on the left, the goals they help on the right, a line for each help. On a phone it is a list, where a shared
    subgoal stands under each goal it helps and says so."""
    pitch, size = 66, 56
    h = len(SUBS) * pitch - (pitch - size)
    gh = (h - 10) / len(TOP)
    lines = []
    for r, (gid, *_ ) in enumerate(TOP):
        mine = [i for i, s in enumerate(SUBS) if gid in s[3]]
        for k, i in enumerate(mine):
            y0, y1 = i * pitch + size / 2, r * (gh + 10) + gh / 2 + (k - (len(mine) - 1) / 2) * 16
            lines.append(f'<path class="gm-l gm-l--{SOLID.get(SUBS[i][4], SUBS[i][4])}" d="M0 {y0:.0f} C 50 {y0:.0f}, 50 {y1:.0f}, 100 {y1:.0f}"/>')
    left = "".join(f'<li><a class="gm-n" href="#">{gmark(st)}<span><b>{name}</b><small>{day}{f", {IN_NOW[k]}" if k in IN_NOW else ""}</small></span>{ptag(p)}</a></li>' for k, name, p, _, st, day in SUBS)
    right = "".join(f'<li><a class="gm-g" href="#"><b>{name}</b><span class="gm-g__w">{WHAT[gid]}</span><span>{day}</span><span class="gm-g__s">{slack}</span><span>{counted(gid)}</span></a></li>' for gid, name, day, slack in TOP)
    says = " ".join(f'{name} helps {" and ".join(t[1] for t in TOP if t[0] in helps)}.' for _, name, _, helps, _, _ in SUBS)
    lists = "".join(f'<li><a class="gm-g" href="#"><b>{name}</b><span class="gm-g__w">{WHAT[gid]}</span><span>{day}</span><span class="gm-g__s">{slack}</span></a><ul>' + "".join(
        f'<li><a class="gm-n" href="#">{gmark(st)}<span><b>{sn}</b><small>{sd}{"".join(f", also helps {t[1]}" for t in TOP if t[0] in helps and t[0] != gid)}</small></span></a></li>'
        for _, sn, _, helps, st, sd in subs_of(gid)) + "</ul></li>" for gid, name, day, slack in TOP)
    return (f'<div class="gm"><ul class="gm__l">{left}</ul><svg class="gm__x" viewBox="0 0 100 {h}" height="{h}" preserveAspectRatio="none" role="img" aria-label="{says}">{"".join(lines)}</svg>'
            f'<ul class="gm__r">{right}</ul></div><ul class="gm-list">{lists}</ul>')



def proof(n):
    """The 7 days a completed goal has to hold, those that went by filled."""
    return f'<span class="pf" role="img" aria-label="{n} of 7 days without a fault">{'<i class="on"></i>' * n}{"<i></i>" * (7 - n)}</span>'


def goal_ends(goal):
    """The two steps a goal ends in, each with its day: the day it was, or the day it is to be."""
    st, done, proven, n = ENDS[goal]
    one = lambda on, glyph, word, day, x="": f'<li class="ge-1{" ge-1--on" if on else ""}"><i class="ge-m{" ge-m--2" if glyph == "proven" else ""}" aria-hidden="true">{gicon(glyph)}</i><span><b>{word}</b> {day}{x}</span></li>'
    return ('<ul class="ge">' + one(st in ("done", "proven"), "done", "Completed", done) +
            one(st == "proven", "proven", "Proven", proven, f'<small>{proof(n)}{n} of 7 days</small>' if st == "done" else "") + "</ul>")


# api's roadmap, the goals above their subgoals: the goal, what stands beside its marks, and its rows here
HERE = [("launch", '<a href="#">3 in web and billing</a>', ("exports",)), ("self", '<a href="#">Exports are stable</a> above, <a href="#">2 in web and docs</a>', ("schedule",)), ("safe", "", ("limits", "webhooks"))]


# Which goal a task is for, with the mouse on it (#1723). Every goal has a number on the page. What a person points at has gof-o and the
# number of its goal, and what stays has a gof-k for each number it stays for, so a little css does it and no script. 0 is no goal.
NO = {"exports": 1, "launch": 2, "self": 3, "schedule": 4, "safe": 5, "limits": 6, "webhooks": 7, "invoices": 8, "answers": 9, "checkout": 10, "signin": 11}
HELPS = {s[0]: s[3] for s in (*SUBS, *DONE)}


def of_goal(goal):
    return f"gof-o{NO.get(goal, 0)}"


def stays(goal, task=False):
    """A goal stays for itself, for the goals it helps, and for what helps it. A task stays for its goal and for the goals that one helps."""
    near = [goal, *HELPS.get(goal, ())] + ([] if task else [k for k, h in HELPS.items() if goal in h])
    return "gof-u " + " ".join(f"gof-k{NO.get(g, 0)}" for g in near)


def goal_tip(goal, slack=""):
    """What stands beside a task on the roadmap: its goal, its day, and what that goal helps."""
    if not goal:
        return '<span class="gtip" aria-hidden="true"><b>No goal yet</b><small>Drag it to a goal&#39;s row, or pick one in its menu.</small></span>'
    s = next(x for x in (*SUBS, *DONE) if x[0] == goal)
    names = {t[0]: t[1] for t in TOP} | {SAFE[0]: SAFE[1]}
    return f'<span class="gtip" aria-hidden="true"><b>{gmark(s[4])}{s[1]}</b><small>Completed {ENDS[goal][1]}{f", {slack}" if slack else ""}</small><small>Helps {" and ".join(names[h] for h in s[3])}</small></span>'


def road(on=()):
    """The roadmap by goal: each goal above its subgoals, the one that ends first on top. A subgoal has a row with its items in Now, Next
    and Later. Every row ends with the days it is completed and proven. A goal stays here until all of it is proven. on: a goal and a task,
    drawn as with the mouse on it."""
    item = lambda s, t, g, sl: f'<li{" class=is-on" if on and t == on[1] else ""}><a class="{of_goal(g)}" href="#">{gmark(s)}<span>{t}</span></a>{goal_tip(g, sl)}</li>'
    lanes = {k: (slack, ls) for k, slack, *ls in ROAD}
    say = {**{t[0]: t[1] for t in TOP}, SAFE[0]: SAFE[1]}
    slack = {t[0]: t[3].replace("On time, ", "") for t in TOP} | {"safe": "3 days early"}
    marks = {"launch": "you", "self": "you", "safe": "done"}
    cells = lambda ls, g, sl: "".join(f'<div class="rg-c rg-c--{k.lower()}{"" if x else " rg-c--0"}"><span class="rg-l">{k}</span><ul>{"".join(item(*i, g, sl) for i in x)}</ul></div>' for k, x in zip(("Now", "Next", "Later"), ls))
    out = ['<div class="rg-r rg-r--h" aria-hidden="true"><span></span><span><b>Now</b> 5 of 5</span><span><b>Next</b></span><span><b>Later</b></span><span><b>When</b></span></div>']
    for gid, more, mine in HERE:
        rows = []
        for k in mine:
            s = next(x for x in (*SUBS, *DONE) if x[0] == k)
            sl, ls = lanes.get(k, ("", None))
            mid = cells(ls, k, sl) if ls else f'<div class="rg-c rg-c--all"><a href="#">{s[6]} tasks done</a></div>'
            rows.append(f'<div class="rg-r {stays(k)}"><div class="rg-g"><a class="{of_goal(k)}" href="#">{gmark(s[4])}<b>{s[1]}</b></a>{f"<small>{sl}</small>" if sl else ""}</div>{mid}{goal_ends(k)}</div>')
        out.append(f'<section class="rg-t" aria-label="{say[gid]}"><div class="rg-h1 {stays(gid)}"><div class="rg-n"><a class="{of_goal(gid)}" href="#">{gmark(marks[gid])}<b>{say[gid]}</b></a><small>{slack[gid]}</small></div>'
                   f'<div class="rg-m">{gmarks(gid)}<span>{counted(gid)}</span>{f"<span>{more}</span>" if more else ""}</div>{goal_ends(gid)}</div>{"".join(rows)}</section>')
    out.append(f'<section class="rg-t" aria-label="No goal"><div class="rg-r {stays(None, True)}"><div class="rg-g"><b>No goal</b></div>{cells(lanes[None][1], None, "")}<span></span></div></section>')
    return f'<div class="rg gof{f" gof--{NO.get(on[0], 0)}" if on else ""}">{"".join(out)}</div><a class="cl-more" href="#">2 proven goals</a>'


def track(started, goal, left, after="7 days without a fault"):
    """A goal from its start to its proof, as three steps with their days. The strip on top of its page."""
    st, done, proven, n = ENDS[goal]
    step = lambda on, glyph, word, day, say, now=False: (f'<li class="gk-s{" gk-s--on" if on else ""}{" gk-s--now" if now else ""}"><i class="ge-m{" ge-m--2" if glyph == "proven" else ""}" aria-hidden="true">{gicon(glyph)}</i>'
                                                         f'<span><b>{word}</b> {day}<small>{say}</small></span></li>')
    return ('<section class="wf-card gk" id="p-goal-track" data-panel aria-label="From its start to its proof"><ol>' + step(True, "flag", "Started", started, "") + step(st in ("done", "proven"), "done", "Completed", done, left, not st) +
            step(st == "proven", "proven", "Proven", proven, f"{proof(n)}{n} of 7 days" if st == "done" else after, st == "done") + "</ol></section>")


def effects(rows):
    """What a move does to the goals: each goal's slack before and after."""
    return '<ul class="ef">' + "".join(f'<li><span>{n}</span><span>{a}</span>{ic("chev-r", "ic ic--sm")}<b class="tone-{t}">{b}</b></li>' for n, a, b, t in rows) + "</ul>"


GOALS_CSS = """
.rg { display: grid; gap: 10px; } .rg-r { display: grid; grid-template-columns: 220px repeat(3, minmax(0, 1fr)); gap: 10px; }
.rg-r--h { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rg-r--h b { color: var(--ink); font-size: 14.5px; margin-right: 4px; } .rg-r--h > span { padding-left: 12px; }
.rg-g { display: grid; gap: 3px; align-content: start; padding: 12px 8px 12px 0; } .rg-g > a { color: var(--ink); text-decoration: none; } .rg-g b { font-size: 15px; line-height: 20px; } .rg-g small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.rg-h a { display: block; color: var(--ink-muted); }
.rg-c { padding: 10px 12px; border-radius: 14px; background: var(--surface-2); } .rg-c--0 { background: none; border: 1px dashed var(--line); }
.rg-c ul, .ef { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; } .rg-c a { display: flex; align-items: flex-start; gap: 9px; color: var(--ink); font-size: 13.5px; line-height: 20px; font-weight: 600; text-decoration: none; }
.rg-c .gl-m { width: 20px; height: 20px; border-radius: 6px; } .rg-c .gl-m--no, .rg-c .gl-m--line { background: var(--surface); } .rg-l { display: none; }
.gl-m--line { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.ef li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 8px; align-items: center; font-size: 14px; line-height: 20px; } .ef .ic { color: var(--ink-faint); } .ef li > span:nth-child(2) { color: var(--ink-muted); } .ef b { color: var(--tone-ink); }
.gl-m { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 8px; color: var(--tone-ink); background: var(--tone-tint); }
.gl-m--reached, .gl-m--you { background: var(--tone); color: var(--on-tone); }
.gl-m--no { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.gl-ms { display: inline-flex; gap: 4px; }
.gl-rows, .gm ul, .gm-list, .gm-list ul { margin: 0; padding: 0; list-style: none; }
.gl-rows > li + li { border-top: 1px solid var(--line); }
.gl-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; align-items: center; padding: 14px 0; color: var(--ink); text-decoration: none; }
.gl-rows > li:first-child .gl-row { padding-top: 4px; } .gl-rows > li:last-child .gl-row { padding-bottom: 4px; }
.gl-row__n { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 15px; line-height: 21px; }
.gl-row__n small, .gl-row__s { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.gl-row__s { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; } .gl-ps { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.gm { display: grid; grid-template-columns: minmax(0, 5fr) minmax(60px, 2fr) minmax(0, 4fr); }
.gm__l, .gm__r { display: grid; gap: 10px; }
.gm__r { grid-auto-rows: 1fr; }
.gm__x { display: block; width: 100%; overflow: visible; }
.gm-l { fill: none; stroke: var(--ink-faint); stroke-width: 2; vector-effect: non-scaling-stroke; }
.gm-l--reached { stroke: var(--ok); } .gm-l--work { stroke: var(--running); } .gm-l--you { stroke: var(--parked); stroke-width: 3; } .gm-l--no { stroke-dasharray: 4 5; }
.gm-n, .gm-g { color: var(--ink); text-decoration: none; }
.gm-n { display: flex; align-items: center; gap: 12px; box-sizing: border-box; height: 56px; padding: 0 14px; border-radius: 14px; background: var(--surface-2); font-size: 14.5px; line-height: 20px; }
.gm-n > span:nth-child(2) { display: grid; flex: 1; min-width: 0; }
.gm-n small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.gm-g { display: grid; align-content: center; gap: 2px; box-sizing: border-box; height: 100%; padding: 14px 20px; border-radius: 18px; box-shadow: inset 0 0 0 1.5px var(--line); font-size: 13.5px; line-height: 19px; }
.gm-g b { font-size: 18px; line-height: 25px; font-weight: 750; }
.gm-g span { color: var(--ink-muted); } .gm-g .gm-g__s { color: var(--ok-ink); font-weight: 600; }
.gm-list { display: none; }
@media (max-width: 760px) {
  .gm { display: none; }
  .rg-r--h { display: none; } .rg { gap: 18px; } .rg-r { grid-template-columns: minmax(0, 1fr); gap: 8px; } .rg-g { padding: 0; } .rg-c--0 { display: none; } .rg-l { display: block; margin-bottom: 6px; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 650; }
  .gm-list { display: grid; gap: 20px; } .gm-list > li { display: grid; gap: 10px; } .gm-list ul { display: grid; gap: 8px; }
  .gm-list .gm-g { height: auto; } .gm-list .gm-n { height: auto; min-height: 56px; padding: 9px 14px; }
}
"""

# The rest steps back while a person points at a task or a goal, or has it under the keyboard. It is seen at once and read after a moment.
HOVER_CSS = """
.gof-u { transition: opacity .12s; } """ + " ".join(f".gof:has(.gof-o{i}:is(:hover, :focus-visible)) .gof-u:not(.gof-k{i}), .gof--{i} .gof-u:not(.gof-k{i}) {{ opacity: .26; }}" for i in range(25)) + """
.gtip { position: absolute; z-index: 5; left: 0; top: calc(100% + 6px); display: grid; gap: 3px; box-sizing: border-box; width: 272px; padding: 12px 14px; border-radius: 14px; background: var(--surface); box-shadow: 0 0 0 1px var(--line-strong), 0 10px 26px rgb(0 0 0 / .18); font-size: 14px; line-height: 19px; visibility: hidden; opacity: 0; transition: opacity .12s, visibility .12s; pointer-events: none; }
.gtip b { display: flex; align-items: flex-start; gap: 8px; } .gtip small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .rg-c { position: relative; }
.rg-c li:is(:has(> a:hover), :has(> a:focus-visible), .is-on) > .gtip { visibility: visible; opacity: 1; transition-delay: .25s; } .rg-c li:is(:has(> a:hover), :has(> a:focus-visible), .is-on) > a > span { text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 760px), (hover: none) { .gof .gof-u.gof-u { opacity: 1; } .gof .gtip { display: none; } } @media (prefers-reduced-motion: reduce) { .gof-u, .gtip { transition: none; } }
"""

# only for the cards that draw the two steps: the three goal pages, the Roadmap, Home and a project
ENDS_CSS = """
.pf { display: inline-flex; gap: 2px; margin-right: 7px; vertical-align: 1px; } .pf i { width: 9px; height: 7px; border-radius: 2px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line-strong); } .pf i.on { background: var(--ok); box-shadow: none; }
.ge { display: grid; gap: 7px; align-content: start; margin: 0; padding: 10px 0; list-style: none; } .ge-1 { display: flex; align-items: flex-start; gap: 8px; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ge-1 b { color: var(--ink); font-weight: 600; } .ge-1 small { display: block; font-size: 12px; line-height: 17px; }
.ge-m { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 6px; color: var(--ink-faint); box-shadow: inset 0 0 0 1px var(--line-strong); } .ge-m .ic { width: 12px; height: 12px; } .ge-1--on .ge-m { box-shadow: none; background: var(--ok-tint); color: var(--ok-ink); } .ge-1--on .ge-m--2 { background: var(--ok); color: var(--on-ok, var(--surface)); }
.gk.gk.gk { padding: 18px 24px; } .gk ol { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; padding: 0; list-style: none; } .gk-s { position: relative; display: grid; align-content: start; gap: 7px; color: var(--ink-muted); font-size: 14px; line-height: 20px; } .gk-s b { color: var(--ink); font-weight: 700; } .gk-s small { display: block; font-size: 12.5px; line-height: 18px; }
.gk-s:not(:last-child)::after { content: ""; position: absolute; left: 34px; right: 8px; top: 12px; height: 3px; border-radius: 2px; background: var(--line); } .gk-s--on:not(:last-child)::after { background: var(--ok); } .gk-s--on:has(+ .gk-s--now)::after { background: var(--running); }
.gk-s .ge-m { width: 26px; height: 26px; border-radius: 9px; } .gk-s .ge-m .ic { width: 15px; height: 15px; } .gk-s--on .ge-m { box-shadow: none; background: var(--ok-tint); color: var(--ok-ink); } .gk-s--on .ge-m--2 { background: var(--ok); color: var(--on-ok, var(--surface)); } .gk-s:first-child .ge-m { background: var(--surface-2); color: var(--ink); } .gk-s--now .ge-m { box-shadow: inset 0 0 0 2px var(--running); color: var(--running-ink); }
.rg-t { display: grid; gap: 10px; } .rg-t + .rg-t { padding-top: 14px; border-top: 1px solid var(--line); }
.rg .rg-r, .rg-h1 { display: grid; grid-template-columns: 196px repeat(3, minmax(0, 1fr)) 178px; gap: 10px; } .rg-m { grid-column: 2 / 5; display: flex; flex-wrap: wrap; align-items: center; align-content: center; gap: 4px 14px; padding-left: 12px; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rg-m a { color: var(--ink-muted); }
.rg-n { display: grid; gap: 2px; align-content: center; } .rg-n > a, .rg .rg-g > a { display: flex; align-items: flex-start; gap: 9px; color: var(--ink); text-decoration: none; } .rg-n b { font-size: 16px; line-height: 21px; font-weight: 750; } .rg-n .gl-m, .rg-g .gl-m { width: 21px; height: 21px; border-radius: 7px; } .rg-n small, .rg .rg-g small { padding-left: 30px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.rg .rg-g { padding: 10px 0; } .rg-h1 ~ .rg-r .rg-g { padding-left: 16px; } .rg-g b { font-weight: 600; font-size: 14.5px; } .rg-c--all { grid-column: span 3; background: none; } .rg .rg-c--all a { display: inline; color: var(--ink-muted); font-weight: 500; text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 760px) { .gk.gk.gk { padding: 11px 18px; } .gk ol { grid-template-columns: minmax(0, 1fr); gap: 8px; } .gk-s { grid-template-columns: 26px minmax(0, 1fr); gap: 12px; } .gk-s:last-child:not(.gk-s--now) small { display: none; } .gk-s:not(:last-child)::after { left: 12px; right: auto; top: 30px; bottom: -10px; width: 3px; height: auto; } .rg .rg-r, .rg-h1 { grid-template-columns: minmax(0, 1fr); gap: 8px; } .rg-m { grid-column: 1; padding-left: 0; } .rg-c--all { grid-column: 1; padding: 0 0 0 30px; } .rg .rg-r--h { display: none; } .ge { grid-template-columns: max-content max-content; justify-content: space-between; gap: 6px 10px; padding: 0; } .ge-1 { gap: 6px; font-size: 12.5px; } .ge .pf { margin-right: 5px; } .ge .pf i { width: 7px; } .rg .rg-g { padding: 6px 0 0; } .rg-h1 ~ .rg-r .rg-g { padding-left: 0; } .rg-h1 ~ .rg-r { margin-left: 14px; } }
"""
