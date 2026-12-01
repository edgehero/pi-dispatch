"""Overview screens built on the Pulse kit: the problem state (fixture) and the all-clear state, with the Residents
card under the four numbers (#1168), which OverviewResidents draws in its states (gen_resident_page.py imports it)."""
import datetime
import json
from pathlib import Path
from pulse import *
from fixture import DAY
from gen_residents import TRIAGE, LABELER, STATE, TODAY, utc

# The timeline's day is the fixture's (#1139), "8 October 2026", where it said another day.
DATE = DAY.split(" ", 1)[1]
ISO_DATE = datetime.datetime.strptime(DATE, "%d %B %Y").strftime("%Y-%m-%d")

OVERVIEW_LOCAL_CSS = ".wl__l li > .btn { max-width: 100%; height: auto; min-height: 32px; white-space: normal; overflow-wrap: anywhere; }"

# Pasted into the console's page stylesheet, with its source hash (#903).
HISTORY_CSS = """
.history-nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}
.history-nav input{min-width:0;max-width:180px}
.history-window{overflow-x:auto;overscroll-behavior-x:contain;direction:ltr;scrollbar-gutter:stable}
.history-track{width:calc(100% + 160px);display:grid;grid-template-columns:80px minmax(720px,1fr) 80px;min-width:880px}
.history-edge{display:flex;align-items:center;justify-content:center;background:var(--surface-2)}
.history-window .tl-wrap{overflow:visible;direction:ltr;margin:0;padding:0}
.history-window .tl__h{position:sticky;left:0;z-index:1;background:var(--surface)}
.history-window .tl-run:focus{outline:3px solid var(--ink);outline-offset:2px}
.history-preview{padding:12px;border:1px solid var(--line);border-radius:12px;overflow-wrap:anywhere}
.history-preview[hidden]{display:none}
.history-list{max-height:320px;overflow:auto;padding-left:24px}
.history-list li{padding:8px 0;border-bottom:1px solid var(--line)}
.history-list a{overflow-wrap:anywhere}
.history-status{min-height:24px}
.history-window .tl{min-width:720px}
.run-timeline{position:relative;min-width:0}
.run-timeline[hidden],[data-timeline-fallback][hidden]{display:none}
.timeline-enhanced>.card>.card__head .end{display:none}
.rt-topline,.rt-views,.rt-toolbar,.rt-actions,.rt-footer,.rt-density{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.rt-topline{justify-content:space-between;margin:4px 0 12px;gap:12px}
.rt-projects{max-width:100%;min-width:0;background:var(--surface-2);overflow-x:auto;flex-wrap:nowrap}
.rt-projects .ptag{max-width:160px;overflow:hidden;text-overflow:ellipsis}
.rt-views{margin-left:auto}.rt-toolbar{padding:0}
.rt-toolbar form{display:flex;align-items:end;gap:6px;min-width:0}
.rt-toolbar label{display:flex;gap:5px;align-items:center;font-size:12px;color:var(--ink-muted)}
.rt-toolbar input{width:150px;min-width:0}.rt-toolbar select{max-width:120px}
.rt-toolbar input,.rt-toolbar select{height:32px;border:0;border-radius:var(--radius-pill);background:var(--surface-2);color:var(--ink);padding:4px 12px;font:inherit}
.rt-actions{margin-left:auto}
.rt-orientation{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 0 4px;font-size:12px;color:var(--ink-muted)}
.rt-orientation strong{color:var(--ink);font-weight:500}.rt-help{font-size:12px;color:var(--ink-muted);margin:0 0 12px}
.rt-content{position:relative;min-width:0}.rt-chart{min-width:0;touch-action:pan-y;overflow:hidden}
.run-timeline .vis-timeline{border:0;font-family:inherit;background:var(--surface);color:var(--ink)}
.run-timeline .vis-panel{border:0}
.run-timeline .vis-panel.vis-left,.run-timeline .vis-panel.vis-top,.run-timeline .vis-panel.vis-bottom{background:var(--surface)}
.run-timeline .vis-labelset .vis-label,.run-timeline .vis-foreground .vis-group{border:0;border-top:1px solid var(--line)}
.run-timeline .vis-time-axis .vis-text{font-size:11px;color:var(--ink-faint)}
.run-timeline .vis-time-axis .vis-grid.vis-minor,.run-timeline .vis-time-axis .vis-grid.vis-major{border:0;border-left:1px dashed var(--line)}
.run-timeline .vis-labelset .vis-label{color:var(--ink)}
.run-timeline .vis-labelset .vis-label .vis-inner{padding:0}
.rt-group{display:flex;flex-direction:column;align-items:flex-start;gap:3px;border:0;background:transparent;color:var(--ink);font:inherit;text-align:left;width:124px;padding:11px 12px 8px 0;cursor:pointer}
.rt-group .ptag,.rt-group .tl__repo{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.run-timeline .vis-item.rt-item{border:0;border-radius:var(--radius-pill);background:var(--surface-3);color:var(--ink);min-width:24px;box-shadow:none}
.run-timeline .vis-item .vis-item-content{padding:0;width:100%;max-width:100%}
button.rt-run{display:flex;align-items:center;align-content:flex-start;flex-wrap:wrap;column-gap:6px;height:26px;min-width:24px;width:100%;border:0;background:transparent;color:inherit;border-radius:var(--radius-pill);padding:0 5px;font-family:var(--font-mono);font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;cursor:pointer;text-align:left}
.rt-symbol{flex:none;font-family:var(--font-sans);font-size:11px;line-height:26px}.rt-run-label{flex:none;line-height:26px}
button.rt-run:focus-visible,.rt-group:focus-visible,.rt-chart:focus-visible{outline:3px solid var(--focus);outline-offset:-3px}
button.rt-run[aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--ink)}
.run-timeline .vis-item.rt-run{background:var(--running);color:var(--on-running)}
.run-timeline .vis-item.rt-failed{background:var(--failed);color:var(--on-failed)}
.run-timeline .vis-item.rt-refused{background:var(--refused-tint);color:var(--refused-ink);box-shadow:inset 0 0 0 1.5px var(--refused)}
.run-timeline .vis-item.rt-parked{background:var(--parked);color:var(--on-parked)}
.run-timeline .vis-item.rt-held{background:var(--attention-tint);color:var(--attention-ink);border:1.5px dashed var(--attention)}
.run-timeline .vis-item.rt-wait{background:var(--surface);border:1.5px dashed var(--line-strong)}
.run-timeline .vis-item.rt-aggregate{background:var(--surface);color:var(--ink-muted);min-width:132px;z-index:2}
.rt-aggregate button.rt-run{justify-content:flex-start;padding:0 8px;font-family:var(--font-sans);font-size:12px}
.run-timeline .vis-item.vis-line,.run-timeline .vis-item.vis-dot{display:none}
.run-timeline .vis-item.rt-future{background:var(--surface-2);pointer-events:none}
.run-timeline .vis-custom-time{background:var(--running);pointer-events:none;width:2px}
.rt-now-label{position:absolute;bottom:0;left:1px;transform:translateX(-50%);padding:0 7px;border-radius:var(--radius-pill);background:var(--running);color:var(--on-running);font-size:11px;font-weight:700;line-height:20px;white-space:nowrap}
.run-timeline .vis-loading-screen{pointer-events:none;background:var(--surface)}
.rt-preview{position:absolute;right:12px;top:56px;width:280px;max-width:calc(100% - 24px);padding:16px;background:var(--surface);border:1px solid var(--line-strong);border-radius:12px;box-shadow:0 6px 24px #0002;z-index:5;overflow-wrap:anywhere;font-size:12px}
.rt-preview[hidden],.rt-density[hidden]{display:none}.rt-preview>strong{font-size:14px}.rt-preview p{margin:8px 0}.rt-preview dl{margin:12px 0}.rt-preview dt{color:var(--ink-muted);margin-top:8px}.rt-preview dd{margin:2px 0}.rt-preview .btn{margin-right:6px}
.rt-footer{justify-content:space-between;padding:10px 0;font-size:12px;color:var(--ink-muted)}.rt-footer p{flex:1 1 280px;margin:0}.rt-density{padding:10px;background:var(--surface-2);border-radius:8px;font-size:12px}
.rt-list{font-size:12px;color:var(--ink-muted);margin:8px 0}.rt-list ol{max-height:240px;overflow:auto;padding-left:24px}.rt-list li{padding:6px;overflow-wrap:anywhere}
.rt-expanded{position:fixed;inset:12px;background:var(--surface);border:1px solid var(--line-strong);border-radius:16px;padding:20px;z-index:50;overflow:auto}
@media (max-width: 760px){.rt-topline{gap:10px}.rt-projects{width:100%}.rt-views{margin-left:0;max-width:100%}.rt-views .seg button{padding:0 11px}.rt-toolbar{gap:10px}.rt-actions{margin-left:0;order:3;width:100%}.rt-toolbar form{flex:1 1 100%}.rt-toolbar input{width:160px}.rt-orientation{align-items:start;gap:6px}.rt-orientation strong{flex:1 1 100%;font-size:11px}.rt-help{font-size:11px}.rt-group{width:84px;padding:11px 8px 8px 0}.rt-preview{position:fixed;bottom:12px;top:auto;left:12px;right:12px;width:auto;max-width:none;max-height:50vh;overflow:auto;z-index:60}.rt-expanded{inset:0;border-radius:0;padding:12px}}
"""
OVERVIEW_LOCAL_CSS += HISTORY_CSS
# The Residents card's rules (#1168) join these below, where the card is drawn.
HISTORY_NAV = f'<nav class="history-nav" aria-label="Run history"><a class="btn" href="#">Older</a><a class="btn" href="#">Newer</a><a class="btn" href="#">Return to now</a><span>{ISO_DATE} · UTC</span></nav>'

