"""Residents (#1136, built): long-running services an operator reviewed, supervised by their worker outside the job
slots. The fixture's two residents and the helpers every residents card draws with; since #1167 the cards themselves
(ResidentsScreen, ResidentDetail, ResidentsViewer, ResidentsPhone, and the calmer ResidentsCompact, ResidentPage and
ResidentPageStates beside them) are written by gen_resident_page.py, from one layout. Writes no card. Pulse kit. It
reads fixture.RESIDENTS and never imports gen_fleet or gen_fleet2 (they write their cards when imported)."""
from pulse import *
from fixture import RESIDENTS

def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")

def code(t): return f'<span class="code">{E(t)}</span>'
def mem(m): return f"{int(m[:-1]) / 1024:g} GiB" if m.endswith("m") else f"{m[:-1]} GiB"
def cores(c): return f"{c} cores"
def mins(s): return f"{s // 60}m" if s % 60 == 0 else f"{s}s"
def utc(day, hm):
    """A time as the console writes one (`timeHtml`): the date, the minute and the zone."""
    return f'<time datetime="{day}T{hm}Z">{day} {hm} UTC</time>'

TODAY, YESTERDAY = "2026-10-08", "2026-10-07"
TRIAGE, LABELER = RESIDENTS["triage"], RESIDENTS["labeler"]

# The console's words for each state (`RESIDENT_STATE_WORDS`): a tone, a glyph and a word. A resident holds no slot, so
# blue here means its container is up, not that it fills a slot.
STATE = {
    "starting": ("idle", "hourglass", "Starting"),
    "running": ("running", "running", "Running"),
    "restarting": ("attention", "rerun", "Restarting"),
    "paused": ("attention", "pause", "Paused"),
    "crash-loop": ("failed", "failed", "Crash loop"),
    "stopped": ("idle", "cancel", "Stopped"),
    "refused": ("refused", "refused", "Refused"),
    "elsewhere": ("idle", "fleet", "Runs elsewhere"),
}
# What each closed state means, and its one action (`RESIDENT_STATE_MEANING`), in `RESIDENT_STATES`' order; a refused
# resident's action names what a person does (#1167).
MEANING = [
    ("starting", "Its lease is held and its hold and network are being made; its container is not up yet.", "Pause"),
    ("running", "Its container is up and, where it declares a heartbeat, beating.", "Pause"),
    ("restarting", "Between a crash or a missed beat and its next start, inside the backoff.", "Pause"),
    ("paused", "Stopped by a person's pause, after an exit 2, or while the fleet's kill switch holds; a pause of its own stays until a person resumes it.", "Resume, or Fleet's resume for the kill switch"),
    ("crash-loop", "Stopped: a failure would have been one restart more than its window allows.", "Resume"),
    ("stopped", "Not running for a planned reason: its worker is stopping, or its entry was removed.", "none"),
    ("refused", "Its entry or this host cannot serve it now, for the closed reason it names; its worker tries again on its own.", "Fix what its card says to fix: the next try starts it"),
    ("elsewhere", "Its lease is held by a worker other than the one its entry names, or its holder's name is one two workers carry, and that holder has not reported it yet: the holder runs it, and a worker without its lease starts nothing. Once the holder reports, its own state shows, with who holds the lease. Worker names must be unique.", "none"),
]

def sbadge(state):
    tone, glyph, word = STATE[state]
    return f'<span class="badge tone-{tone}">{ic(glyph)}{word}</span>'

def tabs(cur):
    """The Fleet views tab row (`fleetTabs`), on every Fleet view: on a resident's page neither tab is current."""
    return fleet_tabs(cur)

def keys(r): return ", ".join(code(k) for k in sorted(r["keys"]))
def held(r):
    """Whether today's hold is spent: the worker's word (the day ledger's mark, `spent` here), never settled plus held."""
    return r["side"] == "model" and r.get("hold_spent_at") is not None

# A model side on a spent day, as the console says it once on each page (`HOLD_SPENT_TEXT`).
HOLD_SPENT = "it runs without its model key until 00:00 UTC"

def act(r, operator=True, sm=True):
    """A resident's one action (`residentAction`): Resume over a stored pause, else Pause; none for a viewer."""
    if not operator:
        return ""
    if r["state"] == "crash-loop":
        return btn("Resume", "paid", "play", sm=sm)
    return btn("Pause", "ghost", "pause", sm=sm)

