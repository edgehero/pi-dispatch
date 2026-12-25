"""Roadmaps per project (#1254): the sample roadmap and the timeline's drawing that other generators draw from. Writes no
card.

The old layout's roadmap cards (RoadmapPage, RoadmapGantt, RoadmapSettings, RoadmapStates, RoadmapUpdate, RoadmapContract,
RoadmapPhone, RoadmapLists and ProjectsTimeline) went with their pages in #1363: WorkRoadmap, WorkRoadmapItem,
WorkRoadmapRun, WorkTimeline and WorkLists draw them (design/legacy/README.md says where each part went), and their
builders and READMEs went with them. What is left is what gen_structure.py (ProjectsScreen and ProjectHome, frozen in
design/legacy until the project cards are built), gen_work.py and gen_work3.py import: the marks (`sm`, `line`), the
goals' card, the Gantt (`gantt`, its rows `R` and `G`, `GT_LEGEND`), every project's rows (`FLEET_ROWS`), the path to a
goal date (`path_card`) and the two stylesheets (`CSS`, `GT_CSS`)."""
from pulse import *
from gen_config2 import code, COMMON_CSS


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text_):
    return f'<span class="rm-st tone-{tone}">{sm(glyph)}<span>{text_}</span></span>'



GOALS = "Stable exports for the billing launch on 15 Jan.\nSecurity fixes first.\nKeep the v1 API until February."


def goals_card(id_="p-roadmap-goals"):
    g = "".join(f"<li>{E(x)}</li>" for x in GOALS.split("\n"))
    return card("Goals", f'<ol class="rm-goals">{g}</ol><p class="rq-note">Written by you; the flow steers by them and may only propose a change.</p>',
                sub="yours", id_=id_, end=btn("Edit", "ghost", "edit"))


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

FLEET_ROWS = [
    G("api"),
    R("api#131", "Export limit: per key or per account?", "parked", "30 Nov", None, note="parked: gh-2f6a waits for you", stall="10 Dec"),
    R("api#158", "Rotate the staging key", "now", "1 Dec", "8 Dec", note="PR #162 in review"),
    R("api#163", "Retry exports on HTTP 429", "plan", "8 Dec", "11 Dec", crit=True),
    R("api#147", "Cursor pagination for /exports", "plan", "11 Dec", "18 Dec", crit=True),
    R("api#140", "Rate limit docs page", "blocked", "11 Dec", "13 Dec", deps=["api#131"], note="blocked by api#131"),
    R("sdk-js#41", "Handle 429 in the JS client", "plan", "11 Dec", "15 Dec", flow_deps=["api#163"]),
    G("web"),
    R("web#415", "Finish the browser tests", "parked", "1 Dec", None, note="parked: gh-7b21 asks a raise", stall="9 Dec"),
    R("web#520", "Date format for exports", "now", "5 Dec", "9 Dec", note="running gh-8d14"),
    R("web#433", "New checkout tests", "blocked", "10 Dec", "14 Dec", deps=["web#415"], note="blocked by web#415"),
    R("web#441", "Empty states for exports", "plan", "14 Dec", "21 Dec"),
    G("billing"),
    R("billing#261", "Usage metering for exports", "now", "2 Dec", "9 Dec", note="running gh-3c90, settled by the council"),
    R("billing#270", "Exports page for the launch", "plan", "21 Dec", "8 Jan", deps=["api#163", "api#147"], crit=True),
    R("Launch", "Billing launch", "milestone", "15 Jan", deps=["billing#261", "billing#270"], note="15 Jan: 7 days of slack", crit=True),
    G("docs"),
    R("docs#88", "Move the changelog", "parked", "4 Dec", None, note="parked: thin context, waits for you", stall="8 Dec"),
    R("docs#90", "Export guide", "plan", "8 Dec", "10 Dec"),
    # A central list: its items in the list's order, each drawn as its project's bar, the arrows between them.
    G("Launch", "list"),
    R("api#163", "Retry exports on HTTP 429", "plan", "8 Dec", "11 Dec", note="api, Now on the list", key="L:api#163"),
    R("web#520", "Date format for exports", "now", "5 Dec", "9 Dec", note="web, Now on the list", key="L:web#520"),
    R("billing#270", "Exports page for the launch", "plan", "21 Dec", "8 Jan", deps=["L:api#163"], note="billing, Next on the list", key="L:billing#270"),
    R("web#441", "Empty states for exports", "plan", "14 Dec", "21 Dec", note="web, Next on the list", key="L:web#441"),
    G("Done (14 days)"),
    R("api#157", "Bump the SDK pin", "fin", "2 Dec", "5 Dec", note="\u2713 merged 5 Dec"),
    R("web#512", "Fix the date picker", "fin", "30 Nov", "4 Dec", note="\u2713 done 4 Dec"),
    R("api#144", "SOAP export endpoint", "np", "30 Nov", "2 Dec", note="\u2715 not planned 2 Dec"),
]

