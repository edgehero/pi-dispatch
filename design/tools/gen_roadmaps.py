"""Roadmaps per project (#1254): the timeline's drawing that other generators draw from. Writes no card.

The old layout's roadmap cards (RoadmapPage, RoadmapGantt, RoadmapSettings, RoadmapStates, RoadmapUpdate, RoadmapContract,
RoadmapPhone, RoadmapLists and ProjectsTimeline) and its project cards (ProjectsScreen and ProjectHome, with their
generator) went with their pages in #1363: WorkRoadmap, WorkRoadmapItem, WorkRoadmapRun, WorkTimeline, WorkLists,
WorkProjects and WorkProject draw them (design/legacy/README.md says where each part went). What is left is what
gen_work.py and gen_work3.py import: the mark (`sm`) and the Gantt (`gantt`, its rows `R` and `G`, `GT_LEGEND`)."""
from pulse import *


def sm(glyph):
    return ic(glyph, "ic ic--sm")


# ---------------------------------------------------------------- the timeline (Gantt)
import datetime as dt

D0 = dt.date(2026, 11, 30)
WEEKS = 9
TODAY = dt.date(2026, 12, 6)


def d(s):
    day, mon = s.split()
    return dt.date(2027 if mon == "Jan" else 2026, {"Nov": 11, "Dec": 12, "Jan": 1}[mon], int(day))


def R(ref, title, kind, s=None, e=None, deps=(), note="", crit=False, stall=None, flow_deps=(), key=None):
    """`key` names the row where one item is drawn twice (its project's row and a central list's); deps name keys."""
    return dict(ref=ref, title=title, kind=kind, s=d(s) if s else None, e=d(e) if e else None, deps=list(deps),
                flow_deps=list(flow_deps), note=note, crit=crit, stall=d(stall) if stall else None, key=key or ref)


def G(name, kind=None):
    """A group's header row; `kind` is a word drawn beside its name ("list" for a central list's)."""
    return dict(group=name, kind=kind)