PROJECTS = [("All", "31"), ("web", "13"), ("api", "4"), ("billing", "12"), ("ops", "2")]
def projseg(counts=PROJECTS):
    return ('<div class="projseg" role="group" aria-label="Project"><span class="projseg__l">Project</span>'
            + "".join(f'<button type="button" aria-pressed="{"true" if p == "All" else "false"}">{p if p == "All" else tag(p)}<b>{n}</b></button>' for p, n in counts)
            + "</div>")
FILTERS = projseg() + f'<button class="fpill" type="button">Window: <b>24 hours</b>{ic("chev", "ic ic--sm")}</button><button class="fpill" type="button">Host: <b>All</b>{ic("chev", "ic ic--sm")}</button>'

# ---------------- timeline ----------------
W0, W1 = m("13:15"), m("16:45")
def pc(t): return max(0.0, min(100.0, (t - W0) / (W1 - W0) * 100))
PXW = 740
def ppx(minutes): return minutes / (W1 - W0) * PXW
NOWX = pc(NOW)
RH = 44; PY = 9; PH = 26

def done(a, b, jid, title):
    a0 = max(a, W0); x = pc(a0); w = pc(b) - x
    lab = f'<text class="tp-l" x="{x:.2f}%" dx="12" y="{PY+18}">{E(jid)}</text>' if len(jid) * 7.4 + 22 <= ppx(b - a0) else ""
    return f'<rect class="tp--ok" x="{x:.2f}%" y="{PY}" width="{w:.2f}%" height="{PH}" rx="13"><title>{E(jid)} {E(title)} completed</title></rect>{lab}'
