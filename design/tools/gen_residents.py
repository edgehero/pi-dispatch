"""Residents (#1136, built): long-running services an operator reviewed, supervised by their worker outside the job
slots. Four cards, drawn as the console renders them (`admin/src/console/panels/residents.mjs`): ResidentsScreen (the
Residents tab of Fleet, `/fleet/residents`), ResidentDetail (one resident's page, `/fleet/resident?name=`),
ResidentsViewer and ResidentsPhone. Pulse kit. It reads fixture.RESIDENTS and never imports gen_fleet or gen_fleet2
(they write their cards when imported)."""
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
# What each closed state means, and its one action (`RESIDENT_STATE_MEANING`), in `RESIDENT_STATES`' order.
MEANING = [
    ("starting", "Its lease is held and its hold and network are being made; its container is not up yet.", "Pause"),
    ("running", "Its container is up and, where it declares a heartbeat, beating.", "Pause"),
    ("restarting", "Between a crash or a missed beat and its next start, inside the backoff.", "Pause"),
    ("paused", "Stopped by a person's pause, after an exit 2, or while the fleet's kill switch holds; a pause of its own stays until a person resumes it.", "Resume, or Fleet's resume for the kill switch"),
    ("crash-loop", "Stopped: a failure would have been one restart more than its window allows.", "Resume"),
    ("stopped", "Not running for a planned reason: its worker is stopping, or its entry was removed.", "none"),
    ("refused", "Its entry or this host cannot serve it now, for the closed reason it names.", "Pause, then fix what it names"),
    ("elsewhere", "Its lease is not this worker's: another worker of the same name holds it, or this worker lost it and stopped the resident, so this one starts nothing. Worker names must be unique.", "none"),
]

def sbadge(state):
    tone, glyph, word = STATE[state]
    return f'<span class="badge tone-{tone}">{ic(glyph)}{word}</span>'

def tabs(cur):
    """The Fleet views tab row (`fleetTabs`), on every Fleet view: on a resident's page neither tab is current."""
    return fleet_tabs(cur)

def meter(value, cap, label):
    """The console's meter (`ui.meter`): the bed, the fill and the 80% hold line, red at the hold."""
    pct = value / cap
    tone = "ok" if pct < .8 else ("attention" if pct < 1 else "failed")
    return (f'<svg class="pbar tone-{tone}" height="8" role="meter" aria-valuenow="{round(pct * 100)}" aria-valuemin="0" aria-valuemax="100" aria-label="{label}">'
            f'<rect class="pbar__bed" width="100%" height="8" rx="4"/><rect class="pbar__fill" width="{min(pct, 1) * 100:.1f}%" height="8" rx="4"/>'
            f'<line class="pbar__hold" x1="80%" x2="80%" y1="-3" y2="11"/></svg>')

def model_list(r):
    return '<span class="rs-models">' + "".join(f'<span class="rs-model">{code(m)}{"<small>decisions</small>" if kind == "decisions" else ""}</span>' for m, kind in r["models"]) + "</span>"

def keys(r): return " ".join(code(k) for k in sorted(r["keys"]))
def partner(r): return f'with <a href="#" class="code">{r["exchange"]["partner"]}</a>'
def held(r):
    """Whether today's hold is spent: the worker's word (the day ledger's mark, `spent` here), never settled plus held."""
    return r["side"] == "model" and r.get("hold_spent_at") is not None

# A model side on a spent day, everywhere the console says it (`HOLD_SPENT_TEXT`).
HOLD_SPENT = "it runs without its model key until 00:00 UTC"

def act(r, operator=True, sm=True):
    """A resident's one action (`residentAction`): Resume over a stored pause, else Pause; none for a viewer."""
    if not operator:
        return ""
    if r["state"] == "crash-loop":
        return btn("Resume", "paid", "play", sm=sm)
    return btn("Pause", "ghost", "pause", sm=sm)

