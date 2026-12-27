"""Goals that help goals: the sample and its drawing. One set of goals for the five cards that show them (gen_work24.py), so they agree.
A goal can help several others; a task belongs to one goal, and its goal is what helps several."""
from pulse import ic
from gen_work import ptag

GST = {"reached": ("done", "ok", "Reached"), "work": ("running", "running", "Being worked on"), "you": ("comment", "parked", "Waits for you"), "late": ("attention", "attention", "Late"), "no": ("clock", "idle", "Not started"), "line": ("hourglass", "idle", "In line")}
TOP = [("launch", "Billing launch", "15 Jan", "On time, 7 days of slack"), ("self", "Customers help themselves", "1 Mar", "On time, 14 days of slack")]
#       id, name, project, the goals it helps, state, its day or since when; in the order that keeps the lines of the map apart
SUBS = [("checkout", "Checkout works", "web", ("launch",), "reached", "since 7 Dec"), ("invoices", "Invoices are right", "billing", ("launch",), "work", "by 12 Jan"),
        ("exports", "Exports are stable", "api", ("launch", "self"), "you", "by 8 Jan"), ("signin", "Customers can sign in", "web", ("launch", "self"), "reached", "since 19 Oct"),
        ("schedule", "Customers can schedule an export", "api", ("self",), "no", "by 15 Jan"),
        ("answers", "Customers find the answer", "docs", ("self",), "no", "by 15 Feb")]

IN_NOW = {"invoices": "1 in Now", "exports": "3 in Now", "schedule": "2 in Now", "answers": "nothing in Now"}   # what the roadmaps hold for each
# api's roadmap by goal: the lanes the Roadmap cards draw, each item in the row of its goal. (state, title)
ROAD = [("exports", "2 days of slack", [("you", "Export limit"), ("work", "Clear error for expired keys"), ("work", "Export filters")], [("you", "Rate limit docs page"), ("line", "Retry exports on HTTP 429")], []),
        ("schedule", "25 days of slack", [("no", "Keep an export schedule"), ("no", "Mail a link when it is done")], [("no", "Run the exports that are due"), ("no", "Document scheduled exports")], []),
        (None, "", [], [("no", "Cursor pagination"), ("no", "Refund events in exports")], [("no", "A read-only GraphQL API"), ("no", "Export the audit log")])]
NAME = {k: n for k, n, *_ in TOP} | {s[0]: s[1] for s in SUBS}


# What a goal is for, in one sentence of the person who made it.
WHAT = {"launch": "Customers pay for their exports, and every invoice is right.", "self": "Customers make, plan and find an export without asking us.",
        "exports": "Every export finishes or says why, also when many ask at once."}


def subs_of(goal):
    return [s for s in SUBS if goal in s[3]]


def reached(goal):
    m = subs_of(goal)
    return sum(1 for s in m if s[4] == "reached"), len(m)


def gmark(state):
    glyph, tone, word = GST[state]
    return f'<i class="gl-m gl-m--{state} tone-{tone}" role="img" aria-label="{word}" title="{word}">{ic(glyph, "ic ic--sm")}</i>'


def gmarks(goal):
    """One mark for each subgoal: what waits for you first, then what is worked on, what has not started, what is reached."""
    order = sorted(subs_of(goal), key=lambda s: ("late", "you", "work", "no", "reached").index(s[4]))
    return f'<span class="gl-ms">{"".join(gmark(s[4]) for s in order)}</span>'


def projects_of(goal):
    """The projects that have work for a goal: those of its subgoals, each once, in the order of the sidebar."""
    mine = {s[2] for s in subs_of(goal)}
    return "".join(ptag(p) for p in ("api", "web", "billing", "docs", "ops") if p in mine)


def goal_row(g):
    """A goal as one line, with the projects that work toward it: Home and the goals another goal helps."""
    gid, name, day, slack = g
    n, of = reached(gid)
    return f'<li><a class="gl-row" href="#"><span class="gl-row__n"><b>{name}</b><small>{day}</small></span>{gmarks(gid)}<span class="gl-row__s"><span class="gl-ps">{projects_of(gid)}</span>{slack}</span></a></li>'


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
            lines.append(f'<path class="gm-l gm-l--{SUBS[i][4]}" d="M0 {y0:.0f} C 50 {y0:.0f}, 50 {y1:.0f}, 100 {y1:.0f}"/>')
    left = "".join(f'<li><a class="gm-n" href="#">{gmark(st)}<span><b>{name}</b><small>{day}{f", {IN_NOW[k]}" if k in IN_NOW else ""}</small></span>{ptag(p)}</a></li>' for k, name, p, _, st, day in SUBS)
    right = "".join(f'<li><a class="gm-g" href="#"><b>{name}</b><span class="gm-g__w">{WHAT[gid]}</span><span>{day}</span><span class="gm-g__s">{slack}</span><span>{reached(gid)[0]} of {reached(gid)[1]} reached</span></a></li>' for gid, name, day, slack in TOP)
    says = " ".join(f'{name} helps {" and ".join(t[1] for t in TOP if t[0] in helps)}.' for _, name, _, helps, _, _ in SUBS)
    lists = "".join(f'<li><a class="gm-g" href="#"><b>{name}</b><span class="gm-g__w">{WHAT[gid]}</span><span>{day}</span><span class="gm-g__s">{slack}</span></a><ul>' + "".join(
        f'<li><a class="gm-n" href="#">{gmark(st)}<span><b>{sn}</b><small>{sd}{"".join(f", also helps {t[1]}" for t in TOP if t[0] in helps and t[0] != gid)}</small></span></a></li>'
        for _, sn, _, helps, st, sd in subs_of(gid)) + "</ul></li>" for gid, name, day, slack in TOP)
    return (f'<div class="gm"><ul class="gm__l">{left}</ul><svg class="gm__x" viewBox="0 0 100 {h}" height="{h}" preserveAspectRatio="none" role="img" aria-label="{says}">{"".join(lines)}</svg>'
            f'<ul class="gm__r">{right}</ul></div><ul class="gm-list">{lists}</ul>')



def road():
    """The roadmap by goal: a row for each goal that ends first, its items in Now, Next and Later, and last what has no goal."""
    item = lambda s, t: f'<li><a href="#">{gmark(s)}<span>{t}</span></a></li>'
    out = ['<div class="rg-r rg-r--h" aria-hidden="true"><span></span><span><b>Now</b> 5 of 5</span><span><b>Next</b></span><span><b>Later</b></span></div>']
    for gid, slack, *lanes in ROAD:
        if gid:
            s = next(x for x in SUBS if x[0] == gid)
            helps = "".join(f'<a href="#">{NAME[h]}</a>' for h in s[3])
            g = f'<div class="rg-g"><a href="#"><b>{s[1]}</b></a><small>{s[5]}, {slack}</small><small class="rg-h">Helps {helps}</small></div>'
        else:
            g = '<div class="rg-g"><b>No goal</b></div>'
        cells = "".join(f'<div class="rg-c rg-c--{k.lower()}{"" if x else " rg-c--0"}"><span class="rg-l">{k}</span><ul>{"".join(item(*i) for i in x)}</ul></div>' for k, x in zip(("Now", "Next", "Later"), lanes))
        out.append(f'<div class="rg-r">{g}{cells}</div>')
    return f'<div class="rg">{"".join(out)}</div>'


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
