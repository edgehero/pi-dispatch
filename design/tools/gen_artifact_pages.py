"""Kept pages inside the console (#1192): pin one to Overview, open an HTML page with its scripts in a sealed frame, and
let its buttons lead into pi-dispatch through the console's own previews.

A kept page is written by a job or a resident, and its words can come from anyone who can open an issue. So its
scripts run sealed twice: in a frame with no origin of its own (`sandbox="allow-scripts"`, never `allow-same-origin`),
and under the file's own `sandbox allow-scripts` policy, so it is sealed even opened by itself. No cookie, no storage,
nothing loaded or sent by address. A button on it can only post a message of a closed shape; the console then goes
somewhere, or opens that action's own preview for the signed-in person to confirm. The page never confirms anything.
The owner's answers to the issue's questions (2026-12-03) are in DECIDED.

Four cards:
- OverviewPins: Overview with a Pinned row: a resident's page in a frame, an image, a text file, and a pin whose file
  is no longer kept.
- ArtifactPage: triage's decisions.html opened inside the console, its scripts running in the sealed frame.
- ArtifactButtonPreview: a button on that page asks for an answer to triage's question; the console's preview opens.
- ArtifactStates: pin and unpin previews, where Pin sits, the frame's states, the message list, and who sees what."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS
from gen_residents import utc, TODAY
from gen_overview import (needs_card, inline_card, running_card, spend_card, residents_row, FILTERS, OVERVIEW_LOCAL_CSS)


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="ap-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


SCRIPTS = "PI_ARTIFACTS_SCRIPTS"     # the new setting (#1192, question 2)
LIMIT = 8                            # the pin limit, shared by people, agents and residents (question 1)
SEALED = "Runs sealed: no cookie, no console, nothing loaded or sent by address"

# ---------------------------------------------------------------- the page triage keeps: decisions.html
HOURS = [("09", 2), ("10", 3), ("11", 1), ("12", 4), ("13", 3), ("14", 5), ("15", 0)]
ROWS = [("acme/api#144", "bug, queue fix", "14:49"), ("acme/api#143", "docs", "14:40"), ("acme/api#142", "bug, queue fix", "14:21"),
        ("acme/api#141", "duplicate", "13:55")]


def bars(h=120, hover=5):
    """Decisions per hour, drawn by the page's own script: one bar hovered."""
    w, gap, top = 34, 14, max(n for _, n in HOURS)
    out = []
    for i, (hh, n) in enumerate(HOURS):
        x = 8 + i * (w + gap); bh = (n / top) * (h - 50) if n else 2; y = h - 20 - bh
        cls = "dp-bar dp-bar--on" if i == hover else "dp-bar"
        out.append(f'<rect class="{cls}" x="{x}" y="{y:.1f}" width="{w}" height="{bh:.1f}" rx="3"/>'
                   f'<text class="dp-ax" x="{x + w / 2}" y="{h - 5}" text-anchor="middle">{hh}</text>')
    hx = 8 + hover * (w + gap) + w / 2
    tip = (f'<g class="dp-tip"><rect x="{hx - 46}" y="2" width="92" height="22" rx="4"/>'
           f'<text x="{hx}" y="17" text-anchor="middle">14:00 · 5 sorted</text></g>')
    width = 8 + len(HOURS) * (w + gap)
    return f'<svg class="dp-chart" viewBox="0 0 {width} {h}" role="img" aria-label="Decisions per hour">{"".join(out)}{tip}</svg>'