def run(a, jid, host, title=""):
    x = pc(a); w = NOWX - x
    if len(f"{jid}  {host}") * 7 + 24 <= ppx(NOW - a):
        lab = f'<text class="tp-l tp-l--run" x="{x:.2f}%" dx="12" y="{PY+18}">{E(jid)}<tspan class="tp-sub" dx="8">{E(host)}</tspan></text>'
    else:
        lab = f'<text class="tp-l tp-l--out-run" x="{x:.2f}%" dx="-8" y="{PY+18}" text-anchor="end">{E(jid)}<tspan class="tp-sub2" dx="6">{E(host)}</tspan></text>'
    return f'<rect class="tp--run" x="{x:.2f}%" y="{PY}" width="{w:.2f}%" height="{PH}" rx="13"><title>{E(jid)} {E(title)} running on {E(host)}</title></rect>{lab}'
def parked(a, b, jid):
    x = pc(a); w = pc(b) - x
    return (f'<rect class="tp--parked" x="{x:.2f}%" y="{PY}" width="{w:.2f}%" height="{PH}" rx="13"><title>{E(jid)} parked at 15:13</title></rect>'
            f'<text class="tp-l tp-l--parked" x="{x:.2f}%" dx="12" y="{PY+18}">{E(jid)}</text>'
            f'<line class="tail" x1="{pc(b):.2f}%" x2="{NOWX:.2f}%" y1="{PY+19}" y2="{PY+19}"/>'
            f'<text class="tail-t" x="{pc(b):.2f}%" dx="6" y="{PY+11}">waiting for you</text>')
def failed(a, b, jid):
    x = pc(a); w = max(pc(b) - x, 1.2)
    return (f'<rect class="tp--failed" x="{x:.2f}%" y="{PY}" width="{w:.2f}%" height="{PH}" rx="13"><title>{E(jid)} failed at 15:10</title></rect>'
            f'<text class="tp-l tp-l--out-failed" x="{x:.2f}%" dx="-8" y="{PY+18}" text-anchor="end">{E(jid)} failed</text>')
def refused(t, jid):
    return (f'<circle class="tp-ref" cx="{pc(t):.2f}%" cy="{PY+13}" r="12"/>'
            f'<g transform="translate(-7 {PY+6})"><use class="tp-ref-g" href="#i-refused" x="{pc(t):.2f}%" width="14" height="14"/></g>'
            f'<text class="tp-l tp-l--ref" x="{pc(t):.2f}%" dx="-18" y="{PY+18}" text-anchor="end">{E(jid)} refused</text>')
def hold(jid, text):
    return (f'<rect class="tp--held" x="0" y="{PY}" width="{NOWX:.2f}%" height="{PH}" rx="13"><title>{E(jid)} cancelled at 10:59; still holds a build3 slot</title></rect>'
            f'<text class="tp-l tp-l--hold" x="0" dx="14" y="{PY+18}">{E(jid)}<tspan class="tp-sub3" dx="8">{E(text)}</tspan></text>')
def waiting(start_min, icon, jid, text, arrow=False, gap=False):
    x = pc(NOW + start_min); w = 100 - x; s = ""
    if arrow: s += f'<line class="dep" x1="{NOWX:.2f}%" x2="{x:.2f}%" y1="{PY+13}" y2="{PY+13}" marker-end="url(#arrow)"/>'
    if gap: s += f'<line class="gapline" x1="{NOWX:.2f}%" x2="{x:.2f}%" y1="{PY+13}" y2="{PY+13}"/>'
    s += f'<rect class="tp--wait" x="{x:.2f}%" y="{PY}" width="{w:.2f}%" height="{PH}" rx="13"><title>{E(jid)}: {E(text)}</title></rect>'
    s += f'<g transform="translate(9 {PY+6})"><use class="tp-wait-g" href="#i-{icon}" x="{x:.2f}%" width="14" height="14"/></g>'
    s += f'<text class="tp-l" x="{x:.2f}%" dx="28" y="{PY+18}">{E(jid)}<tspan class="tp-sub2" dx="6">{E(text)}</tspan></text>'
    return s