def short(t, n):
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def gantt(rows, gid, caption, label_w=270, day_w=16, row_h=30, grp_h=28, head_h=36, title_len=26):
    days = WEEKS * 7
    W = label_w + days * day_w + 8
    ys, y = {}, head_h
    for r in rows:
        if "group" in r:
            r["_y"] = y; y += grp_h
        else:
            r["_y"] = y; ys[r["key"]] = r; y += row_h
    H = y + 8

    def x(day):
        return label_w + (day - D0).days * day_w

    out = [f'<svg class="gt" id="{gid}" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-labelledby="{gid}-t">',
           f'<title id="{gid}-t">{E(caption)}</title>',
           f'<defs><pattern id="{gid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           f'<rect class="gt-hatch-bg" width="6" height="6"/><line class="gt-hatch" x1="0" y1="0" x2="0" y2="6"/></pattern>'
           f'<marker id="{gid}-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
           f'<path class="gt-arr" d="M0,0 L8,4 L0,8 z"/></marker>'
           f'<marker id="{gid}-arr2" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
           f'<path class="gt-arr gt-arr--stuck" d="M0,0 L8,4 L0,8 z"/></marker></defs>']
    # bands and grid
    for r in rows:
        if "group" in r:
            kind = r.get("kind")
            out.append(f'<rect class="gt-band{" gt-band--list" if kind else ""}" x="0" y="{r["_y"]}" width="{W}" height="{grp_h}"/>'
                       f'<text class="gt-grp" x="10" y="{r["_y"] + 18}">{E(r["group"])}</text>'
                       + (f'<text class="gt-kind" x="{10 + 7.4 * len(r["group"]) + 10:.0f}" y="{r["_y"] + 18}">{E(kind)}</text>' if kind else ""))
    for w in range(WEEKS + 1):
        xx = label_w + w * 7 * day_w
        out.append(f'<line class="gt-grid" x1="{xx}" y1="{head_h - 6}" x2="{xx}" y2="{H}"/>')
        if w < WEEKS:
            day = D0 + dt.timedelta(days=7 * w)
            out.append(f'<text class="gt-wk" x="{xx + 6}" y="{head_h - 14}">{day.day} {day.strftime("%b")}</text>')
    tx = x(TODAY)
    out.append(f'<line class="gt-today" x1="{tx}" y1="{head_h - 10}" x2="{tx}" y2="{H}"/>'
               f'<text class="gt-today-l" x="{tx + 4}" y="{head_h - 1}">today</text>')
    # dependencies under the bars
    for r in rows:
        if "group" in r:
            continue
        for dep, flow in [(p, False) for p in r["deps"]] + [(p, True) for p in r["flow_deps"]]:
            b = ys[dep]
            x1 = x(b["stall"] if b["kind"] == "parked" else b["e"]) if b["kind"] != "milestone" else x(b["s"])
            y1 = b["_y"] + row_h / 2
            x2 = x(r["s"]) - (7 if r["kind"] == "milestone" else 1)
            y2 = r["_y"] + row_h / 2
            stuck = b["kind"] in ("parked", "blocked")
            cls = "gt-dep" + (" gt-dep--stuck" if stuck else "") + (" gt-dep--flow" if flow else "") + (" gt-dep--crit" if r["crit"] and b["crit"] else "")
            xm = max(x2 - 10, x1 + 6)
            out.append(f'<path class="{cls}" d="M{x1:.0f},{y1:.0f} H{xm:.0f} V{y2:.0f} H{x2:.0f}" marker-end="url(#{gid}-{"arr2" if stuck else "arr"})"/>')
    # rows
    for r in rows:
        if "group" in r:
            continue
        yy = r["_y"]
        if r["kind"] == "milestone":
            out.append(f'<text class="gt-ttl gt-ttl--ms" x="10" y="{yy + 19}">{E(r["title"])}</text>')
        else:
            at = 10 + 7.6 * len(r["ref"]) + 8
            fits = min(title_len, int((label_w - at - 6) / 6.8))   # beside a long reference a title ends before the chart
            out.append(f'<text class="gt-ref" x="10" y="{yy + 19}">{E(r["ref"])}</text>'
                       f'<text class="gt-ttl" x="{at:.0f}" y="{yy + 19}">{E(short(r["title"], fits))}</text>')
        k = r["kind"]
        crit = " gt-b--crit" if r["crit"] else ""
        if k == "milestone":
            mx, my = x(r["s"]), yy + row_h / 2
            out.append(f'<path class="gt-ms" d="M{mx},{my - 8} L{mx + 8},{my} L{mx},{my + 8} L{mx - 8},{my} z"/>'
                       f'<text class="gt-note gt-note--ms" x="{mx + 14}" y="{yy + 19}">{E(r["note"])}</text>')
            continue
        x1, x2 = x(r["s"]), x(r["e"] or r["stall"])
        if k == "parked":
            xs = x(TODAY)
            out.append(f'<rect class="gt-b gt-b--parked{crit}" x="{x1}" y="{yy + 7}" width="{max(xs - x1, 4)}" height="{row_h - 14}" rx="4"/>'
                       f'<rect class="gt-b gt-b--stall" x="{xs}" y="{yy + 7}" width="{max(x(r["stall"]) - xs, 4)}" height="{row_h - 14}" rx="4"/>')
            x2 = x(r["stall"])
        elif k == "council":
            # Its council looks first (#1240): no person's yet, so in the idle tone to today, and an estimate after it.
            xs = x(TODAY)
            out.append(f'<rect class="gt-b gt-b--council{crit}" x="{x1}" y="{yy + 7}" width="{max(xs - x1, 4)}" height="{row_h - 14}" rx="4"/>'
                       f'<rect class="gt-b gt-b--later" x="{xs}" y="{yy + 7}" width="{max(x2 - xs, 4)}" height="{row_h - 14}" rx="4"/>')
        elif k == "blocked":
            out.append(f'<rect class="gt-b gt-b--blocked{crit}" x="{x1}" y="{yy + 7}" width="{max(x2 - x1, 6)}" height="{row_h - 14}" rx="4" fill="url(#{gid}-hatch)"/>')
        elif k in ("fin", "np"):
            # Done (14 days): a finished bar in the ok tone (#1289), from where the roadmap first held it to its close; its mark in the note.
            out.append(f'<rect class="gt-b gt-b--{k}" x="{x1}" y="{yy + 7}" width="{max(x2 - x1, 6)}" height="{row_h - 14}" rx="4"/>')
        else:
            if k in ("now", "done") and r["s"] < TODAY < r["e"]:
                xs = x(TODAY)
                out.append(f'<rect class="gt-b gt-b--{k}{crit}" x="{x1}" y="{yy + 7}" width="{xs - x1}" height="{row_h - 14}" rx="4"/>'
                           f'<rect class="gt-b gt-b--plan{crit}" x="{xs}" y="{yy + 7}" width="{x2 - xs}" height="{row_h - 14}" rx="4"/>')
            else:
                out.append(f'<rect class="gt-b gt-b--{k}{crit}" x="{x1}" y="{yy + 7}" width="{max(x2 - x1, 6)}" height="{row_h - 14}" rx="4"/>')
        if r["note"]:
            out.append(f'<text class="gt-note gt-note--{k}" x="{x2 + 6}" y="{yy + 19}">{E(r["note"])}</text>')
    out.append("</svg>")
    return f'<div class="gt-wrap" tabindex="0" aria-label="{E(caption)}, scrolls sideways">{"".join(out)}</div>'


GT_LEGEND = (f'<p class="rm-legend gt-legend"><span><i class="gt-k gt-k--done"></i>done</span><span><i class="gt-k gt-k--now"></i>running</span>'
             f'<span><i class="gt-k gt-k--parked"></i>parked: waits for a person</span><span><i class="gt-k gt-k--stall"></i>stalled until answered</span>'
             f'<span><i class="gt-k gt-k--council"></i>with its council first</span>'
             f'<span><i class="gt-k gt-k--blocked"></i>blocked by a parked item</span><span><i class="gt-k gt-k--plan"></i>forecast</span>'
             f'<span><i class="gt-k gt-k--crit"></i>on the path to a goal date</span><span><i class="gt-k gt-k--dep"></i>depends on (forge)</span>'
             f'<span><i class="gt-k gt-k--flow"></i>depends on (the flow)</span><span><i class="gt-k gt-k--ms"></i>goal date</span>'
             f'<span><i class="gt-k gt-k--np"></i>closed: not planned</span></p>')