# ======================================================================== ResidentsScreen, Viewer and Phone
def rows_of(r, operator):
    if r["state"] == "running":
        seg = f'<b>{r["uptime"]}</b>, since {utc(TODAY, r["since"])}'
        beat = f'<b>{r["beat"]}</b> ago <span class="faint">missed after {mins(r["heartbeat"])}</span>'
    else:
        seg = '<span class="faint">no segment running</span>'
        beat = f'<span class="faint">no beat read</span> <span class="faint">missed after {mins(r["heartbeat"])}</span>'
    # A stored pause or a crash loop clears the count and none is counted while it is stopped: the state, not a number.
    restarts = (f'<span class="faint">{STATE[r["state"]][2]}: none are counted while it is stopped</span>' if r["state"] in ("paused", "crash-loop")
                else f'<b>{r["restarts_window"]}</b> in {r["restart"][1]} minutes <span class="faint">stops past {r["restart"][0]}</span>')
    rows = [("Segment", seg), ("Heartbeat", beat), ("Restarts", restarts)]
    if r["side"] == "model":
        rows.append(("Models", model_list(r)))
        if operator:
            rows.append(("Keys", f'<span class="rs-v">{keys(r)} <small>{"not in its container: today&#39;s hold is spent, so " + HOLD_SPENT if held(r) else "by name, resolved at each container start"}</small></span>'))
    else:
        f = r["forge"]
        rows.append(("Forge", f'<span class="rs-v">{code(f["profile"])} on {f["host"]}<small>a renewable operator profile</small></span>' if operator
                     else f'<span class="rs-v">a write token on {f["host"]}</span>'))
    rows.append(("Exchange", partner(r)))
    return rows

def rcard(name, r, operator=True):
    """One resident as the console's card draws it (`residentCard`)."""
    if r["side"] == "model":
        # The meter fills what is settled; held money is said apart, and nothing is left to say on a spent day.
        money = (f'<p class="rs-m"><span>Spend today</span>{meter(float(r["spent"]), float(r["day_hold"]), "Spend today: $" + r["spent"] + " settled, of $" + r["day_hold"])}<b>${r["spent"]} of ${r["day_hold"]}</b></p>'
                 + (f'<p class="rs-held">{chip("Hold spent: " + HOLD_SPENT, "attention", "key")}</p>' if held(r) else ""))
    else:
        money = '<p class="rs-m rs-m--none"><span>Spend today</span><span class="faint">none: it calls no model</span></p>'
    return f"""<section class="card rs-card{' rs-card--held' if held(r) else ''}" aria-labelledby="rs-{name}">
  <div class="rs-head"><h2 id="rs-{name}" class="code">{name}</h2>{sbadge(r["state"])}</div>
  <p class="rs-purpose">{E(r["purpose"])}</p>
  <p class="rs-where">{ic("fleet", "ic ic--sm")}<b>{r["host"]}</b>{venue(r["venue"])}{tag(r["project"])}<span>{mem(r["memory"])}, {cores(r["cpus"])}, no job slot</span></p>
  <dl class="rs-rows">{''.join(f'<div class="rs-row"><dt>{k}</dt><dd>{v}</dd></div>' for k, v in rows_of(r, operator))}</dl>
  {money}
  <div class="rs-act">{btn("Open", "", "chev-r")}{act(r, operator)}</div>
</section>"""

def kpis():
    """The four numbers. Reserved counts triage alone: a resident stopped in a crash loop reserves nothing."""
    t = TRIAGE
    return f"""<div class="cards-4">
{card("Residents", '<p class="kpi"><b>2</b><span>on mini2</span></p><p class="rs-kp">1 with model keys, 1 with a forge credential</p>', id_="p-rs-count")}
{card("Running", f'<p class="kpi"><b>1</b><span>now</span></p><p class="rs-kp">{chip("1 hold spent: " + HOLD_SPENT, "attention", "key")}</p>', id_="p-rs-running")}
{card("Spend today", f'<p class="kpi"><b>${t["spent"]}</b><span>settled of ${t["day_hold"]} in day holds</span></p>{meter(float(t["spent"]), float(t["day_hold"]), "Spend today: $4.00 settled, of $4.00 in day holds")}<p class="rs-kp">Settled segment by segment; a new hold opens at 00:00 UTC.</p>', id_="p-rs-spend")}
{card("Reserved on mini2", f'<p class="kpi"><b>{mem(t["memory"])}</b><span>and {cores(t["cpus"])}</span></p><p class="rs-kp">Taken from mini2&#39;s budget before any job is admitted. No job slot.</p>', id_="p-rs-reserved")}
</div>"""