def decisions_page(pressed=False, small=False):
    """The kept page as its own HTML draws it: its own type and colour, not the console's."""
    if small:
        return f'<div class="dp dp--small"><p class="dp-h">Decisions today</p>{bars(96)}</div>'
    rows = "".join(f'<tr><td>{i}</td><td>{s}</td><td>{t}</td></tr>' for i, s, t in ROWS)
    on = " dp-btn--on" if pressed else ""
    return f"""<div class="dp">
  <p class="dp-h">Decisions today</p>
  <p class="dp-s">18 sorted, 17 sent to labeler. Hover a bar; click a header to sort.</p>
  <div class="dp-tabs"><span class="dp-tab dp-tab--on">By hour</span><span class="dp-tab">By label</span></div>
  {bars()}
  <div class="dp-ask"><p><b>acme/api#140</b> reads as both a bug and a feature request.</p>
    <span class="dp-btn{on}">Queue a fix</span><span class="dp-btn">Queue a review</span><span class="dp-btn dp-btn--ghost">Leave it</span></div>
  <table class="dp-t"><thead><tr><th>Issue ▾</th><th>Sorted as</th><th>At</th></tr></thead><tbody>{rows}</tbody></table>
  <p class="dp-s"><span class="dp-link">Open run gh-03a9</span> · <span class="dp-link">Open labeler</span></p>
</div>"""


def frame(inner, name, height=None, label=True):
    st = ' data-h="pin"' if height else ""
    lab = (f'<p class="ap-frame__l">{sm("shield")}<span><b class="code">{name}</b> · its own scripts and look, in a sealed frame</span></p>' if label else "")
    return f'<div class="ap-frame">{lab}<div class="ap-frame__in"{st}>{inner}</div></div>'


# ---------------------------------------------------------------- OverviewPins
def pin(kind, name, where, body, foot, tone="", act=True, viewer=False):
    unpin = "" if viewer else btn("Unpin", "ghost", "minus")
    end = (btn("Open", "", "chev-r") if act else "") + unpin
    return f"""<li class="ap-pin{(' tone-' + tone) if tone else ''}">
  <div class="ap-pin__h">{sm(kind)}<b class="code">{name}</b><span class="ap-pin__w">{where}</span></div>
  <div class="ap-pin__b">{body}</div>
  <div class="ap-pin__f"><span>{foot}</span><span class="ap-pin__a">{end}</span></div>
</li>"""


THUMB = ('<svg class="ap-img" viewBox="0 0 240 135" role="img" aria-label="after.png">'
         '<rect width="240" height="135" rx="6" fill="var(--surface-2)"/><rect x="16" y="16" width="208" height="22" rx="4" fill="var(--line)"/>'
         '<rect x="16" y="50" width="120" height="12" rx="3" fill="var(--line)"/><rect x="16" y="70" width="160" height="12" rx="3" fill="var(--line)"/></svg>')
TEXT = ["PASS  checkout flow (12 steps)", "PASS  sign-in with a one-time link", "FAIL  export to CSV: timed out after 30s", "3 suites, 41 tests, 1 failed"]


def pins(viewer=False):
    items = [
        pin("folder", "decisions.html", "triage's page, mini2",
            frame(decisions_page(small=True), "decisions.html", height=150, label=False),
            f"Follows its latest copy. Pinned by triage itself, {utc(TODAY, '12:31')}.", viewer=viewer),
        pin("folder", "after.png", "gh-9575's file, mini1", THUMB, f"That one file, until its host's retention removes it. Pinned by ops, {utc(TODAY, '13:31')}.", viewer=viewer),
        pin("folder", "e2e-report.txt", "gh-9575's file, mini1",
            '<pre class="ap-txt">' + "\n".join(E(t) for t in TEXT) + '</pre>', f"That one file, until its host's retention removes it. Pinned by an agent, ops-bot, {utc(TODAY, '14:01')}.", viewer=viewer),
        pin("folder", "report.html", "gh-40a1's file, mini1",
            f'<p class="ap-gone">{line("idle", "info", "No longer kept: the host that keeps this run&#39;s files keeps no such file.")}</p>',
            f"That one file, until its host's retention removes it. Pinned by ops, {utc(TODAY, '14:31')}. The pin stays until someone unpins it.", tone="idle", act=False, viewer=viewer),
    ]
    sub = f"{len(items)} of {LIMIT}, the same on every console"
    return card("Pinned", f'<ul class="ap-pins">{"".join(items)}</ul>', sub=sub, id_="p-ov-pins")