ROWS_PROBLEM = [
    ("web", "acme/web", [done(m("13:38"), m("13:55"), "gh-8251-r1", "acme/web#408"), done(m("14:21"), m("14:34"), "gh-a3ac", "acme/web#487"),
                         done(m("14:50"), m("15:12"), "gh-9575", "acme/web#490"), waiting(2, "clock", "gh-77c1", "07:00 + CI green")]),
    ("", "", [done(m("13:46"), m("14:06"), "gh-e12d", "acme/web#486"), done(m("14:22"), m("14:39"), "gh-4add", "acme/web#489"),
              run(m("14:58"), "gh-c41f", "mini1"), waiting(9, "rerun", "gh-38aa", "retry in 9m", gap=True)]),
    ("", "", [done(m("13:57"), m("14:09"), "gh-bd09", "acme/web#488"), run(m("15:27"), "gh-b3d7", "mini1", "acme/web#415"),
              waiting(3, "chain", "gh-d4f0", "after gh-b3d7", arrow=True)]),
    ("", "", [done(m("13:58"), m("14:17"), "gh-8251-r2", "acme/web#408"), failed(m("15:06"), m("15:10"), "gh-f0c2"),
              done(m("15:12"), m("15:25"), "gh-a91e", "acme/web#422")]),
    ("api", "acme/api", [parked(m("14:52"), m("15:13"), "gh-2f6a"), waiting(5, "rerun", "gh-71b2", "retry in 4m", gap=True)]),
    ("billing", "acme/billing, billing-ui", [done(m("13:36"), m("13:49"), "gl-9a2c", "acme/billing-ui#405"), done(m("14:22"), m("14:48"), "gh-ebd7", "acme/billing#259"),
                                             refused(m("15:30"), "gh-e9a0")]),
    ("", "", [run(m("14:19"), "gh-e802", "build3")]),
    ("", "", [hold("gh-4a7e", "cancelled 10:59, still holds a build3 slot"), waiting(3, "slot", "gh-c9e1", "needs this slot", arrow=True)]),
    ("ops", "…/site, …/pm", [run(m("15:33"), "local-9e20", "mini2")]),
]
ROWS_CLEAR = [
    ("web", "acme/web", [done(m("13:38"), m("13:55"), "gh-8251-r1", ""), done(m("14:21"), m("14:34"), "gh-a3ac", ""), done(m("14:50"), m("15:12"), "gh-9575", "")]),
    ("", "", [done(m("13:46"), m("14:06"), "gh-e12d", ""), done(m("14:22"), m("14:39"), "gh-4add", ""), run(m("14:58"), "gh-c41f", "mini1")]),
    ("", "", [done(m("13:57"), m("14:09"), "gh-bd09", ""), done(m("15:12"), m("15:25"), "gh-a91e", ""), run(m("15:27"), "gh-b3d7", "mini1")]),
    # No api run completed inside this window (13:15 to 16:45): gh-03a9 ended at 12:43, and the day's other api runs in
    # it park, fail or are refused, which an all-clear day has none of. So the row draws only its job in line (#1139).
    ("api", "acme/api", [waiting(5, "rerun", "gh-71b2", "retry in 4m", gap=True)]),
    ("billing", "acme/billing, billing-ui", [done(m("13:36"), m("13:49"), "gl-9a2c", ""), done(m("14:22"), m("14:48"), "gh-ebd7", "")]),
    ("", "", [run(m("14:19"), "gh-e802", "build3")]),
    ("ops", "…/site, …/pm", [run(m("15:33"), "local-9e20", "mini2")]),
]

def timeline(rows):
    out = []
    band = (f'<rect class="tl-future" x="{NOWX:.2f}%" y="0" width="{100-NOWX:.2f}%" height="24"/>'
            f'<text class="tband" x="{NOWX:.2f}%" dx="-10" y="16" text-anchor="end">Ran and running</text>'
            f'<text class="tband tband--in" x="{NOWX:.2f}%" dx="10" y="16">In line</text>')
    out.append(f'<span></span><svg class="tl__r" height="24" aria-hidden="true">{band}</svg>')
    grid = "".join(f'<line class="tg" x1="{pc(m(t)):.2f}%" x2="{pc(m(t)):.2f}%" y1="0" y2="{RH}"/>' for t in ["13:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30"])
    for p, repo, items in rows:
        first = bool(p)
        head = f'<span class="tl__h tl__h--first">{tag(p)}<span class="tl__repo">{E(repo)}</span></span>' if p else '<span class="tl__h"></span>'
        fut = f'<rect class="tl-future" x="{NOWX:.2f}%" y="0" width="{100-NOWX:.2f}%" height="{RH}"/>'
        now = f'<line class="tnow" x1="{NOWX:.2f}%" x2="{NOWX:.2f}%" y1="0" y2="{RH}"/>'
        out.append(f'{head}<svg class="tl__r{" tl__r--first" if first else ""}" height="{RH}" role="img" aria-label="{E(p)} runs">{fut}{grid}{now}{"".join(items)}</svg>')
    axis = "".join(f'<text class="tax" x="{pc(m(t)):.2f}%" y="14" text-anchor="middle">{t}</text>' for t in ["13:30", "14:00", "14:30", "15:00", "16:00", "16:30"])
    axis += f'<rect class="tnowcap" x="{NOWX:.2f}%" y="2" width="46" height="18" rx="9" transform="translate(-23 0)"/><text class="tnowcap-t" x="{NOWX:.2f}%" y="15" text-anchor="middle">15:39</text>'
    out.append(f'<span></span><svg class="tl__r" height="24" aria-hidden="true">{axis}</svg>')
    return f'<div class="tl-wrap"><div class="tl">{"".join(out)}</div></div>'