def needs(operator=True):
    """Crash loops first, then refusals, exits 2 and holds spent, each with its sentence and its one action (`residentNeeds`)."""
    rows = [
        ("failed", "failed", "labeler", "stopped in a crash loop: it failed more often than its restart window allows", "crash-loop",
         btn("Resume", "paid", "play") if operator else btn("Open", "", "chev-r")),
        ("attention", "key", "triage", "spent its day hold: " + HOLD_SPENT, "hold-spent", btn("Open", "", "chev-r")),
    ]
    lis = "".join(f'<li class="rs-need"><span class="tile tile--sm tone-{tone}">{ic(glyph, "ic ic--sm")}</span><div><p><b class="code">{n}</b> {said}'
                  f'{(" " + code(reason)) if reason and operator else ""}</p></div>{action}</li>' for tone, glyph, n, said, reason, action in rows)
    return card("Needs a look", f'<ul class="rs-needs">{lis}</ul>', sub="crash loops first, then refusals, exits 2 and holds spent", id_="p-rs-needs")

def resident_grid(operator=True):
    return f'<section id="p-rs-list" data-panel><div class="rs-grid">{rcard("triage", TRIAGE, operator)}{rcard("labeler", LABELER, operator)}</div></section>'

def states_card():
    rows = "".join(f'<tr><td data-l="">{sbadge(s)}</td><td class="wide" data-l="">{E(say)}</td><td class="act" data-l="">{E(a)}</td></tr>' for s, say, a in MEANING)
    table = (f'<div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><caption class="sr">Every state a resident can show</caption>'
             f'<thead><tr><th scope="col">State</th><th scope="col">What it means</th><th scope="col" class="act">Its one action</th></tr></thead><tbody>{rows}</tbody></table></div>')
    return card("Every state", table, sub="what each means, and its one action", flush=True, id_="p-rs-states")

# Resume, previewed for labeler after its crash loop: the action's own lines (`resident-resume`), as the confirm slot
# opens them after the panel that asked.
L = LABELER
RESUME = confirm("paid", "Resume resident labeler, from its entry as the triggers file reads now", [
    f"It is stopped by a stored pause: a crash loop: it failed more often than its restart window allows, by mini2 at {TODAY} {L['stopped_at']} UTC",
    f"Admits labeler from its entry in the triggers file as it reads now (entry {L['entry_digest']}), so an entry narrowed while it was stopped comes back narrow; its restarts count from 0",
    f"It gets its forge token again (profile {L['forge']['profile']} on {L['forge']['host']}) and calls no model",
    "Clears only labeler&#39;s pause, and only if it is still the one shown here; the fleet&#39;s queues and the other residents are unchanged",
    "Audited as resident-resume",
], "Pause labeler again", "Resume labeler")

TITLE_SUB = "Long-running services you reviewed, each supervised by its worker outside the job slots, with one kind of credential."

def screen():
    inner = (f'<div class="stack"><section id="p-rs-tabs" data-panel>{tabs("Residents")}</section></div>' + kpis()
             + f'<div class="stack">{needs()}{RESUME}{resident_grid()}{states_card()}</div>')
    return shell("Fleet", inner, "Residents", sub=TITLE_SUB)

def viewer():
    note = (f'<section id="p-rs-viewer" data-panel><p class="collapsed">{ic("eye", "ic ic--sm")}<b>Viewer.</b> '
            "You see each resident&#39;s state, host, segments, heartbeat, restarts and spend, and on its page the job lines its feed copy holds, a job&#39;s folder by its last part. "
            "Its entry and its own folders, the credentials it holds by name, its egress hosts, the reason codes behind its state and behind each segment&#39;s end, its audit rows, and Pause and Resume are for operators.</p></section>")
    inner = (f'<div class="stack"><section id="p-rs-tabs" data-panel>{tabs("Residents")}</section>{note}</div>' + kpis()
             + f'<div class="stack">{needs(False)}{resident_grid(False)}{states_card()}</div>')
    return shell("Fleet", inner, "Residents", sub=TITLE_SUB, role="viewer")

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

# ======================================================================== ResidentDetail
SEGMENTS = [  # segment, started, ended, reason code, its words, reserved, settled, basis
    (41, (TODAY, "06:41"), (TODAY, "14:52"), "hold-spent", "Hold spent", "$3.16", "$3.16", "per-call"),
    (40, (TODAY, "00:00"), (TODAY, "06:41"), "missed-heartbeat", "No beat in time", "$4.00", "$0.84", "per-call"),
    (39, (YESTERDAY, "18:48"), (TODAY, "00:00"), "segment-end", "The day ended", None, None, None),
    (38, (YESTERDAY, "11:16"), (YESTERDAY, "18:48"), "crashed", "No verified exit line", "$2.98", "$2.98", "reservation"),
    (37, (YESTERDAY, "00:00"), (YESTERDAY, "10:02"), "paused", "Paused", "$4.00", "$1.02", "per-call"),
]