# The residents' stylesheets as #1136 drew them: OverviewResidents and ResidentPageFlow (proposed) still draw with them.
CSS = """
.rs-kp { display: flex; flex-wrap: wrap; gap: 6px; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
#p-rs-spend .pbar { margin: 0 0 var(--space-3); }
.rs-needs { display: grid; gap: 8px; }
.rs-need { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border-radius: var(--radius-md); background: var(--attention-tint); }
.rs-need p { font-size: 14px; line-height: 20px; color: var(--ink); }
.rs-need .tile { background: var(--surface); }
.rs-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
.rs-card { display: grid; align-content: start; gap: 12px; }
.rs-card--held { box-shadow: inset 0 0 0 1.5px var(--attention); }
.rs-head { display: flex; align-items: center; gap: 10px; }
.rs-head h2 { font-size: 16px; font-weight: 700; }
.rs-head .badge { margin-left: auto; }
.rs-purpose { font-size: 16px; line-height: 23px; font-weight: 650; color: var(--ink); }
.rs-where { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.rs-where b { color: var(--ink); }
.rs-rows { display: grid; gap: 6px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); }
.rs-row { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 8px; align-items: start; font-size: 13px; line-height: 19px; }
.rs-row dt { color: var(--ink-muted); font-weight: 650; }
.rs-row dd { margin: 0; min-width: 0; color: var(--ink); }
.rs-row dd .faint { margin-left: 6px; }
.rs-v { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; min-width: 0; }
.rs-v small { flex-basis: 100%; font-size: 12px; color: var(--ink-muted); }
.rs-v .code, .rs-model .code { white-space: normal; overflow-wrap: anywhere; font-size: 12px; }
.rs-models { display: grid; gap: 2px; justify-items: start; }
.rs-model { display: inline-flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.rs-model small { font-size: 11px; font-weight: 700; color: var(--ink-muted); }
.rs-m { display: grid; grid-template-columns: 84px minmax(0, 1fr) auto; gap: 10px; align-items: center; font-size: 12px; color: var(--ink-muted); }
.rs-m .pbar { width: 100%; display: block; }
.rs-m b { color: var(--ink); font-variant-numeric: tabular-nums; }
.rs-m--none { grid-template-columns: 84px minmax(0, 1fr); }
.rs-held { display: flex; flex-wrap: wrap; }
.rs-held .chip, .rs-kp .chip { height: auto; min-height: 26px; padding: 4px 10px; white-space: normal; }
.rs-act { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.rs-st td:first-child { white-space: nowrap; }
@media (max-width: 1100px) { .rs-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .rs-need { grid-template-columns: auto minmax(0, 1fr); }
  .rs-need > .btn, .rs-need > form { grid-column: 2; justify-self: start; }
  .rs-st td.act { grid-column: 1 / -1; text-align: left; }
}
"""

# ======================================================================== a resident's page
SEGMENTS = [  # segment, started, ended, reason code, its words, reserved, settled, basis
    (41, (TODAY, "06:41"), (TODAY, "14:52"), "hold-spent", "Hold spent", "$3.16", "$3.16", "per-call"),
    (40, (TODAY, "00:00"), (TODAY, "06:41"), "missed-heartbeat", "No beat in time", "$4.00", "$0.84", "per-call"),
    (39, (YESTERDAY, "18:48"), (TODAY, "00:00"), "segment-end", "The day ended", None, None, None),
    (38, (YESTERDAY, "11:16"), (YESTERDAY, "18:48"), "crashed", "No verified exit line", "$2.98", "$2.98", "reservation"),
    (37, (YESTERDAY, "00:00"), (YESTERDAY, "10:02"), "paused", "Paused", "$4.00", "$1.02", "per-call"),
]

def tbl(caption, heads, rows):
    """The console's stacked table (`ui.tbl` with `stack`): a phone label per cell from its column; a cell given as
    `(class, markup)` is the kit's flagged cell (`id`: the job, kept on one line)."""
    th = "".join(f'<th scope="col"{" class=" + chr(34) + "num" + chr(34) if num else ""}>{h}</th>' for h, num in heads)
    def td(i, c):
        cls, c = c if isinstance(c, tuple) else ("num" if heads[i][1] else "", c)
        return f'<td{" class=" + chr(34) + cls + chr(34) if cls else ""} data-l="{heads[i][0]}">{c}</td>'
    trs = "".join("<tr>" + "".join(td(i, c) for i, c in enumerate(r)) + "</tr>" for r in rows)
    return f'<div class="tbl-wrap"><table class="tbl tbl--stack"><caption class="sr">{caption}</caption><thead><tr>{th}</tr></thead><tbody>{trs}</tbody></table></div>'

FEED = [  # time, event, job, fields as the console writes them (`feedFields`): ids and closed codes only
    ("12:43", "ended", "gh-03a9", "trigger 3, target github:acme/api#122, outcome completed, costMicros 250000, budgetReservedMicros 2000000"),
    ("12:31", "started", "gh-03a9", "trigger 3, target github:acme/api#122, venue local, attempt 1"),
    ("09:45", "ended", "gh-444c", "trigger 3, target github:acme/api#120, outcome completed, costMicros 300000, budgetReservedMicros 2000000"),
    ("09:31", "started", "gh-444c", "trigger 3, target github:acme/api#120, venue local, attempt 1"),
]