KEY = f"""<p class="keyrow">
  <span><i class="lg lg--ok"></i>Completed</span><span><i class="lg lg--run"></i>Running</span><span><i class="lg lg--parked"></i>Awaiting input</span>
  <span><i class="lg lg--failed"></i>Failed</span><span><i class="lg lg--ref"></i>Refused</span><span><i class="lg lg--hold"></i>Slot held</span>
  <span><i class="lg lg--wait"></i>In line</span><span>{ic('chain', 'ic ic--sm')}waits for a run</span></p>"""

ZOOM = '<div class="seg" role="group" aria-label="Rows"><button aria-pressed="true">Project</button><button aria-pressed="false">Host</button></div><div class="seg" role="group" aria-label="Zoom"><button aria-pressed="false">1h</button><button aria-pressed="true">3h</button><button aria-pressed="false">24h</button></div>'

def tl_card(rows):
    topline = '<div class="rt-topline">' + projseg().replace('class="projseg"', 'class="projseg rt-projects"') + '<div class="rt-views"><div class="seg" role="group" aria-label="Rows"><button aria-pressed="true">Project</button><button aria-pressed="false">Host</button></div><div class="seg" role="group" aria-label="Zoom"><button aria-pressed="false">1h</button><button aria-pressed="false">3h</button><button aria-pressed="false">24h</button></div></div></div>'
    toolbar = '<div class="rt-toolbar"><form><label>Project <input placeholder="All projects"></label><button class="btn btn--sm">Show</button></form><div class="rt-actions"><button class="btn btn--sm btn--ghost">←</button><button class="btn btn--sm btn--ghost">→</button><button class="btn btn--sm btn--ghost">+</button><button class="btn btn--sm btn--ghost">−</button><button class="btn btn--sm">Now</button><button class="btn btn--sm btn--ghost">Expand</button></div><label>Window <select><option>Custom</option></select></label></div>'
    orientation = f'<div class="rt-orientation"><strong>{DATE}, 13:15 to 16:45 UTC</strong><span>UTC</span><span class="chip">Live</span></div><p class="rt-help">Drag to explore · Scroll sideways through time · Ctrl + wheel to zoom · Arrow keys to inspect runs</p>'
    return card("Runs by project", '<div class="run-timeline">' + topline + toolbar + orientation + timeline(rows) + '<div class="rt-footer"><p>Range read on the available sources.</p></div><details class="rt-list"><summary>Runs as a list</summary><p>Expand a dense project to inspect its individual runs in the timeline.</p></details></div>' + KEY, sub="left of now: what ran; right of now: what is in line", id_="p-timeline")

# ---------------- Residents (#1168) ----------------
# Overview's Residents card as the console draws it (`overviewResidents`), under the four numbers, and its own rules,
# which the console pastes intact as OVERVIEW_RESIDENTS_CSS (admin/src/console/residents-css.mjs): one chip per
# resident, a link to its page, one per row on a phone; the sentence with its tone's glyph as the residents' pages
# draw it, since the overview serves none of their rules.
RESIDENTS_CSS = """
.ov-rs { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
.ov-r { display: grid; min-width: 0; }
.ov-r__a { display: grid; align-content: start; gap: 4px; min-width: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); color: var(--ink); text-decoration: none; }
.ov-r__a:hover { background: var(--surface-3); }
.ov-r__top { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.ov-r__top .code, .ov-r__line .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.ov-r__st { font-size: 12px; color: var(--ink-muted); }
.ov-r__q { margin-left: auto; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.ov-r__line { min-width: 0; }
.ov-r__host { font-family: var(--font-mono); font-size: 12px; color: var(--ink-muted); overflow-wrap: anywhere; }
.ov-rs + .card__sub { margin-top: var(--space-3); }
.lp-line { display: inline-flex; align-items: flex-start; gap: 8px; min-width: 0; font-size: 13px; line-height: 19px; color: var(--ink); }
.lp-line > span { min-width: 0; overflow-wrap: anywhere; }
.lp-line .ic { flex: none; margin-top: 2px; color: var(--ink-muted); }
.lp-line.tone-attention .ic { color: var(--attention-ink); }
.lp-line.tone-ok .ic { color: var(--ok-ink); }
.lp-line.tone-failed .ic { color: var(--failed-ink); }
.lp-line.tone-refused .ic { color: var(--refused-ink); }
.lp-line.tone-running .ic { color: var(--running-ink); }
@media (max-width: 760px) { .ov-rs { grid-template-columns: minmax(0, 1fr); } }
"""