def settled_words(reason, reserved, basis):
    """How a segment settled, in the console's words (`settledWords`): a reservation names a cause only where the summary
    carries one (a crashed segment's), and only the bound part of a per-call settlement is capped."""
    if reserved is None:
        return "No model key: it held no dollars"
    if basis == "reservation":
        return "At its reservation" + (": its holder was gone, so no verified exit line" if reason == "crashed" else "")
    return "Per call: its answered calls, plus each unanswered or in-flight call&#39;s pre-call bound, that bound part capped at its reservation"

def money(m): return '<span class="faint">none</span>' if m is None else m

def tbl(caption, heads, rows):
    """The console's stacked table (`ui.tbl` with `stack`): a phone label per cell from its column; a cell given as
    `(class, markup)` is the kit's flagged cell (`id`: the job, kept on one line)."""
    th = "".join(f'<th scope="col"{" class=" + chr(34) + "num" + chr(34) if num else ""}>{h}</th>' for h, num in heads)
    def td(i, c):
        cls, c = c if isinstance(c, tuple) else ("num" if heads[i][1] else "", c)
        return f'<td{" class=" + chr(34) + cls + chr(34) if cls else ""} data-l="{heads[i][0]}">{c}</td>'
    trs = "".join("<tr>" + "".join(td(i, c) for i, c in enumerate(r)) + "</tr>" for r in rows)
    return f'<div class="tbl-wrap"><table class="tbl tbl--stack"><caption class="sr">{caption}</caption><thead><tr>{th}</tr></thead><tbody>{trs}</tbody></table></div>'

def segments_card():
    rows = [[str(n), utc(*a), utc(*b), f'<span class="rd-why">{words}</span><span class="code rd-code">{why}</span>', money(res), money(st),
             f'<span class="rd-how">{settled_words(why, res, basis)}</span>'] for n, a, b, why, words, res, st, basis in SEGMENTS]
    table = tbl("Segments, newest first", [("Segment", False), ("Started", False), ("Ended", False), ("Why it ended", False), ("Reserved", True), ("Settled", True), ("How it settled", False)], rows)
    foot = ('<p class="rd-foot">With a verified exit line a segment settles at what its answered calls cost, plus the pre-call bound of each call '
            'left unanswered or in flight, that bound part capped at its reservation. Without one, or with one that cannot say what its calls cost, '
            'it settles at its reservation. From Valkey, so every host shows them.</p>')
    return card("Segments", table + foot, sub="one container each, newest first; each reserves before it starts", flush=True, id_="p-rd-segments")

FEED = [  # time, event, job, fields as the console writes them (`feedFields`): ids and closed codes only
    ("12:43", "ended", "gh-03a9", "trigger 3, target github:acme/api#122, outcome completed, costMicros 250000, budgetReservedMicros 2000000"),
    ("12:31", "started", "gh-03a9", "trigger 3, target github:acme/api#122, venue local, attempt 1"),
    ("09:45", "ended", "gh-444c", "trigger 3, target github:acme/api#120, outcome completed, costMicros 300000, budgetReservedMicros 2000000"),
    ("09:31", "started", "gh-444c", "trigger 3, target github:acme/api#120, venue local, attempt 1"),
]

def feed_card():
    rows = [[utc(TODAY, tm), code(ev), ("id", f'<span class="code"><a href="#">{j}</a></span>'), f'<span class="rd-fields">{f}</span>'] for tm, ev, j, f in FEED]
    table = tbl("Lifecycle lines in its copy, newest first", [("At", False), ("Event", False), ("Job", False), ("Fields", False)], rows)
    note = (f'<p class="rd-foot">{ic("info", "ic ic--sm")}<span>Mounted read-only at /feed. Each host keeps its own feed, so a job another host '
            'admitted is in that host&#39;s feed, not in this copy.</span></p>')
    return card("Lifecycle feed", table + note, sub="ids and closed codes only, newest first", flush=True, id_="p-rd-feed")