PATH = [("api#163", "8 to 11 Dec"), ("api#147", "11 to 18 Dec"), ("billing#270", "21 Dec to 8 Jan"), ("Billing launch", "15 Jan")]


def path_card(id_):
    steps = "".join(f'<li>{code(r) if r != "Billing launch" else "<b>" + r + "</b>"}<span>{w}</span></li>' for r, w in PATH)
    return card("Path to the billing launch", f'<ol class="gt-path">{steps}</ol>'
                + banner("ok", "done", "7 days of slack", "Nothing on the path is parked or blocked. It is at risk if api#147 or billing#270 slips more than 7 days.", small=True),
                sub="from api&#39;s goals", id_=id_)



GT_CSS = """
.gt-wrap { overflow-x: auto; margin: 4px 0 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface); }
.gt-wrap:focus-visible { outline: 2px solid var(--focus, var(--running)); outline-offset: 2px; }
.gt { display: block; font-size: 12px; }
.gt-band { fill: var(--surface-2); }
.gt-band--list { fill: var(--running-tint); }
.gt-kind { fill: var(--ink-muted); font-size: 11px; font-weight: 600; }
.gt-grp { fill: var(--ink); font-size: 12.5px; font-weight: 700; }
.gt-grid { stroke: var(--line); stroke-width: 1; }
.gt-wk { fill: var(--ink-muted); font-size: 11.5px; font-weight: 600; }
.gt-today { stroke: var(--failed); stroke-width: 1.5; stroke-dasharray: 3 3; }
.gt-today-l { fill: var(--failed-ink); font-size: 11px; font-weight: 700; }
.gt-ref { fill: var(--link, var(--running-ink)); font-family: var(--font-mono); font-size: 11.5px; font-weight: 700; }
.gt-ttl { fill: var(--ink); font-size: 12px; }
.gt-note { fill: var(--ink-muted); font-size: 11px; font-weight: 600; paint-order: stroke; stroke: var(--surface); stroke-width: 4px; stroke-linejoin: round; }
.gt-ttl--ms { font-weight: 700; }
.gt-note--parked { fill: var(--parked-ink); }
.gt-note--blocked { fill: var(--attention-ink); }
.gt-note--now { fill: var(--running-ink); }
.gt-note--ms { fill: var(--ink); font-weight: 700; }
.gt-b { stroke-width: 1.5; }
.gt-b--done { fill: var(--ok); stroke: var(--ok); }
.gt-b--now { fill: var(--running); stroke: var(--running); }
.gt-b--plan { fill: var(--running-tint); stroke: var(--running); stroke-dasharray: 4 3; }
.gt-b--later { fill: var(--surface-2); stroke: var(--ink-faint); stroke-dasharray: 4 3; }
.gt-b--ghost { fill: none; stroke: var(--ink-muted); stroke-dasharray: 2 3; }
.gt-b--parked { fill: var(--parked); stroke: var(--parked); }
.gt-b--stall { fill: var(--parked-tint); stroke: var(--parked); stroke-dasharray: 3 3; }
.gt-b--blocked { stroke: var(--attention); }
.gt-b--fin { fill: var(--ok); stroke: var(--ok); }
.gt-b--np { fill: var(--surface-2); stroke: var(--ink-faint); stroke-dasharray: 1.5 2.5; }
.gt-note--fin { fill: var(--ok-ink); }
.gt-hatch-bg { fill: var(--attention-tint); }
.gt-hatch { stroke: var(--attention); stroke-width: 2; }
.gt-b--crit { stroke: var(--ink); stroke-width: 2; stroke-dasharray: none; }
.gt-ms { fill: var(--ink); }
.gt-dep { fill: none; stroke: var(--ink-muted); stroke-width: 1.5; stroke-linejoin: round; }
.gt-dep--flow { stroke-dasharray: 4 3; }
.gt-dep--stuck { stroke: var(--attention); stroke-width: 2; }
.gt-dep--crit { stroke: var(--ink); stroke-width: 2; }
.gt-arr { fill: var(--ink-muted); }
.gt-arr--stuck { fill: var(--attention); }
.gt-legend { margin: 6px 0 4px; }
.gt-k { display: inline-block; width: 18px; height: 10px; border-radius: 3px; border: 1.5px solid transparent; vertical-align: -1px; }
.gt-k--done { background: var(--ok); }
.gt-k--now { background: var(--running); }
.gt-k--parked { background: var(--parked); }
.gt-k--stall { background: var(--parked-tint); border: 1.5px dashed var(--parked); }
.gt-k--blocked { background: repeating-linear-gradient(45deg, var(--attention) 0 2px, var(--attention-tint) 2px 5px); border-color: var(--attention); }
.gt-k--plan { background: var(--running-tint); border: 1.5px dashed var(--running); }
.gt-k--crit { background: var(--surface); border: 2.5px solid var(--ink); }
.gt-k--dep { height: 0; border-radius: 0; border: 0; border-top: 2px solid var(--ink-muted); width: 20px; vertical-align: 3px; }
.gt-k--flow { height: 0; border-radius: 0; border: 0; border-top: 2px dashed var(--ink-muted); width: 20px; vertical-align: 3px; }
.gt-k--ms { width: 10px; height: 10px; background: var(--ink); transform: rotate(45deg); border-radius: 1px; }
.gt-k--np { background: var(--surface-2); border: 1.5px dotted var(--ink-faint); }
.gt-row3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); align-items: start; margin-top: var(--space-4); }
.gt-path { display: grid; gap: 6px; margin-bottom: 12px; counter-reset: none; list-style: none; }
.gt-path li { display: flex; align-items: center; gap: 8px; justify-content: space-between; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.gt-path li span { color: var(--ink-muted); }
.gt-only { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
@media (max-width: 1100px) { .gt-row3 { grid-template-columns: minmax(0, 1fr); } }
"""