def overview_pins():
    kpis = f'<div class="cards-4">{needs_card(False, resident=True)}{inline_card(False)}{running_card(False)}{spend_card(False)}</div>'
    return shell("Overview", kpis + residents_row(False) + pins(), "Overview", end=FILTERS)


# ---------------------------------------------------------------- ArtifactPage
def artifact_head():
    return (f'<div class="ap-strip">{line("ok", "shield", SEALED + ".")}'
            f'<span class="muted">Its buttons can open a run, a resident, a trigger, a host or a console page, or ask for an action, which opens that action&#39;s preview here.</span></div>')


def artifact_page(pressed=False, extra=""):
    end = btn("Pin to Overview", "", "plus", sm=False) + btn("Download", "ghost", sm=False)
    sub = f'triage&#39;s page on mini2 · updated {utc(TODAY, "15:30")} · 9 KB'
    inner = artifact_head() + extra + frame(decisions_page(pressed), "decisions.html")
    return shell("Fleet", inner, "decisions.html", sub=sub, end=end, back="triage")


# ---------------------------------------------------------------- ArtifactButtonPreview
def answer_preview(viewer=False):
    items = [
        "<b>Answer triage&#39;s question api-140-route: Queue a fix.</b> acme/api#140 reads as both a bug and a feature request.",
        f'<span class="ap-ask">{sm("attention")}<span>Asked by <b>decisions.html</b>, triage&#39;s page. The page chose this answer: check it is the one you mean.</span></span>',
        "The answer goes to triage&#39;s read-only /inbox and is audited as <b>question-answer</b>, with the page that asked.",
        "It starts no run and spends nothing.",
    ]
    if viewer:
        lis = "".join(f"<li>{i}</li>" for i in items)
        return f"""<div class="confirm ap-ro" role="region" aria-label="Preview">
  <p class="confirm__h">{ic('eye')}What the page asks for</p><ul class="confirm__list">{lis}</ul>
  <p class="confirm__undo">{sm('info')}Only an operator can confirm this. Nothing was sent.</p>
  <div class="confirm__act"><button class="btn btn--ghost" type="button">Close</button></div></div>"""
    return confirm("safe", "Answer triage's question", items, "none: triage may already have read it", "Confirm: send the answer")


def button_preview():
    pv = f'<section class="ap-pv" id="p-artifact-ask" data-panel aria-label="The page asks">{answer_preview()}</section>'
    return artifact_page(pressed=True, extra=pv)


# ---------------------------------------------------------------- ArtifactStates
PIN_PREVIEW = confirm("safe", "Pin decisions.html to Overview", [
    "<b>Every console shows it</b>, to every operator and viewer, until someone unpins it.",
    "It follows triage&#39;s latest copy of decisions.html. Its scripts run in the sealed frame, 150px high.",
    f"5 of {LIMIT} pins, shared by people, agents and residents. Audited as <b>artifact-pin</b>.",
], "Unpin it from Overview", "Confirm: pin it")
UNPIN_PREVIEW = confirm("safe", "Unpin report.html", [
    "It leaves Overview on every console. The file itself is not touched: mini1 already removed it.",
    "Audited as <b>artifact-unpin</b>.",
], "Pin it again from gh-40a1's Artifacts", "Confirm: unpin it")

FRAME_STATES = [
    ("ok", "shield", "Scripts on", f"{code(SCRIPTS + '=1')}: the page runs in the sealed frame, as above."),
    ("idle", "info", "Scripts off", f"{code('PI_ARTIFACTS_RENDER_HTML=1')} alone: drawn as a page with no scripts, as today. A pin shows it still."),
    ("idle", "info", "HTML off", "Neither setting: it opens as text, in the frame on its page and in a pin."),
    ("idle", "clock", "No longer kept", "The host removed it after its retention. The pin says so until someone unpins it."),
    ("attention", "attention", "Host not answering", "mini2 did not answer in time. The pin keeps its place and says so; the next draw asks again."),
    ("attention", "attention", "Messages dropped", "3 messages from this page dropped, never acted on: no shape the console takes, or an ask while another was open. Counted in this browser while the page is open."),
]