def holds_card():
    t = TRIAGE
    rows = [
        ("Image", code(t["image"])),
        ("Command", code(t["command"])),
        ("Runs on", f'<b>{t["host"]}</b> {venue(t["venue"])}<small>no job slot</small>'),
        ("Reserved", f'{mem(t["memory"])}, {cores(t["cpus"])}<small>hard limits, under the residents&#39; own slice</small>'),
        ("Models", model_list(t)),
        ("Keys", f'<span class="rs-v">{keys(t)}</span>'),
        ("Exchange", partner(t)),
        ("Restarts", f'{t["restart"][0]} within {t["restart"][1]} minutes are allowed; one more stops it'),
        ("Project", tag(t["project"])),
        ("Lease", f'held by {t["host"]}, generation {t["lease"]}'),
    ]
    return card("What it holds", facts(rows, 1), sub="from its entry and its worker", id_="p-rd-holds")

def egress_card():
    t = TRIAGE
    rows = [
        ("Network", f'{code("pi-resident-triage-net")}<small>internal, with the host proxy only</small>'),
        ("Hosts", f'<span class="rs-v">{" ".join(code(h) for h in t["egress"])} <small>CONNECT to port 443 only, and only these</small></span>'),
    ]
    return card("Egress", facts(rows, 1), sub="what it may reach", id_="p-rd-egress")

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

def entry_card():
    note = (f'<p class="rd-entry-n">{ic("shield", "ic ic--sm")}<span><b>Only a person changes this, in the triggers file.</b> The console shows it and has '
            'no control to change it, and its own writes to the file carry it through untouched. A change to the entry restarts the resident from it.</span></p>')
    return card("Its entry, as reviewed", f'<pre class="code rd-entry">{E(entry_text())}</pre>' + note, sub="read-only", id_="p-rd-entry")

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

def audit_card():
    rows = [[utc(*w), f'<span class="rd-act">{ic(AUDIT_ICON[a], "ic ic--sm")}{a}</span>', d] for w, a, d in AUDIT]
    table = tbl("Its audit rows, newest first", [("At", False), ("What", False), ("Detail", False)], rows)
    foot = ('<p class="rd-foot">From mini2&#39;s resident audit file: its worker&#39;s own rows, and the pauses and resumes made with pi-dispatch resident on that host. '
            'A pause or resume made in the console is in the console&#39;s audit log, not here: a person&#39;s pause shows here as its worker&#39;s stop, reason paused.</p>')
    return card("Audit", table + foot, sub="starts, stops, pauses and resumes, newest first", flush=True, id_="p-rd-audit")

def detail():
    t = TRIAGE
    k = f"""<div class="cards-4">
{card("Segment", f'<p class="kpi"><b>{t["uptime"]}</b><span>since {utc(TODAY, t["since"])}</span></p><p class="rd-kp">Segment {t["segment"]}. It ends at 00:00 UTC at the latest.</p>', id_="p-rd-segment")}
{card("Spend today", f'<p class="kpi"><b>${t["spent"]}</b><span>settled of its ${t["day_hold"]} day hold</span></p>{meter(float(t["spent"]), float(t["day_hold"]), "Spend today: $4.00 settled, of its $4.00 day hold")}<p class="rd-kp">Spent: {HOLD_SPENT}. UTC {TODAY}.</p>', id_="p-rd-spend")}
{card("Heartbeat", f'<p class="kpi"><b>{t["beat"]}</b><span>ago</span></p><p class="rd-kp">Missed after {mins(t["heartbeat"])}, which restarts it.</p>', id_="p-rd-beat")}
{card("Restarts", f'<p class="kpi"><b>{t["restarts_window"]}</b><span>in {t["restart"][1]} minutes</span></p><p class="rd-kp">One more than {t["restart"][0]} within the window stops it as a crash loop.</p>', id_="p-rd-restarts")}
</div>"""
    inner = (f'<div class="stack"><section id="p-rd-tabs" data-panel>{tabs(None)}</section></div>' + k +
             f'<div class="cols"><div class="stack">{segments_card()}{feed_card()}</div><div class="stack">{holds_card()}{egress_card()}</div></div>'
             + f'<div class="stack">{entry_card()}{audit_card()}</div>')
    end = f'{sbadge(t["state"])}{act(t, sm=False)}'
    return shell("Fleet", inner, "triage", sub=E(t["purpose"]), end=end, back="Residents")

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

STATUS_LINE = "**Built (#1136).**"