# The living page every residents card draws (`design/examples/resident-page.triage.json`): its summary and tone.
PAGE = json.loads((Path(__file__).resolve().parent.parent / "examples" / "resident-page.triage.json").read_text())
PAGE_GLYPH = {"ok": "done", "attention": "attention", "failed": "failed", "idle": "info"}
ASKS = sum(1 for b in PAGE["blocks"] if b["type"] == "question")

# Each line a chip says, in the Residents tab card's words (`stateSentence`): (tone, glyph, sentence).
CRASH_LINE = ("failed", "failed", f"Stopped at {utc(TODAY, LABELER['stopped_at'])} after {LABELER['restart'][0] + 1} failures in "
              f"{LABELER['restart'][1]} minutes. Resume starts it from its entry.")
TRIAGE_LINE = ("running", "running", f"Running for {TRIAGE['uptime']} on {TRIAGE['host']}, beat {TRIAGE['beat']} ago.")
TRIAGE_PAGE_LINE = (PAGE["tone"], PAGE_GLYPH[PAGE["tone"]], E(PAGE["summary"]))
LABELER_RUNNING_LINE = ("running", "running", f"Running for 3h 0m on {LABELER['host']}, beat 31s ago.")
UNKNOWN_LINE = ("attention", "attention", "Not known: Valkey did not answer the read of its status.")
UNKNOWN_NOTE = "Valkey did not answer every read of the residents, so a resident marked Not known is one whose state is not known."


def rchip(name, state, line, asks=0):
    """One resident's chip (`overviewResidents`): a link to its page with its state as a dot and a word, how many
    questions it asks, one line, and its host."""
    tone, _, word = STATE[state] if state in STATE else ("attention", "attention", "Not known")
    ltone, glyph, text = line
    host = (TRIAGE if name == "triage" else LABELER)["host"]
    q = f'<span class="ov-r__q">{asks} {"question" if asks == 1 else "questions"}</span>' if asks else ""
    return (f'<li class="ov-r"><a class="ov-r__a" href="#"><span class="ov-r__top"><span class="dot tone-{tone}"></span><b class="code">{name}</b>'
            f'<span class="ov-r__st">{word}</span>{q}</span><span class="ov-r__line"><span class="lp-line tone-{ltone}">{ic(glyph, "ic ic--sm")}<span>{text}</span></span></span>'
            f'<span class="ov-r__host">{host}</span></a></li>')


def residents_card(chips, id_="p-ov-residents", notes=()):
    """The card (`ui.card` in its panel): its head with the count and the hosts (and that those waiting on a person come
    first, where a chip asks), the chips, and the lines under them."""
    waits = ", waiting on a person first" if any('class="ov-r__q"' in c for c in chips) else ""
    head = (f'<div class="card__head"><h2>Residents</h2><span class="card__sub">2 on mini2{waits}</span>'
            '<span class="end"><a class="link" href="#">Open Residents</a></span></div>')
    foot = "".join(f'<p class="card__sub">{t}</p>' for t in notes)
    return f'<section id="{id_}" data-panel><div class="card">{head}<ul class="ov-rs">{"".join(chips)}</ul>{foot}</div></section>'


def residents_row(clear=False):
    """The card on Overview, in the stack under the four numbers. With problems: labeler's crash loop comes before
    triage, which runs; its living page and questions are OverviewResidents'. All clear: both run, by name."""
    chips = ([rchip("labeler", "running", LABELER_RUNNING_LINE), rchip("triage", "running", TRIAGE_LINE)] if clear
             else [rchip("labeler", "crash-loop", CRASH_LINE), rchip("triage", "running", TRIAGE_LINE)])
    return f'<div class="stack">{residents_card(chips)}</div>'

# ---------------- KPI cards ----------------
REFUSED_ROW = f"""<li class="rowpill tone-refused">{ic('refused', 'ic ic--sm')}{tag('billing')}<span class="code">gh-e9a0</span><a class="rowpill__act" href="#">Open</a></li>"""
RESIDENT_ROW = f"""<li class="rowpill tone-failed">{ic('box', 'ic ic--sm')}<b>labeler</b><span>resident in a crash loop</span><a class="rowpill__act" href="#">Resume</a></li>"""
def needs_card(clear=False, resident=False):
    """`resident` (#1136): Overview's own card, where labeler's crash loop is one to fix in place of the refused row the
    console never draws as a row. CardsAndBanners draws the kit's card without it."""
    if clear:
        body = f"""<p class="kpi"><b>0</b><span>nothing needs you</span></p>
  <div class="empty">{'<span class="tile tone-ok">' + ic('done') + '</span>'}<b>All clear</b><span>No questions, failures or refusals in the last 24 hours.</span></div>"""
        return card("Needs you", body, id_="p-needs")
    body = f"""<div class="bigpair">
    <a href="#" class="big tone-parked"><span class="big__n"><span class="tri"></span>1</span><span class="big__l">question</span></a>
    <a href="#" class="big tone-failed"><span class="big__n"><span class="tri tri--down"></span>{4 if resident else 3}</span><span class="big__l">to fix</span></a>
  </div>
  <ul class="rows" style-note="">
    <li class="rowpill tone-parked">{ic('parked', 'ic ic--sm')}{tag('api')}<span class="code">gh-2f6a</span><a class="rowpill__act" href="#">Answer</a></li>
    <li class="rowpill tone-failed">{ic('failed', 'ic ic--sm')}{tag('web')}<span class="code">gh-f0c2</span><a class="rowpill__act" href="#">Re-run</a></li>
    {RESIDENT_ROW if resident else REFUSED_ROW}
    <li class="rowpill tone-failed">{ic('hourglass', 'ic ic--sm')}{tag('api')}<span class="code">gh-5d10</span><a class="rowpill__act" href="#">Retry</a></li>
  </ul>""".replace(' style-note=""', '')
    return card("Needs you", body, id_="p-needs", cls="kp")