MESSAGES = [
    ('{"open": "run", "id": "gh-03a9"}', "Goes to the run's page."),
    ('{"open": "resident", "id": "labeler"}', "Goes to the resident's page."),
    ('{"open": "trigger", "id": 2}', "Goes to the trigger's page, by its index."),
    ('{"open": "host", "id": "mini2"}', "Goes to the host on Fleet."),
    ('{"open": "page", "id": "spend"}', "Goes to a console page: overview, runs, parked, fleet, spend, triggers or models."),
    ('{"action": "rerun", "body": {"jobId": "gh-03a9"}}', "Opens Re-run's preview, priced, as on the run's page."),
    ('{"action": "question-answer", "body": {...}}', "Opens the answer's preview, as on the resident's page."),
    ('{"action": "resident-pause", "body": {"name": "labeler"}}', "Opens Pause's preview."),
    ('{"action": "<any other>", "body": {...}}', "Opens that action's own preview, with the body the page sent. Not a setup action: its preview starts a sign-in."),
    ("Anything else", "Dropped and counted in this browser."),
]


def where_pin():
    run = (f'<li class="rowpill">{sm("folder")}<b class="code">after.png</b><span>184.2 KB, image</span>'
           f'<span class="ap-pinned">{sm("done")}Pinned</span><a class="rowpill__act" href="#">Open</a></li>'
           f'<li class="rowpill">{sm("folder")}<b class="code">e2e-report.txt</b><span>6.1 KB, text</span>'
           f'<a class="rowpill__act" href="#">Pin</a><a class="rowpill__act" href="#">Open</a></li>')
    res = (f'<li class="rowpill">{sm("folder")}<b class="code">decisions.html</b><span>{utc(TODAY, "15:30")}, 9 KB</span>'
           f'<a class="rowpill__act" href="#">Pin</a><a class="rowpill__act" href="#">Open</a></li>')
    return card("Where Pin sits", f'<p class="ap-h">gh-9575&#39;s Artifacts</p><ul class="rows">{run}</ul>'
                f'<p class="ap-h">triage&#39;s Pages</p><ul class="rows">{res}</ul>'
                '<p class="ap-foot">Open shows the file inside the console. Download stays on the file&#39;s own page.</p>',
                sub="each kept file and page", id_="p-artifact-pin-where")


def states_page():
    fs = table([("State", ""), ("What it shows", "")],
               [(f"row--{t}" if t == "attention" else "", [(line(t, g, n), "ap-sname"), (w, "")]) for t, g, n, w in FRAME_STATES],
               caption="Frame states", stack=True)
    ms = table([("The page posts", ""), ("The console", "")], [[(code(m), "ap-msg"), (w, "")] for m, w in MESSAGES],
               caption="Messages a page may send", stack=True)
    allow = facts([
        ("The frame", f'{code("sandbox=" + chr(34) + "allow-scripts" + chr(34))}, never {code("allow-same-origin")}: no cookie, no storage, no session'),
        ("Scripts and styles", "Inline only. Nothing loads by address"),
        ("Images", f"{code('data:')} only"),
        ("By address", f"Nothing: {code('connect-src')} none, no navigation away, no forms or popups"),
        ("Opened by itself", "Still sealed: the file's own answer carries the sandbox"),
        ("Framed by", "The console only"),
        ("Outside the policy", "WebRTC and DNS prefetch, which no policy closes: a page could tell a server it was opened, never anything of the console's"),
    ], 1)
    who = facts([
        ("Operator", "Sees pins, opens pages with their scripts, pins and unpins, and confirms what a button asks."),
        ("Viewer", "Sees pins and opens pages with their scripts. A button that asks for an action shows the preview with no Confirm."),
        ("Agent token", "Reads each pin&#39;s name and where it points, never the file. Pins and unpins with its tools, audited."),
        ("A resident", "Pins and unpins its own pages with its pin_page tool; its worker carries it out within a minute. A person&#39;s unpin holds for 7 days."),
    ], 1)
    left = (card("Pin", PIN_PREVIEW, sub="preview open", id_="p-artifact-pin")
            + card("Unpin", UNPIN_PREVIEW, sub="a file no longer kept", id_="p-artifact-unpin")
            + where_pin())
    right = (card("What the frame allows", allow, id_="p-artifact-frame")
             + card("A viewer presses the same button", answer_preview(viewer=True), id_="p-artifact-viewer")
             + card("Who sees what", who, id_="p-artifact-who"))
    inner = (f'<div class="cols ap-two"><div class="stack">{left}</div><div class="stack">{right}</div></div>'
             + card("How a kept page reads", fs, flush=True, sub="in a pin and on its page", id_="p-artifact-states")
             + card("What a page&#39;s button may send", ms, flush=True, sub="closed shapes; the console decides", id_="p-artifact-messages"))
    return shell("Fleet", inner, "Kept pages: states", sub="Pinning, the sealed frame, and what a page may ask the console.", back="triage")