WHY = """**Why it works this way.**
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, from the moment it passes the fit check until it is refused, paused, stopped as a crash loop or stopped, and a resident starts only when one default job still fits beside it. A job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One trust population.** Its feed copy holds only the lines its entry's `reads` names, and what it keeps in its folder crosses authors only inside that population. That is the one thing the constitution's fourth container shape concedes; everything else a job's container keeps holds here too.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both, so a resident a hostile issue misleads can spend inside its hold or write as its App, not both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts, as that container's cost cap, and settles when it ends: with a verified exit line at its answered calls' cost plus the bound of each unanswered or in-flight call, that bound part capped at its reservation; without one at its reservation. A spent hold ends the segment, and the next container that day starts without the model key.
- **Resume needs Confirm; Pause does not.** Resume clears a stored pause of any kind (a person's, an exit 2's or a crash loop's), and only the one its preview showed: it admits the resident from its entry as the triggers file reads now and, on the model side, spends again against what is left of today's hold, which the preview says in dollars. A writer's resume spends no model money but gets its forge token again. Pause spends nothing, so an agent may make it alone (`dispatch_resident_pause`); `dispatch_resident_resume` waits for a person, as `dispatch_resume` does. A resident the fleet's kill switch stopped has no pause of its own: Fleet's resume starts it again.
- **The entry is read-only here.** Only a person widens a resident, by editing the triggers file. No console form, tool or worker path writes the block; the console's own writes carry it through untouched.
- **Host-local files.** A resident's feed copy and its audit file are on its own host. A console on another host does not read them and names the host that has them; the state, the pause, the lease and the segments come from Valkey and show everywhere.
- **The meter's stated limits.** Model calls go through the runner's meter and cost guard inside the container, so code in that container could call the provider with its key outside the meter, or write an exit line that under-reports. The bounds are the provider account's own limits, the segment's cap, and settlement at the reservation whenever the line does not verify (`OQ-062`)."""