REASONS = [("slot", "Free slot", 1), ("chain", "Another run", 1), ("clock", "Time or check", 1), ("rerun", "Retry backoff", 2)]
def inline_card(clear=False):
    rs = [("slot", "Free slot", 0), ("chain", "Another run", 0), ("clock", "Time or check", 0), ("rerun", "Retry backoff", 1)] if clear else REASONS
    n = sum(r[2] for r in rs)
    body = (f'<p class="kpi"><b>{n}</b><span>{"job" if n == 1 else "jobs"} waiting to start</span></p><ul class="rows">'
            + "".join(f'<li class="rowpill">{ic(i, "ic ic--sm")}<span>{t}</span><span class="end"><b>{c}</b></span></li>' for i, t, c in rs) + "</ul>")
    return card("In line", body, end=f'<span class="card__sub">{"longest 4m" if clear else "longest 2h 14m"}</span>', id_="p-waiting")

def running_card(clear=False):
    hold_note = '<span class="end faint">2 free</span>' if clear else '<span class="end tinted tone-attention"><b class="tinted">1 held</b></span>'
    body = f"""<p class="kpi"><b>4</b><span>in {"4" if clear else "5"} of 9 slots</span></p>
  <ul class="rows">
    <li class="rowpill"><b>build3</b><span class="sls">{slots('rff' if clear else 'rhf')}</span>{hold_note}</li>
    <li class="rowpill"><b>mini1</b><span class="sls">{slots('rrff')}</span><span class="end faint">2 free</span></li>
    <li class="rowpill"><b>mini2</b><span class="sls">{slots('rf')}</span><span class="end faint">1 free</span></li>
  </ul>"""
    return card("Running", body, end=chip("live", "running", "running"), id_="p-active")

def spend_card(clear=False):
    body = f'<p class="kpi"><b>$15.04</b><span>of $25.00</span></p>{spend_dots()}<p class="axis"><span>00:00</span><span>08:00</span><span>15:00</span></p>'
    return card("Spend today", body, end=chip("60% of cap", "ok"), id_="p-spend")

# ---------------- waitlists ----------------
def wrow(icon, title, n, items):
    lis = "".join(f'<li>{tag(p)}<span class="code">{jid}</span><span class="wl__t">{t}</span>{a}</li>' for p, jid, t, a in items)
    return f'<div class="wl__g"><p class="wl__h"><span class="tile tile--sm tone-idle">{ic(icon, "ic ic--sm")}</span><b>{title}</b><span class="count">{n}</span></p><ul class="wl__l">{lis}</ul></div>'

def seg_bar(reasons):
    total = sum(r[2] for r in reasons) or 1; x = 0; out = []
    for i, (icon, label, n) in enumerate(reasons):
        if not n: continue
        w = n / total * 100
        out.append(f'<rect class="wb wb--{i}" x="{x:.2f}%" y="0" width="{w:.2f}%" height="30" rx="8"/>'
                   f'<g transform="translate(10 8)"><use class="wb-g" href="#i-{icon}" x="{x:.2f}%" width="14" height="14"/></g>'
                   f'<text class="wb-t" x="{x:.2f}%" dx="30" y="20">{n}</text>')
        x += w
    return f'<svg class="wbar" height="30" role="img" aria-label="In line by reason">{"".join(out)}</svg>'