CSS = COMMON_CSS + OVERVIEW_LOCAL_CSS + """
.ap-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.ap-st .ic { margin-top: 2px; flex: none; }
.ap-st > span { min-width: 0; overflow-wrap: anywhere; }
.ap-pins { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.ap-pin { display: grid; grid-template-rows: auto 1fr auto; gap: 10px; min-width: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); }
.ap-pin.tone-idle { background: transparent; box-shadow: inset 0 0 0 1px var(--line); }
.ap-pin__h { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; min-width: 0; font-size: 13px; }
.ap-pin__h .ic { color: var(--ink-muted); }
.ap-pin__w { font-size: 12px; color: var(--ink-muted); }
.ap-pin__b { min-width: 0; }
.ap-pin__f { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.ap-pin__f > span:first-child { flex: 1; min-width: 160px; }
.ap-pin__a { display: inline-flex; gap: 6px; }
.ap-img { display: block; width: 100%; max-width: 240px; height: auto; }
.ap-txt { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--surface); font-family: var(--font-mono); font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink); }
.ap-gone { padding: 10px 0; font-size: 13px; }
.ap-frame { border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line-strong); overflow: hidden; background: var(--surface); }
.ap-frame__l { display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-bottom: 1px solid var(--line); background: var(--surface-2); font-size: 12px; color: var(--ink-muted); }
.ap-frame__l .code { white-space: normal; overflow-wrap: anywhere; }
.ap-frame__in { overflow: hidden; }
.ap-frame__in > .dp { height: 100%; }
.ap-frame__in[data-h="pin"] { height: 150px; }
.rowpill__act + .rowpill__act { margin-left: 0; }
.ap-pin .ap-frame { box-shadow: inset 0 0 0 1px var(--line); }
.ap-strip { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px 14px; margin-bottom: var(--space-4); padding: 12px 16px; border-radius: var(--radius-md); background: var(--surface); font-size: 13px; line-height: 19px; }
.ap-pv { margin-bottom: var(--space-4); }
.ap-ask { display: inline-flex; gap: 6px; align-items: flex-start; color: var(--attention-ink); }
.ap-ask .ic { margin-top: 2px; flex: none; }
.ap-ro { box-shadow: inset 0 0 0 1px var(--line-strong); }
.ap-two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.ap-h { margin: 4px 0 8px; font-size: 12px; font-weight: 650; color: var(--ink-muted); }
.ap-h + .rows + .ap-h { margin-top: var(--space-4); }
.ap-foot { margin-top: 12px; font-size: 13px; color: var(--ink-muted); }
.ap-pinned { display: inline-flex; align-items: center; gap: 4px; color: var(--ok-ink); font-size: 12px; font-weight: 650; }
.ap-sname { white-space: nowrap; }
.ap-msg .code, #p-artifact-frame .code { white-space: normal; overflow-wrap: anywhere; }
#p-artifact-messages th:first-child { width: 46%; }
#p-artifact-states th:first-child { width: 24%; }
/* The kept page's own look: its type, its colour, not the console's. */
.dp { padding: 18px 20px; background: #fbfaf7; color: #2b2a26; font-family: Georgia, "Times New Roman", serif; font-size: 14px; line-height: 20px; }
.dp--small { padding: 10px 12px; }
.dp-h { font-size: 20px; line-height: 26px; font-weight: 700; }
.dp--small .dp-h { font-size: 14px; line-height: 18px; }
.dp-s { margin-top: 4px; color: #6b675e; font-size: 13px; }
.dp-tabs { display: flex; gap: 4px; margin: 12px 0 8px; }
.dp-tab { padding: 3px 10px; border-radius: 4px; font-size: 12.5px; color: #6b675e; }
.dp-tab--on { background: #2f5d50; color: #fff; }
.dp-chart { display: block; width: 100%; max-width: 360px; height: auto; }
.dp--small .dp-chart { max-width: 300px; }
.dp-bar { fill: #9fbfb4; }
.dp-bar--on { fill: #2f5d50; }
.dp-ax { fill: #6b675e; font: 11px Georgia, serif; }
.dp-tip rect { fill: #2b2a26; }
.dp-tip text { fill: #fff; font: 11px Georgia, serif; }
.dp-ask { margin: 14px 0; padding: 12px; border-left: 3px solid #b5862c; background: #f3efe4; }
.dp-ask p { margin-bottom: 8px; }
.dp-btn { display: inline-block; margin: 0 6px 6px 0; padding: 4px 10px; border-radius: 4px; background: #2f5d50; color: #fff; font-size: 13px; }
.dp-btn--ghost { background: transparent; color: #2f5d50; box-shadow: inset 0 0 0 1px #2f5d50; }
.dp-btn--on { box-shadow: 0 0 0 3px #b5862c; }
.dp-t { width: 100%; border-collapse: collapse; font-size: 13px; }
.dp-t th { text-align: left; padding: 6px 8px 6px 0; border-bottom: 2px solid #2b2a26; }
.dp-t td { padding: 6px 8px 6px 0; border-bottom: 1px solid #e3ded2; }
.dp-link { color: #2f5d50; text-decoration: underline; }
@media (max-width: 1100px) { .ap-two { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .ap-pins { grid-template-columns: minmax(0, 1fr); }
  .ap-sname { white-space: normal; }
  .ap-two .tbl--stack tr, #p-artifact-states .tbl--stack tr, #p-artifact-messages .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-artifact-states .tbl--stack td[data-l]::before, #p-artifact-messages .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
  .dp { padding: 14px; }
  .titlebar__end { flex-wrap: wrap; }
}
"""