# ---------------------------------------------------------------- style
CSS = COMMON_CSS + """
.rt-id { font-family: var(--font-mono); font-weight: 700; letter-spacing: -0.04em; }
.rm-two { grid-template-columns: minmax(0, 1.9fr) minmax(0, 1fr); }
.rm-tabs { margin-bottom: var(--space-4); }
.rm-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; margin-bottom: 12px; }
.rm-legend { display: flex; gap: 6px 14px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.rm-legend span { display: inline-flex; align-items: center; gap: 4px; }
.rm-lanes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: start; }
.rm-lane { display: grid; gap: 8px; padding: 10px; border-radius: var(--radius-md); background: var(--surface-2); }
.rm-lane__h { display: flex; align-items: baseline; gap: 8px; padding: 2px 4px; font-size: 14px; }
.rm-lane__h span { font-size: 12px; color: var(--ink-muted); }
.rm-lane--now { background: var(--running-tint); }
.rm-items { display: grid; gap: 8px; }
.rm-item { display: grid; gap: 5px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface); border: 1px solid var(--line); font-size: 13px; line-height: 18px; }
.rm-item__top { display: flex; align-items: center; gap: 6px; }
.rm-pin { margin-left: auto; color: var(--ink); }
.rm-item__t { font-size: 14px; line-height: 19px; font-weight: 650; overflow-wrap: anywhere; }
.rm-why, .rm-fact { display: flex; align-items: flex-start; gap: 5px; font-size: 12.5px; line-height: 17px; }
.rm-why { color: var(--parked-ink); }
.rm-why .rq-text { color: var(--ink-muted); }
.rm-fact { color: var(--ok-ink); }
.rm-fact span { color: var(--ink-muted); }
.rm-why .ic, .rm-fact .ic { flex: none; margin-top: 1px; }
.rm-legend .rm-why, .rm-legend .rm-fact { font-size: 12px; }
.rm-item__s { font-size: 12.5px; }
.rm-st { display: inline-flex; align-items: flex-start; gap: 5px; color: var(--tone-ink); font-weight: 600; line-height: 17px; }
.rm-st .ic { margin-top: 1px; flex: none; }
.rm-st > span { min-width: 0; overflow-wrap: anywhere; }
.rm-np { margin-top: 12px; border: 1px solid var(--line); border-radius: var(--radius-md); }
.rm-pstack { display: grid; gap: 0; margin-top: 10px; }
.rm-pstack .rm-np { margin-top: 8px; }
.rm-goals { display: grid; gap: 4px; padding-left: 20px; list-style: decimal; font-size: 14px; line-height: 21px; }
.rm-chs { display: grid; gap: 8px; }
.rm-ch { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 10px; padding: 9px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; line-height: 18px; }
.rm-ch__w { display: grid; gap: 3px; min-width: 0; }
.rm-ch__w b { overflow-wrap: anywhere; }
.rm-modes { display: grid; gap: 6px; }
.rm-mode { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); font-size: 14px; cursor: pointer; }
.rm-mode:has(input:checked) { border-color: var(--running); background: var(--running-tint); }
.rm-mode:has(input:disabled) { cursor: default; opacity: .75; }
.rm-mode input { margin: 2px 0 0; width: 16px; height: 16px; accent-color: var(--running); }
.rm-mode > span { display: grid; gap: 2px; }
.rm-ovs { display: grid; gap: 10px; }
.rm-ov { display: grid; gap: 6px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.rm-ov__p { display: flex; align-items: center; gap: 8px; }
.rm-ov ul { display: grid; gap: 4px; }
.rm-ov li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rm-gh { border: 1px solid var(--line); border-radius: var(--radius-md); overflow: hidden; font-size: 13.5px; line-height: 20px; }
.rm-gh__h { display: flex; align-items: center; gap: 8px; padding: 10px 14px; background: var(--surface-2); border-bottom: 1px solid var(--line); }
.rm-gh__b { display: grid; gap: 8px; padding: 12px 14px 14px; }
.rm-gh__b h3 { font-size: 17px; line-height: 24px; }
.rm-gh__b h4 { margin-top: 4px; font-size: 14px; }
.rm-gh__b ul, .rm-gh__b ol { display: grid; gap: 2px; padding-left: 20px; }
.rm-gh__b ul { list-style: disc; }
.rm-gh__b ol { list-style: decimal; }
/* shared with gen_requests' classes, redefined so this card stands alone */
.rq-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.rq-note { font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.card > ul + .rq-note, .card > ol + .rq-note, .card > pre + .rq-note, .card > div + .rq-note { margin-top: 10px; }
.rq-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; color: var(--ink-muted); }
.rq-act { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.rq-gap { margin-top: 12px; }
.rq-cnt { display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-left: 4px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 11.5px; }
.rq-acc > summary { display: flex; align-items: center; gap: 8px; padding: 11px 12px; cursor: pointer; list-style: none; font-size: 13.5px; font-weight: 650; }
.rq-acc > summary::-webkit-details-marker { display: none; }
.rq-acc > summary > .ic:first-child { flex: none; color: var(--ink-muted); transform: rotate(-90deg); transition: transform .15s; }
.rq-acc[open] > summary > .ic:first-child { transform: none; }
.rq-acc__t { min-width: 0; }
.rq-acc__m { font-size: 12px; font-weight: 500; color: var(--ink-muted); }
.rq-acc__b { display: grid; gap: 8px; padding: 0 12px 12px; }
.rq-rows { display: grid; gap: 8px; }
.rq-row { display: grid; gap: 4px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.rq-row__t { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rq-row__m { color: var(--ink-muted); font-size: 12.5px; }
.rq-row__a { margin-top: 2px; }
.rq-st { display: inline-flex; gap: 6px; }
.rq-cs { display: grid; gap: 6px; }
.rq-c { display: grid; grid-template-columns: minmax(0, 230px) minmax(0, 1fr); gap: 4px 12px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.rq-oname { white-space: nowrap; }
.rq-pre { margin: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-family: var(--font-mono); font-size: 12px; line-height: 18px; white-space: pre; overflow-x: auto; }
.rq-mds { display: grid; gap: 6px; }
.rq-md label { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; padding: 9px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); font-size: 13px; line-height: 19px; cursor: pointer; }
.rq-md input { margin: 2px 0 0; width: 16px; height: 16px; accent-color: var(--running); }
.rq-md label > span { display: grid; gap: 2px; }
.rq-md__d { color: var(--ink-muted); }
.rq-notes { display: grid; gap: 6px; margin-bottom: 10px; font-size: 13px; font-weight: 650; }
.rq-notes .textarea { width: 100%; font-weight: 400; }
.rq-floor { display: grid; gap: 8px; font-size: 13px; line-height: 19px; }
.rq-floor li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; }
.rq-floor .ic { margin-top: 2px; color: var(--ink-muted); }
.rq-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); align-items: start; }
.rq-state { display: grid; gap: 10px; }
.rq-state__h { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.rq-sline { font-size: 13px; }
#p-update-run .fact, #p-rset-run .fact, #p-roadmap-drive .fact, #p-update-read .fact { grid-template-columns: 130px minmax(0, 1fr); }
@media (max-width: 1100px) { .rm-two { grid-template-columns: minmax(0, 1fr); } .rq-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .rm-lanes { grid-template-columns: minmax(0, 1fr); }
  .rm-ch { grid-template-columns: minmax(0, 1fr); }
  .rq-c { grid-template-columns: minmax(0, 1fr); }
  .rq-grid { grid-template-columns: minmax(0, 1fr); }
  .rq-oname { white-space: normal; }
  .rm-tabs { flex-wrap: nowrap; overflow-x: auto; }
  #p-update-run .fact, #p-rset-run .fact, #p-roadmap-drive .fact, #p-update-read .fact { grid-template-columns: minmax(0, 1fr); }
  #p-update-changes .tbl--stack tr, #p-rc-rules .tbl--stack tr, #p-rc-outcomes .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-update-changes .tbl--stack td[data-l]::before, #p-rc-rules .tbl--stack td[data-l]::before, #p-rc-outcomes .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