def waitlists(clear=False):
    if clear:
        body = (seg_bar([("rerun", "Retry backoff", 1)])
                + wrow("rerun", "Retry backoff", 1, [("api", "gh-71b2", "attempt 2 of 3 in 4m", "")])
                + '<p class="collapsed">' + ic('done', 'ic ic--sm') + '<b>No job waits for a slot, another run, or a time or check.</b></p>')
    else:
        body = (seg_bar(REASONS)
                + wrow("slot", "Waiting for a free slot", 1, [("billing", "gh-c9e1", "build3 is full: a slot is held by cancelled gh-4a7e", btn("Free slot", "danger"))])
                + wrow("chain", "Waiting for another run to finish", 1, [("web", "gh-d4f0", "review, starts when gh-b3d7 finishes", btn("Chain", "ghost"))])
                + wrow("clock", "Waiting on a time or a check", 1, [("web", "gh-77c1", "after 07:00 UTC, then CI green. Held 2h 14m", btn("Edit", "ghost"))])
                + wrow("rerun", "Retry backoff", 2, [("api", "gh-71b2", "attempt 2 of 3 in 4m", ""), ("web", "gh-38aa", "attempt 2 of 3 in 9m", "")]))
    body += f"""<div class="qrow"><span class="card__sub">Queues</span>
    <span class="qp"><b class="code">pi-jobs</b>{"0 waiting, 1 delayed" if clear else "1 waiting, 3 delayed, 1 chained"}</span>
    <span class="qp"><b class="code">@build3</b>0</span><span class="qp"><b class="code">@mini1</b>0</span><span class="qp"><b class="code">@mini2</b>0</span></div>
  <p class="card__sub">{ic('clock', 'ic ic--sm')} Scheduled: acme/web pauses 20:00, nightly-tidy 03:00, pm-weekly Mon 06:00</p>"""
    return card("Waitlists", f'<div class="wl">{body}</div>', end='<div class="seg" role="group" aria-label="Group by"><button aria-pressed="true">Reason</button><button aria-pressed="false">Queue</button></div>',
                id_="p-waitlists")

CAPS = [("Jobs", "today", 25/40), ("Jobs", "week", 99/200), ("Jobs", "month", 166/600), ("Tokens", "today", 3081250/8e6),
        ("Deploy $", "today", 15.04/25), ("Deploy $", "week", 33.07/120), ("web $", "week", 11.78/45), ("sonnet $", "week", 32.46/80)]
def caps_card():
    body = (f'<div class="capbars">{"".join(capsule(*c) for c in CAPS)}</div>'
            '<p class="keyrow"><span><i class="k tone-ok"></i>Open</span><span><i class="k tone-attention"></i>Soft hold: new jobs wait</span>'
            '<span><i class="k k--hold"></i>Soft hold line (80%)</span><span>web $ is project:web; sonnet $ is claude-sonnet-5-5</span></p>')
    return card("Caps", body, end=btn("Spend"), sub="percent used", id_="p-caps")

def hosts_card(clear=False):
    b3 = (hostrow("build3", "ok", "podman", "12s", "", "rff", f'<span class="tinted tone-ok">{ic("done", "ic ic--sm")}Doctor: 40 passing</span><span><span class="code">@build3</span> 0 waiting, 1 running</span>')
          if clear else hostrow("build3", "attention", "podman", "2m", "attention", "rhf", f'<span class="tinted tone-failed">{ic("failed", "ic ic--sm")}Doctor: Docker daemon unreachable, 3 days old</span><span><span class="code">@build3</span> 0 waiting, 1 running</span>'))
    rows = b3 + hostrow("mini1", "ok", "local", "22s", "", "rrff", f'<span class="tinted tone-attention">{ic("attention", "ic ic--sm")}1 doctor warning</span><span><span class="code">@mini1</span> 0 waiting, 2 running</span>') \
              + hostrow("mini2", "ok", "local, openshell", "22s", "", "rf", '<span class="faint">No doctor result yet</span><span><span class="code">@mini2</span> 0 waiting, 1 running</span>')
    return card("Hosts", f'<ul class="hosts">{rows}</ul>', end=btn("Pause fleet", "danger", "pause"), sub="3 beating", id_="p-hosts")

def overview(clear=False):
    kpis = f'<div class="cards-4">{needs_card(clear, resident=not clear)}{inline_card(clear)}{running_card(clear)}{spend_card(clear)}</div>'
    body = tl_card(ROWS_CLEAR if clear else ROWS_PROBLEM) + f'<div class="cols"><div class="stack">{caps_card()}</div><div class="stack">{waitlists(clear)}{hosts_card(clear)}</div></div>'
    title = "Overview"
    sub = "All clear. 4 jobs running, nothing needs you." if clear else ""
    agent_writes = card("Agent writes today", '<p class="kpi"><b>3</b><span>confirmed applied writes</span></p><p class="card__sub">mini1, UTC today; local audit only</p><a class="link" href="#">Open this host’s agent audit history</a><p class="card__sub">The history includes earlier days. Incomplete evidence is labelled partial; unavailable is never zero.</p>', id_="p-agent-writes")
    return shell("Overview", kpis + residents_row(clear) + agent_writes + body, title, sub=sub, end=FILTERS, parked=0 if clear else 1)

OVERVIEW_LOCAL_CSS += RESIDENTS_CSS

if __name__ == "__main__":
    write("OverviewScreen", card_marker("Screens", 1520, 1440, "Overview with problems: what needs you, what is in line and on what it waits, runs by project"),
          "Overview", overview(False), OVERVIEW_LOCAL_CSS)
    write("OverviewAllClear", card_marker("Screens", 1400, 1440, "Overview when nothing needs you"), "Overview, all clear", overview(True), OVERVIEW_LOCAL_CSS)
    write("OverviewPhone", card_marker("Screens, phone", 2900, 390, "Overview at 390px: the same cards, one column"), "Overview on a phone", overview(False), OVERVIEW_LOCAL_CSS)
    print("overview written")