DECIDED = f"""**Decided** (#1192, the owner's answers, 2026-12-03):
- Operators, fleet agents (their `dispatch_artifact_pin` tool) and residents (their `pin_page` tool, their own pages only) pin. A pin is fleet-wide, the same on every console, {LIMIT} in all.
- Scripts are a separate setting, `{SCRIPTS}=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open any action's preview but a setup one; a person confirms, never the page.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, sealed twice: the frame has no `allow-same-origin`, and the file's own answer carries `sandbox allow-scripts`."""

README = {
"OverviewPins": f"""Overview with a Pinned row: kept files and pages pinned by an operator, an agent or a resident, so a resident's daily report or the latest screenshot is the first thing the console shows.

**How a person uses it.**
- **Pinned** sits under the four numbers and Residents. Each pin is a card with its name, whose it is and its host:
  - an HTML page in a frame 150px high, its scripts running sealed (a chart can be hovered there too), with Open for the full view;
  - an image, drawn small;
  - text, in the same sealed frame;
  - anything else, a download.
- **Who pinned it** is under each pin: a person, an agent token by its name, or the resident itself.
- **A resident's page** follows its latest copy. **A run's file** is that one file; once its host's retention removes it, the pin says *No longer kept* and stays until someone unpins it.
- **Unpin** on each pin opens a preview (ArtifactStates). Pin sits beside Open in a run's Artifacts and a resident's Pages.
- On a phone the pins stack, one per row.

**Panels.** `p-needs`, `p-waiting`, `p-active`, `p-spend`, `p-ov-residents`, `p-ov-pins`.

**The server provides.** The pins from Valkey (each a host, a run or resident, a name and its kind), who pinned it and when, 8 at most. The browser fetches each file itself: a page or text in the sealed frame, an image, or a download link. A file no longer kept, or a host that did not answer, says so inside its frame.

**Who sees what.** Operators and viewers see the pins; only an operator sees Unpin. An agent reads each pin's name and where it points, never the file, and pins or unpins with its tools. A resident pins its own pages with its `pin_page` tool.

**Why it works this way.** Pins are few and shared so Overview stays one page everyone reads the same way. The frame is the same sealed frame as ArtifactPage, at a fixed height, so a pin cannot push Overview around.

{DECIDED}

**Fixture note.** The four numbers and Residents are OverviewScreen's. decisions.html and its time are triage's page as on ResidentPage; after.png and e2e-report.txt are gh-9575's, as on RunEnded. report.html from gh-40a1, the text lines and who pinned are sample data.
""",
"ArtifactPage": f"""A kept HTML page opened inside the console: the console's header and title around it, the page in a sealed frame where its scripts run.

**How a person uses it.**
- Open from a pin, a run's Artifacts or a resident's Pages. The title is the file's name; the line under it says whose it is, its host, when it was updated and its size. Back returns to the resident or run.
- **The strip** says what the frame allows in one line: scripts run sealed, with no cookie, no console and nothing loaded or sent by address. It also counts the messages a page sent that had no shape the console takes.
- **The page** runs its own scripts: here a chart with a hovered bar, tabs and a sortable table. It keeps its own look; the console draws nothing inside it.
- **Its buttons** can only post a message of a closed shape (ArtifactStates). Open run gh-03a9 goes to the run. Queue a fix asks for an answer to triage's question, and the console opens that action's own preview (ArtifactButtonPreview).
- **Pin to Overview** opens the pin preview. **Download** gives the bare file.

**Panels.** The title bar, the strip and the frame; the preview opens in `p-artifact-ask`.

**The server provides.** The file from the host that keeps it, at `/api/artifact/frame`, served with `sandbox allow-scripts`, scripts and styles inline only, `connect-src 'none'`, images from `data:` only, no forms, and `frame-ancestors 'self'`. The page is `/artifact?resident=triage&name=decisions.html` or `/artifact?id=gh-9575&name=…`.

**Who sees what.** Operators and viewers open the page and its scripts run for both. An agent token cannot open it (#1177).

**Why it works this way.** The page is written by a resident or a job, and its words can come from anyone who can open an issue. In a frame with `allow-scripts` and never `allow-same-origin`, and under its own `sandbox` policy, it runs as an opaque origin: no console cookie, no storage, no API call in the person's name, and nothing of the console's to send. Browsers leave WebRTC and DNS prefetch outside every policy, so a page could tell a server it was opened; it could send nothing its job could not.

{DECIDED}

**Fixture note.** decisions.html, its size and time are triage's page as on ResidentPage. Its contents, the hourly counts and its look are sample data; the rows are triage's latest decisions from its living page.
""",
"ArtifactButtonPreview": f"""A button on a kept page asks for an action; the console opens that action's own preview, and the person confirms or not.

**How a person uses it.**
- On decisions.html, Queue a fix (marked) posts `{{"action": "question-answer", "body": {{"questionId": "…", "generation": 1, "decision": "choice", "choice": "fix"}}}}`.
- The console checks the message's shape, and that it names an action that is not a setup one, then opens that action's own preview above the page, as on triage's page. The preview's own checks decide the rest.
- **The preview names the page that asked**, in the attention colour, and says the page chose the answer, so the person checks it is the one they mean.
- **Confirm** is ready a second after the preview opens, and only once the pointer is off the bar, so a click meant for the page cannot land on it. It sends the answer to triage's read-only /inbox, audited as `question-answer` with the page that asked (`asked`). Cancel sends nothing.
- One ask at a time: while a page's preview is open, another ask from a page is dropped and counted.

**Panels.** `p-artifact-ask` over the page.

**The server provides.** The same preview and 5-minute ticket as the question's own answer form, plus the asking page, named in the preview and kept for the audit line.

**Who sees what.** An operator confirms. A viewer who presses the same button sees what it asks for, with no Confirm (ArtifactStates). An agent cannot open the page.

**Why it works this way.** The page never confirms: it can only open a preview a person reads. A person-only action stays person-only, and the role of the person signed in decides, as everywhere else.

{DECIDED}

**Fixture note.** The question api-140-route and its choices are triage's, from `design/examples/resident-page.triage.json`, as on ResidentPage. triage writes the question's id (a digest of its name and the key) and generation into its page.
""",
"ArtifactStates": f"""Every state around a kept page: pinning and unpinning, where Pin sits, what the frame allows, how a page reads in each setting, the messages a page may send, and who sees what.

**How a person uses it.**
- **Pin.** A preview: every console shows it, to every operator and viewer, until unpinned; a resident's page follows its latest copy; the count against the limit, shared by people, agents and residents; audited as `artifact-pin`.
- **Unpin.** A preview: it leaves Overview everywhere and the file is not touched; audited as `artifact-unpin`. A person's unpin of a page its resident pinned holds it unpinned for 7 days.
- **Where Pin sits.** Beside Open in a run's Artifacts and a resident's Pages; a pinned file says Pinned.
- **What the frame allows.** One line each: the sandbox, inline scripts and styles, `data:` images, nothing by address, still sealed opened by itself, framed by the console only, and what no policy closes.
- **A viewer presses the same button.** The preview reads *What the page asks for* and says only an operator can confirm; nothing was sent.
- **How a kept page reads**: scripts on, scripts off (today's policy), HTML off (text), no longer kept, host not answering, messages dropped (counted, never acted on).
- **What a page's button may send.** Five ways to go somewhere, any action's preview but a setup one, and anything else dropped and counted.

**Panels.** `p-artifact-pin`, `p-artifact-unpin`, `p-artifact-pin-where`, `p-artifact-frame`, `p-artifact-viewer`, `p-artifact-who`, `p-artifact-states`, `p-artifact-messages`.

**The server provides.** The pins and the limit, the settings that decide how a page reads, and the previews' tickets. The dropped count is the browser's own, for as long as the page is open.

**Who sees what.** Operator: pins, unpins and confirms. Viewer: sees pins, opens pages with their scripts, reads what a button asks. Agent token: reads each pin's name and where it points, never the file; pins and unpins with its tools. Resident: pins and unpins its own pages with its tools.

**Why it works this way.** The shapes are closed so a page reaches only what the console decided to offer, and every action goes through the preview a person reads. Dropped messages are counted so a person can see a page trying.

{DECIDED}

**Fixture note.** The files are as on OverviewPins. The dropped count, the time and the console pages in the list are sample data. Action names are the console's own: `rerun`, `question-answer`, `resident-pause`.
""",
}

if __name__ == "__main__":
    write("OverviewPins", card_marker("Overview", 1500, 1440, "Overview with a Pinned row: a resident's page in a sealed frame, an image, text, and a pin whose file is gone"),
          "Overview with pins", overview_pins(), CSS)
    write("ArtifactPage", card_marker("Runs", 1100, 1440, "A kept HTML page inside the console: its scripts run in a sealed frame with no cookie, no console and nothing by address"),
          "decisions.html", artifact_page(), CSS)
    write("ArtifactButtonPreview", card_marker("Runs", 1500, 1440, "A page's button asks for an answer; the console opens the answer's own preview, naming the page that asked"),
          "decisions.html asks", button_preview(), CSS)
    write("ArtifactStates", card_marker("Runs", 2300, 1440, "Pin and unpin previews, what the frame allows, how a kept page reads, the message list, and who sees what"),
          "Kept pages: states", states_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("artifact page cards written")