if __name__ == "__main__":
    write("ResidentsScreen", card_marker("Fleet", 2330, 1440, "Residents, a tab of Fleet: what needs a look, one card per resident with its state, segment, beat, restarts, spend or credential and partner, a Resume preview, and every state with its one action"),
          "Residents", screen(), CSS)
    readme("ResidentsScreen", f"""
Residents, a tab of Fleet (`/fleet/residents`). A resident is a long-running service an operator reviewed: their own code in one container, which its worker starts, bounds, meters, renews credentials for, stops and shows, outside the job slots. The page leads with what needs a look, then shows each resident as one supervised thing.

{STATUS_LINE} The console draws it from the snapshot's `residents` (`INT-CONSOLE-STATE-API`, "Residents and the lifecycle feed"): the names of the triggers file's `residents` block, each joined with what its worker last said in Valkey.

**How a person uses it.**
- **The tabs.** Fleet and Residents; Residents is current, and the console's Fleet stays the active nav item.
- **The numbers.** How many residents there are, on which hosts and of which kind; how many run now, with a chip when a hold is spent; today's settled spend against the day holds as a meter, with money held for segments not settled yet said apart; and what residents reserve from mini2's budget (triage's 1 GiB and 0.5 cores: labeler, stopped in a crash loop, reserves nothing).
- **Needs a look.** Crash loops first, then refusals, exits 2 and holds spent, each with its sentence, its closed reason and its one action. Here labeler stopped in a crash loop and offers *Resume*; triage spent its $4.00 day hold and runs without its model key until 00:00 UTC, with *Open*.
- **The Resume preview** opens under the panel that asked. For labeler it names the stored pause and who stored it, admits labeler from its entry as the triggers file reads now (by the entry's digest), says it gets its forge token again and calls no model, and clears only that pause. Its Confirm says *Resume labeler*; the undo is *Pause labeler again*.
- **One card per resident.** Each shows:
  - its name, its state as a glyph and a word, and its purpose in one sentence;
  - its host and venue, its project, and the memory and cores it reserves (it holds no job slot);
  - its current segment's uptime and start, or that none is running; its heartbeat's age against when a beat counts as missed; and its restarts in the window against the number it may have, or, stopped by a pause or a crash loop, its state, since none is counted while it is stopped;
  - the models it may call, decision models marked as such (`openrouter/nace-ai/drex-max`, decisions), and its provider keys by name; or the forge credential profile it holds, by name;
  - its exchange partner, linked;
  - today's settled spend against its day hold as a meter (model side only), with the money held for a segment and, unless the day is spent, what is left said under it, and a chip when its worker says the hold is spent;
  - *Open*, and *Pause* or, over a stored pause, *Resume*.
- **Every state.** Each closed state (starting, running, restarting, paused, crash loop, stopped, refused, runs elsewhere) with what it means and its one action. A name in the block that no worker has written yet is *Not started yet*, never an error, and one with closed segments and no status in a day is *No word in a day*; a row Valkey did not answer is *Not known*, said once above the cards; a status older than its worker's write cadence allows is drawn as what its worker last said, with no live beat or uptime.

**Panels.** `p-rs-tabs`, `p-rs-count`, `p-rs-running`, `p-rs-spend`, `p-rs-reserved`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.**
- Per resident, from the worker's own reader (`readResidents`, `@edgehero/pi-dispatch/resident-view`): its `resident:status:<name>` (state, reason, host, when it was written, segment, heartbeat age, restarts), its pause row, its lease holder, its newest segments and, for a model side, today's spend from its day ledger with the day's spent mark.
- From its entry in the triggers file: purpose, host and venue, project, size, models, keys by name, forge profile, exchange partner, heartbeat and restart window.
- Per host: what its worker says its residents reserve (the registry row's `residentMemMiB`, `residentCpuCenti` and `residentCount`).
- For *Resume*: the stored pause, the entry's digest and what is left of today's hold, in the preview.

**Who sees what.** A viewer sees states, hosts, segments, beats, restarts, spend, models and partners, without key or profile names, the reason codes behind a state or a segment's end, *Pause* or *Resume* (ResidentsViewer). An agent reads the same rows as ids, times, counts and closed words, without purpose, entry, folders or egress hosts. Residents are written by hand in the triggers file; no page writes them.

{WHY}

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`: triage (model side: drex max for decisions and gpt-5, a $4.00 day hold spent at 14:52 UTC, 1 GiB and 0.5 cores, running) and labeler (writer: the profile acme-labeler-app on github.com, 0.5 GiB and 0.25 cores, stopped in a crash loop at 15:21 UTC), both on mini2, venue local, project api, with one exchange between them. The entry digest and the preview's times are sample.
""")

    write("ResidentDetail", card_marker("Fleet", 2850, 1440, "One resident in full: its segments and how each settled, the lifecycle lines it reads, what it holds and may reach, its entry as read-only text, and its audit rows"),
          "triage", detail(), DETAIL_CSS + CSS)
    readme("ResidentDetail", f"""
One resident in full (`/fleet/resident?name=`), here triage. The page answers what it is doing, what it has spent and why, and what it may reach and hold; its entry is shown as text that only a person changes.

{STATUS_LINE} The console draws it from the snapshot's resident row and, on the resident's own host, its feed copy and audit file (`DES-RESIDENT-SUPERVISOR`, `INT-RESIDENT-RUNTIME-CONTRACT`, `INT-JOB-LIFECYCLE-FEED`). A name the triggers file does not hold is a 404.

**How a person uses it.**
- **The title bar** gives its name, its purpose in one sentence, a way back to Residents, its state, and its one action (*Pause*, or *Resume* over a stored pause).
- **The tabs.** Fleet and Residents, neither current: this is one resident's page under them.
- **The numbers.** The current segment's uptime, number and the 00:00 UTC end; today's settled spend against its day hold, the money held for a segment, and what is left today unless its worker says the day is spent; the heartbeat's age and when a beat counts as missed; and the restarts in the window with what stops it.
- **Segments.** One row per closed container, newest first: its number, when it started and ended, why it ended in words and as its closed code, what it reserved, what it settled, and how: per call (answered cost, plus the bounds of calls unanswered or in flight, that bound part capped at the reservation), at its reservation (no verified exit line, or one that cannot say what its calls cost; the cause named only for a crashed segment, whose holder was gone), or no dollars at all (it ran without its model key). Here segment 38 has no verified exit line, because mini2's worker died, so it settled at its reservation; segment 39, that evening, had nothing left of the hold and ran without its key.
- **Lifecycle feed.** The lines its copy holds, newest first: time, event, job and fields, ids and closed codes only. Every job line names its trigger and target, so the copy is filtered line by line. A note says the copy is mounted read-only at /feed, and that each host keeps its own feed.
- **What it holds.** Its image by digest and its command, where it runs, what it reserves, its models and keys by name, its exchange, its restart window, its project and who holds its lease.
- **Egress.** Its own internal network with the host's proxy, and the hosts it may reach by CONNECT to port 443.
- **Its entry, as reviewed.** The entry from the triggers file as text, two spaces deep, with each secret reference replaced by a marker and no edit control, and the note that only a person changes it.
- **Audit.** Starts, stops, pauses, egress re-attaches, renewals and withdrawals from the host's resident audit file, newest first, each with its segment, kind or reason, worker and lease generation: its worker's own rows and the CLI's. A pause or resume made in the console is in the console's audit log, not here; a person's pause shows here as its worker's stop.

**Panels.** `p-rd-tabs`, `p-rd-segment`, `p-rd-spend`, `p-rd-beat`, `p-rd-restarts`, `p-rd-segments`, `p-rd-feed`, `p-rd-holds`, `p-rd-egress`, `p-rd-entry`, `p-rd-audit`.

**The server provides.**
- The resident's row from Valkey: its status, its pause, its lease and its segments (`resident:segments:<name>`, written as each segment closes).
- Its entry from the triggers file, and its text with each secret reference replaced (`residentEntryText`).
- On its own host only: its feed copy (`readResidentFeedCopy`) and its audit rows (`readResidentAuditRows`).
- **Across hosts.** A console on another host reads neither file: the feed and audit panels name mini2 as the host that holds them, with a link. The segments come from Valkey, so they show anywhere.

**Who sees what.** Operators only for the image, command, keys and forge profile by name, the egress hosts, the entry, why each segment ended and the audit; a viewer's version keeps the numbers, the state word, the segments without why each ended, the feed copy, the models and the lease, and says the rest is for operators. On a writer's page the credential row names its forge profile and its spend says it calls no model.

{WHY}

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`. The feed lines draw the fixture's runs gh-03a9 and gh-444c on mini2 (their costs and reserves as on Runs); their start times, the segment times and amounts, the lease generations, the audit rows and the entry's references are sample. The feed and audit panels are drawn as a console on mini2 shows them.
""")

    write("ResidentsViewer", card_marker("Fleet", 1310, 1440, "Residents as a viewer sees them: states, hosts, segments, beats, restarts and spend; no key or profile names, reasons, Pause or Resume"),
          "Residents, as a viewer", viewer(), CSS)
    readme("ResidentsViewer", f"""
Residents as a viewer sees them: what runs, where, for how long, whether it beats, and what it has spent. Nothing on it acts.

{STATUS_LINE} The viewer's version of ResidentsScreen, the same route.

**How a person uses it.**
- **One line under the tabs** says what is the operator's.
- **The numbers**, **Needs a look**, **one card per resident** and **Every state**, read as on the operator's page, with *Open* to a resident's page where an operator has *Pause* or *Resume*.

**Panels.** `p-rs-tabs`, `p-rs-viewer`, `p-rs-count`, `p-rs-running`, `p-rs-spend`, `p-rs-reserved`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.** The same rows as the operator's page (`residentsForRole`), without credential names, folders, egress hosts, the entry or the reason codes behind a state or a segment's end.

**Who sees what.** Left out for a viewer:
- *Pause* and *Resume*: each needing a look has *Open* instead;
- the names of the keys and the forge profile a resident holds (a card says "a write token on github.com");
- the closed reason beside a need, and why each segment ended on a resident's page;
- the entry, the egress hosts and the audit on the resident's page.

{WHY}

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
""")

    write("ResidentsPhone", card_marker("Phone", 3040, 390, "Residents on a phone: the same panels in one column, the tables stacked, and the page never scrolls sideways"),
          "Residents on a phone", screen(), CSS)
    readme("ResidentsPhone", f"""
Residents on a phone: the same page as ResidentsScreen at 390 px. The question on a phone is "is each one running, and has anything stopped or spent its hold", so the numbers and what needs a look come first.

{STATUS_LINE} The phone width of ResidentsScreen, the same route.

**How a person uses it.**
- **The tabs**, then **the numbers** in one column.
- **Needs a look**, each row's action under its sentence; the Resume preview opens under it, as on desktop.
- **One card per resident** in one column, as on desktop: state, purpose, host and reservation, segment, beat, restarts, spend or credential, partner, *Open* and *Pause* or *Resume*.
- **Every state** as a stacked table: each state's glyph and word, what it means, and its one action.
- Nothing scrolls the page sideways: a long model or key name wraps.

**Panels.** `p-rs-tabs`, `p-rs-count`, `p-rs-running`, `p-rs-spend`, `p-rs-reserved`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**Who sees what.** A viewer gets the same page without *Pause*, *Resume*, credential names and reason codes, as on ResidentsViewer.

{WHY}

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
""")
    print("residents written")