def entry_text():
    """The entry as the triggers file holds it, two spaces deep, each secret's value replaced (`residentEntryText`)."""
    t = TRIAGE
    x = t["exchange"]
    q = lambda v: f'"{v}"'
    secret = q("(a secret reference, not shown)")
    lines = [
        "{", '  "triage": {',
        f'    "purpose": {q(t["purpose"])},', f'    "image": {q(t["image"])},', f'    "command": {q(t["command"])},',
        f'    "folder": {q(t["folder"])},', f'    "worker": {q(t["worker"])},', f'    "venue": {q(t["venue"])},',
        f'    "memory": {q(t["memory"])},', f'    "cpus": {t["cpus"]},',
        '    "heartbeat": {', f'      "missedAfterSeconds": {t["heartbeat"]}', "    },",
        '    "egress": [', *[f"      {q(h)}{',' if i < len(t['egress']) - 1 else ''}" for i, h in enumerate(t["egress"])], "    ],",
        '    "reads": {', '      "triggers": [', *[f"        {n}" for n in t["reads"]["triggers"]], "      ],",
        '      "repos": [', *[f"        {q(r)}{',' if i < len(t['reads']['repos']) - 1 else ''}" for i, r in enumerate(t["reads"]["repos"])], "      ]", "    },",
        '    "exchange": {', f'      "with": {q(x["partner"])},', f'      "out": {q(x["out"])},', f'      "in": {q(x["into"])}', "    },",
        '    "models": [', *[f"      {q(m)}{',' if i < len(t['models']) - 1 else ''}" for i, (m, _) in enumerate(t["models"])], "    ],",
        '    "secrets": {', *[f"      {q(k)}: {secret}{',' if i < len(t['keys']) - 1 else ''}" for i, k in enumerate(t["keys"])], "    },",
        f'    "dayHoldUsd": {q(t["day_hold"])},', f'    "project": {q(t["project"])}',
        "  }", "}",
    ]
    return "\n".join(lines)

AUDIT = [  # when, event, detail as the console writes it: segment, kind, reason, by and generation, where the row has them
    ((TODAY, "14:52"), "start", "segment 42, by mini2, generation 7"),
    ((TODAY, "14:52"), "stop", "segment 41, reason hold-spent, by mini2, generation 7"),
    ((TODAY, "06:41"), "start", "segment 41, by mini2, generation 7"),
    ((TODAY, "06:41"), "stop", "segment 40, reason missed-heartbeat, by mini2, generation 7"),
    ((TODAY, "00:00"), "start", "segment 40, by mini2, generation 7"),
    ((TODAY, "00:00"), "stop", "segment 39, reason segment-end, by mini2, generation 7"),
    ((YESTERDAY, "18:48"), "start", "segment 39, by mini2, generation 7"),
    ((YESTERDAY, "18:48"), "stop", "segment 38, reason crashed, by mini2"),
    ((YESTERDAY, "11:16"), "start", "segment 38, by mini2, generation 6"),
    ((YESTERDAY, "10:02"), "stop", "segment 37, reason paused, by mini2, generation 6"),
    ((YESTERDAY, "10:02"), "pause", "kind person, by mini2, generation 6"),
]
AUDIT_ICON = {"start": "play", "stop": "cancel", "pause": "pause", "resume": "play"}

DETAIL_CSS = """
.titlebar__end { display: flex; align-items: center; gap: 10px; }
.rd-kp { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
#p-rd-spend .pbar { margin: 0 0 var(--space-3); }
.rd-why { display: block; font-size: 13px; line-height: 18px; color: var(--ink); max-width: 260px; }
.rd-code { display: block; margin-top: 2px; font-size: 11.5px; color: var(--ink-muted); }
.rd-how { font-size: 12px; line-height: 17px; color: var(--ink-muted); max-width: 260px; }
.rd-foot { display: flex; gap: 8px; align-items: flex-start; padding: var(--space-3) var(--space-5) var(--space-4); border-top: 1px solid var(--line); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.rd-foot .ic { flex: none; margin-top: 2px; }
.rd-fields { font-family: var(--font-mono); font-size: 12px; color: var(--ink-muted); }
.tbl td > time { white-space: nowrap; }
.fact dd .code { white-space: normal; overflow-wrap: anywhere; font-size: 12px; }
.fact dd small { display: block; margin-top: 2px; font-size: 12px; color: var(--ink-muted); }
pre.rd-entry { display: block; margin: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12px; line-height: 18px; white-space: pre; overflow-x: auto; max-width: 100%; }
.rd-entry-n { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-3); font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rd-entry-n .ic { flex: none; margin-top: 2px; color: var(--ink); }
.rd-entry-n b { color: var(--ink); }
.rd-act { display: inline-flex; align-items: center; gap: 6px; font-weight: 650; color: var(--ink); }
@media (max-width: 760px) {
  .titlebar__end { flex-wrap: wrap; }
  .rd-why, .rd-how { max-width: none; }
  .rd-foot { padding: var(--space-3) var(--space-4) var(--space-4); }
  .tbl.tbl--stack td > time { white-space: normal; }
}
"""
