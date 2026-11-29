"""Residents (#1136, planned): long-running services an operator reviewed, supervised by their worker outside
the job slots. Four cards: ResidentsScreen (a tab of Fleet), ResidentDetail (one resident's segments, feed, egress,
entry and audit), ResidentsViewer and ResidentsPhone. Pulse kit. It reads fixture.RESIDENTS, which no built card reads,
and it never imports gen_fleet or gen_fleet2 (they write their cards when imported)."""
from pulse import *
from fixture import RESIDENTS

def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")

def code(t): return f'<span class="code">{E(t)}</span>'
def last_folder(p): return p.rstrip("/").rsplit("/", 1)[-1]
def mem(m): return f"{int(m[:-1]) / 1024:g} GiB" if m.endswith("m") else f"{m[:-1]} GiB"
def cores(c): return f"{c} cores"
def mins(s): return f"{s // 60}m" if s % 60 == 0 else f"{s}s"

TRIAGE, LABELER = RESIDENTS["triage"], RESIDENTS["labeler"]

# The closed states of DES-RESIDENT-SUPERVISOR, each as a tone, a glyph and a word. A resident holds no slot, so blue
# here means its container is up, not that it fills a slot.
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

def sbadge(state):
    tone, glyph, word = STATE[state]
    return f'<span class="badge tone-{tone}">{ic(glyph)}{word}</span>'

def fleet_tabs(cur="Residents"):
    """Residents is a tab of Fleet, drawn as the Spend and Triggers pages draw theirs: server-rendered links."""
    items = [("Fleet", "fleet"), ("Residents", "box")]
    return '<nav class="tabs rs-tabs" aria-label="Fleet views">' + "".join(
        f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{ic(i, "ic ic--sm")}{n}</a>'
        for n, i in items) + "</nav>"

def spend_meter(spent, hold):
    """Today's spend against the day hold, under the caps' one rule: ok, attention from 80%, failed at the hold."""
    n, cap = float(spent), float(hold)
    pct = n / cap
    tone = "ok" if pct < .8 else ("attention" if pct < 1 else "failed")
    val = f"${n:.2f} of ${cap:.2f}"
    return (f'<p class="rs-m"><span>Spend today</span><svg class="pbar tone-{tone}" height="8" role="meter" aria-valuenow="{int(pct * 100)}" '
            f'aria-valuemax="100" aria-label="Spend today: {val} day hold"><rect class="pbar__bed" width="100%" height="8" rx="4"/>'
            f'<rect class="pbar__fill" width="{max(min(pct, 1) * 100, 1.5):.1f}%" height="8" rx="4"/></svg><b>{val}</b></p>')

def model_list(r):
    return '<span class="rs-models">' + "".join(f'<span class="rs-model">{code(m)}<small>{kind}</small></span>' for m, kind in r["models"]) + "</span>"

def ex_line(r):
    x = r["exchange"]
    return f'with {code(x["partner"])}: writes {code(last_folder(x["out"]))}, reads {code(last_folder(x["into"]))}'

def rcard(name, r, operator=True):
    """One resident: purpose, where it runs and what it reserves, its segment, beat and restarts, its spend or its forge
    credential, its partner, and one action. A viewer's card holds back credential names, folders and the action."""
    held = r["side"] == "model" and r["spent"] == r["day_hold"]
    rows = [
        ("Segment", f'<b>{r["uptime"]}</b>, since {r["since"]} UTC'),
        ("Heartbeat", f'<b>{r["beat"]}</b> ago <span class="faint">missed after {mins(r["heartbeat"])}</span>'),
        ("Restarts", f'<b>{r["restarts_window"]}</b> in {r["restart"][1]} minutes <span class="faint">stops at {r["restart"][0]}</span>'),
    ]
    if r["side"] == "model":
        money = spend_meter(r["spent"], r["day_hold"])
        if held:
            money += f'<p class="rs-held">{chip("Hold spent at " + r["hold_spent_at"] + " UTC: no model key until 00:00 UTC", "attention", "key")}</p>'
        rows.append(("Models", model_list(r)))
        if operator:
            keys = " ".join(code(k) for k in r["keys"])
            rows.append(("Keys", f'<span class="rs-v">{keys}<small>{"not in this container since " + r["hold_spent_at"] + " UTC" if held else "in this container"}</small></span>'))
    else:
        money = '<p class="rs-m rs-m--none"><span>Spend today</span><span class="faint">none: it calls no model</span></p>'
        f = r["forge"]
        if operator:
            rows.append(("Forge", f'<span class="rs-v">{code(f["profile"])} on {f["host"]}<small>renewed {f["renewed"]} UTC, expires {f["expires"]} UTC</small></span>'))
        else:
            rows.append(("Forge", f'<span class="rs-v">a write token on {f["host"]}<small>renewed {f["renewed"]} UTC</small></span>'))
    rows.append(("Exchange", ex_line(r) if operator else "with " + code(r["exchange"]["partner"])))
    act = btn("Open", "", "chev-r") + (btn("Pause", "ghost", "pause") if operator else "")
    return f"""<section class="card rs-card{' rs-card--held' if held else ''}" aria-labelledby="rs-{name}">
  <div class="rs-head"><h2 id="rs-{name}" class="code">{name}</h2>{sbadge(r["state"])}</div>
  <p class="rs-purpose">{E(r["purpose"])}</p>
  <p class="rs-where">{ic("fleet", "ic ic--sm")}<b>{r["host"]}</b>{venue(r["venue"])}{tag(r["project"])}<span>{mem(r["memory"])}, {cores(r["cpus"])}, no job slot</span></p>
  <dl class="rs-rows">{''.join(f'<div class="rs-row"><dt>{k}</dt><dd>{v}</dd></div>' for k, v in rows)}</dl>
  {money}
  <div class="rs-act">{act}</div>
</section>"""

def needs(operator=True):
    """Crash loops lead, then holds spent: each with its sentence and its one action."""
    t = TRIAGE
    row = f"""<li class="rs-need">
  <span class="tile tile--sm tone-attention">{ic("key", "ic ic--sm")}</span>
  <div><p><b class="code">triage</b> spent its ${t["day_hold"]} day hold at {t["hold_spent_at"]} UTC</p>
    <p class="muted">It runs without its model key until 00:00 UTC, so only its deterministic work goes on. The next segment opens a new hold.</p></div>
  {btn("Open", "", "chev-r")}
</li>"""
    return card("Needs a look", f'<ul class="rs-needs">{row}</ul>', sub="crash loops first, then holds spent", id_="p-rs-needs")

def kpis():
    return f"""<div class="cards-4">
{card("Residents", '<p class="kpi"><b>2</b><span>on mini2</span></p><p class="rs-kp">1 with model keys, 1 with a forge credential</p>', id_="p-rs-count")}
{card("Running", f'<p class="kpi"><b>2</b><span>now</span></p><p class="rs-kp">{chip("1 hold spent", "attention", "key")}</p>', id_="p-rs-running")}
{card("Spend today", f'<p class="kpi"><b>$4.00</b><span>of $4.00 in day holds</span></p>{pbar(1, "failed", "Spend today: $4.00 of $4.00 in day holds", 8)}<p class="rs-kp">Settled segment by segment; a new hold opens at 00:00 UTC.</p>', id_="p-rs-spend")}
{card("Reserved on mini2", '<p class="kpi"><b>1.5 GiB</b><span>and 0.75 cores</span></p><p class="rs-kp">Taken from mini2\'s host budget before any job is admitted. No job slot.</p>', id_="p-rs-reserved")}
</div>"""

def resident_grid(operator=True):
    return f'<div class="rs-grid" id="p-rs-list" data-panel>{rcard("triage", TRIAGE, operator)}{rcard("labeler", LABELER, operator)}</div>'

# Every state a card can show, with the sentence it says and its one action. The refusals are the specs' closed codes.
STATES = [
    ("starting", "Reserving its hold and making its network. Its container is not up yet.", "", ""),
    ("running", "Running for 47m. Its last beat was 18s ago.", "", "pause"),
    ("restarting", "No beat for 2m, so it restarts in 10s: restart 2 of the 5 it may have in 10 minutes.", "", "pause"),
    ("paused", "Paused by ops at 10:02 UTC.", "", "resume"),
    ("paused", "Paused with the fleet: pi-jobs is paused, so it stopped, any forge credential withdrawn first. It starts again when the fleet resumes.", "", "fleet"),
    ("paused", "Stopped: it exited 2, a refusal a restart would not change.", "command-unregistered", "resume"),
    ("crash-loop", "Stopped: 5 restarts within 10 minutes. The last exited with code 1 at 13:58 UTC.", "", "resume"),
    ("stopped", "Stopped: the worker on mini2 is stopping. It starts again with the worker.", "", ""),
    ("refused", "Refused: the image does not declare resident. Build it from the job image and pin the new digest in triggers.json.", "image-capability", ""),
    ("refused", "Refused: mini2 would not fit one default job beside its 1 GiB and 0.5 cores.", "host-budget", "fleet"),
    ("refused", "Refused: this worker's release cannot give a resident its credentials yet, and the entry declares models.", "credentials-not-built", ""),
    ("elsewhere", "Another worker named mini2 holds its lease, so this one starts nothing. Worker names must be unique.", "", ""),
]
ACT = {"pause": lambda: btn("Pause", "ghost", "pause"), "resume": lambda: btn("Resume", "paid", "play"),
       "fleet": lambda: btn("Open Fleet", "ghost", "fleet"), "": lambda: '<span class="faint">none</span>'}

RESUME = confirm("paid", "Resume triage, from its entry as it reads now", [
    "Admits <b>triage</b> from its entry in triggers.json as the file reads now (entry <span class=\"code\">89ba6b85</span>), so an entry narrowed while it was stopped comes back narrow.",
    "Today's <b>$4.00</b> day hold is spent, so it starts a fresh container without its model keys and with a cost cap of $0.00: it spends nothing before 00:00 UTC. Its restarts count from 0.",
    "At 00:00 UTC its next segment opens a new <b>$4.00</b> hold, with <span class=\"code\">OPENROUTER_API_KEY</span> and <span class=\"code\">OPENAI_API_KEY</span>, and it spends again from then.",
    "Clears only triage's pause. The fleet's queues and labeler are unchanged.",
], "Pause triage", "Resume triage, $0.00 today")

def states_table():
    rows = "".join(f'<tr><td data-l="">{sbadge(s)}</td><td class="wide" data-l="">{E(say)}{(" " + code(c)) if c else ""}</td><td class="act" data-l="">{ACT[a]()}</td></tr>'
                   for s, say, c, a in STATES)
    return (f'<div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><caption class="sr">Every state a resident can show</caption>'
            f'<thead><tr><th scope="col">State</th><th scope="col">What its card says</th><th scope="col" class="act">Its one action</th></tr></thead><tbody>{rows}</tbody></table></div>')

def states_card(with_preview=True):
    body = states_table() + (f'<p class="rs-sh">Resume, previewed for triage after a crash loop</p>{RESUME}' if with_preview else "")
    return card("Every state", body, sub="what a resident's card says in each, and its one action", flush=True, id_="p-rs-states")

def screen():
    inner = fleet_tabs() + kpis() + needs() + resident_grid() + states_card()
    return shell("Fleet", inner, "Residents",
                 sub="Long-running services you reviewed, each supervised by its worker outside the job slots, with one kind of credential.",
                 end=btn("How to add one", "", "info", sm=False))

def viewer():
    note = (f'<p class="collapsed" id="p-rs-viewer" data-panel>{ic("eye", "ic ic--sm")}<b>Viewer.</b> '
            "You see each resident's state, host, segment, heartbeat, restarts and spend. "
            "The credentials it holds by name, its folders, its entry, why it stopped, and Pause and Resume are for operators.</p>")
    inner = fleet_tabs() + kpis() + note + needs(False) + resident_grid(False)
    return shell("Fleet", inner, "Residents",
                 sub="Long-running services, each supervised by its worker outside the job slots.", role="viewer")

# ---------------- ResidentsPhone ----------------
def phone():
    stats = f"""<section class="card rs-pbar" id="p-rs-count" data-panel aria-labelledby="rs-pbar-h">
  <div class="rs-pbar__h"><span class="tile tile--sm tone-running">{ic("box", "ic ic--sm")}</span><h2 id="rs-pbar-h">2 residents on mini2</h2></div>
  <dl class="rs-pstats">
    <div><dt>running</dt><dd>2</dd></div><div class="tone-attention"><dt>hold spent</dt><dd>1</dd></div>
    <div><dt>spend today</dt><dd>$4.00</dd></div><div><dt>reserved</dt><dd>1.5 GiB</dd></div>
  </dl>
  <p class="muted rs-pbar__s">Outside mini2's 2 job slots. Spend is against $4.00 in day holds.</p>
</section>"""
    plist = "".join(f'<li>{sbadge(s)}<span>{E(say)}{(" " + code(c)) if c else ""}</span></li>' for s, say, c, a in STATES)
    states = card("Every state", f'<ul class="rs-plist">{plist}</ul>', sub="what a resident's card says in each", id_="p-rs-states")
    inner = fleet_tabs() + stats + needs() + resident_grid() + states
    return shell("Fleet", inner, "Residents", sub="Long-running services, supervised outside the job slots.")

CSS = """
.rs-tabs { margin: var(--space-2) 0 var(--space-2); }
.rs-kp { display: flex; flex-wrap: wrap; gap: 6px; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
#p-rs-spend .pbar { margin: 0 0 var(--space-3); }
.rs-needs { display: grid; gap: 8px; }
.rs-need { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border-radius: var(--radius-md); background: var(--attention-tint); }
.rs-need p { font-size: 14px; line-height: 20px; color: var(--ink); }
.rs-need p.muted { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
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
.rs-held .chip { height: auto; min-height: 26px; padding: 4px 10px; white-space: normal; }
.rs-act { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.rs-st td:first-child { white-space: nowrap; }
.rs-st td .code { font-size: 12px; color: var(--ink-muted); }
.rs-sh { font-size: 13px; font-weight: 700; color: var(--ink); margin: var(--space-4) var(--space-5) var(--space-2); }
#p-rs-states .confirm { margin: 0 var(--space-5) var(--space-5); }
.rs-pbar { display: grid; gap: 10px; }
.rs-pbar__h { display: flex; align-items: center; gap: 10px; }
.rs-pbar__h h2 { font-size: 18px; line-height: 24px; font-weight: 750; }
.rs-pbar__s { font-size: 12px; line-height: 18px; }
.rs-pstats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.rs-pstats > div { display: grid; justify-items: center; gap: 2px; padding: 8px 4px; border-radius: var(--radius-md); background: var(--surface-2); text-align: center; }
.rs-pstats dd { order: -1; margin: 0; font-size: 16px; line-height: 22px; font-weight: 800; color: var(--ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.rs-pstats dt { font-size: 11px; line-height: 14px; color: var(--ink-muted); }
.rs-pstats .tone-attention dd, .rs-pstats .tone-attention dt { color: var(--attention-ink); }
.rs-plist { display: grid; gap: 10px; }
.rs-plist li { display: grid; gap: 4px; justify-items: start; font-size: 13px; line-height: 19px; color: var(--ink); }
.rs-plist .code { font-size: 12px; color: var(--ink-muted); white-space: normal; }
@media (max-width: 1100px) { .rs-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .rs-tabs { flex-wrap: nowrap; overflow-x: auto; }
  .rs-need { grid-template-columns: auto minmax(0, 1fr); }
  .rs-need > .btn { grid-column: 2; justify-self: start; }
  .rs-st td.act { grid-column: 1 / -1; text-align: left; }
  .rs-st td.act .faint { display: none; }
  .rs-sh { margin: var(--space-4) var(--space-4) var(--space-2); }
  #p-rs-states .confirm { margin: 0 var(--space-4) var(--space-4); }
}
"""

# ======================================================================== ResidentDetail
SEGMENTS = [  # day, segment, started, ended, state or reason code, why in words, reserved, settled, how it settled
    ("Today", 42, "14:52", "", "running", "", "$0.00", "held", "Settles when it ends. No model key, cost cap $0.00"),
    ("Today", 41, "06:41", "14:52", "hold-spent", "Hold spent", "$3.16", "$3.16", "Per call, capped at the reservation: $3.12 answered, $0.03 unanswered, $0.01 in flight"),
    ("Today", 40, "00:00", "06:41", "missed-heartbeat", "No beat for 2m", "$4.00", "$0.84", "Per call: $0.79 answered, $0.05 unanswered"),
    ("Yesterday", 39, "18:48", "00:00", "segment-end", "The day ended", "$0.00", "$0.00", "No model key: the day's hold was already settled"),
    ("Yesterday", 38, "11:16", "18:48", "crashed", "No verified exit line: mini2's worker died", "$2.98", "$2.98", "At its reservation, settled-crashed by mini2's next boot"),
    ("Yesterday", 37, "00:00", "10:02", "paused", "Paused by ops", "$4.00", "$1.02", "Per call: $1.02 answered"),
]

def segments_card():
    body, day = [], None
    for d, n, start, end, why, words, res, settled, how in SEGMENTS:
        if d != day:
            body.append(f'<tr class="rd-day"><th colspan="7" scope="colgroup">{d}, UTC</th></tr>')
            day = d
        if why == "running":
            ended, reason = '<span class="muted">running</span>', sbadge("running")
        else:
            tone = {"crashed": "failed", "hold-spent": "attention", "missed-heartbeat": "attention"}.get(why, "")
            reason = f'<span class="rd-why{(" tinted tone-" + tone) if tone else ""}">{E(words)}</span><span class="code rd-code">{why}</span>'
            ended = end
        body.append(f'<tr><td class="id" data-l="Segment">{n}</td><td class="when" data-l="Started">{start}</td><td class="when" data-l="Ended">{ended}</td>'
                    f'<td class="wide" data-l="">{reason}</td><td class="num" data-l="Reserved">{res}</td><td class="num" data-l="Settled">{f'<span class="muted">{settled}</span>' if why == "running" else f'<b>{settled}</b>'}</td>'
                    f'<td class="wide rd-how" data-l="">{E(how)}</td></tr>')
    table = (f'<div class="tbl-wrap"><table class="tbl tbl--stack rd-seg"><caption class="sr">Segments, newest first</caption><thead><tr>'
             f'<th scope="col">Segment</th><th scope="col">Started</th><th scope="col">Ended</th><th scope="col">Why it ended</th>'
             f'<th scope="col" class="num">Reserved</th><th scope="col" class="num">Settled</th><th scope="col">How it settled</th></tr></thead><tbody>{"".join(body)}</tbody></table></div>')
    foot = ('<p class="rd-foot">With a verified exit line a segment settles at what its answered calls cost, plus the pre-call bound of each call '
            'left unanswered or in flight, never above its reservation. Without one it settles at its reservation.</p>')
    return card("Segments", table + foot, sub="one container each, newest first; each reserves before it starts", flush=True, id_="p-rd-segments")

def holds_card():
    t = TRIAGE
    ref, digest = t["image"].split("@")
    rows = [
        ("Image", f'{code(ref)}<small>{code(digest[:19] + "…")}, declares resident</small>'),
        ("Command", code(t["command"])),
        ("Runs on", f'<b>{t["host"]}</b> {venue(t["venue"])}<small>no job slot</small>'),
        ("Reserved", f'{mem(t["memory"])}, {cores(t["cpus"])}<small>hard limits, under the residents\' own slice</small>'),
        ("Its folder", f'{code(last_folder(t["folder"]))}<small>mounted at /state, kept across restarts</small>'),
        ("Models", model_list(t)),
        ("Keys", f'<span class="rs-v">{" ".join(code(k) for k in t["keys"])}<small>from profile {code(t["profile"])}; not in this container since {t["hold_spent_at"]} UTC</small></span>'),
        ("Exchange", ex_line(t)),
        ("Restarts", f'5 within 10 minutes stop it; missed after {mins(t["heartbeat"])} without a beat'),
        ("Project", tag(t["project"])),
    ]
    return card("What it holds", facts(rows, 1), sub="from its entry and this container", id_="p-rd-holds")

def egress_card():
    t = TRIAGE
    rows = [
        ("Network", f'{code("pi-resident-triage-net")}<small>internal, with the host proxy only</small>'),
        ("Hosts", f'<span class="rs-v">{" ".join(code(h) for h in t["egress"])}<small>CONNECT to port 443 only, and only these</small></span>'),
        ("Grants", 'its hosts, granted at the proxy for its whole life, across segments<small>written again when the proxy is re-attached; no private endpoints</small>'),
        ("Proxy", '<span class="muted">not recreated since this container started</span>'),
    ]
    return card("Egress", facts(rows, 1), sub="what it may reach", id_="p-rd-egress")

FEED = [  # time, event, job, fields (ids, times, counts and closed codes only); every job line names its trigger and target
    ("12:43", "ended", "gh-03a9", "trigger 3, target github:acme/api#122, outcome completed, reason null, costMicros 250000, budgetReservedMicros 2000000"),
    ("12:31", "started", "gh-03a9", "trigger 3, target github:acme/api#122, host mini2, venue local, attempt 0"),
    ("09:45", "ended", "gh-444c", "trigger 3, target github:acme/api#120, outcome completed, reason null, costMicros 300000, budgetReservedMicros 2000000"),
    ("09:31", "started", "gh-444c", "trigger 3, target github:acme/api#120, host mini2, venue local, attempt 0"),
]

def feed_card():
    t = TRIAGE
    reads = " ".join([f'<span class="vtag">trigger {n}</span>' for n in t["reads"]["triggers"]] + [code(r) for r in t["reads"]["repos"]])
    rows = "".join(f'<tr><td class="when" data-l="">{tm}</td><td data-l="">{code(ev)}</td><td class="id" data-l=""><a href="#">{j}</a></td><td class="wide rd-fields" data-l="">{f}</td></tr>'
                   for tm, ev, j, f in FEED)
    table = (f'<div class="tbl-wrap"><table class="tbl tbl--stack rd-feed"><caption class="sr">Lifecycle lines in its copy, newest first</caption>'
             f'<thead><tr><th scope="col">UTC</th><th scope="col">Event</th><th scope="col">Job</th><th scope="col">Fields</th></tr></thead><tbody>{rows}</tbody></table></div>')
    copy = "4 lines today, of 61 in mini2's feed, mounted read-only at /feed"
    reads_v = f'<span class="rs-v">{reads}</span>'
    head = f'<div class="rd-pad">{facts([("It reads", reads_v), ("Its copy", copy)], 1)}</div>'
    note = (f'<p class="rd-foot">{ic("info", "ic ic--sm")}<span>Each host keeps its own feed. Forge jobs are admitted by the receiver on mini1, so their '
            f'admitted, deduplicated and dropped lines are in mini1\'s feed and not in this copy.</span></p>')
    return card("Lifecycle feed", head + table + note, sub="ids and closed codes only, newest first", flush=True, id_="p-rd-feed")

def entry_card():
    t = TRIAGE
    x = t["exchange"]
    keys = ", ".join(f'"{k}": "{v}"' for k, v in t["keys"].items())
    lines = [
        '"triage": {',
        f'  "purpose": "{t["purpose"]}",',
        f'  "image": "{t["image"]}",',
        f'  "command": "{t["command"]}", "folder": "{t["folder"]}",',
        f'  "worker": "{t["worker"]}", "venue": "{t["venue"]}", "memory": "{t["memory"]}", "cpus": {t["cpus"]},',
        f'  "egress": [{", ".join(chr(34) + h + chr(34) for h in t["egress"])}],',
        f'  "reads": {{ "triggers": [3], "repos": ["github:acme/api", "github:acme/api-docs"] }},',
        f'  "exchange": {{ "with": "{x["partner"]}", "out": "{x["out"]}", "in": "{x["into"]}" }},',
        f'  "models": [{", ".join(chr(34) + m + chr(34) for m, _ in t["models"])}],',
        f'  "secrets": {{ {keys} }}, "secretsProfile": "{t["profile"]}",',
        f'  "dayHoldUsd": "{t["day_hold"]}", "project": "{t["project"]}"',
        "}",
    ]
    d = diff("triggers.json, residents", [("ctx", ln) for ln in lines])
    note = (f'<p class="rd-entry-n">{ic("shield", "ic ic--sm")}<span><b>Only a person changes this, in triggers.json.</b> The console shows it and has no control '
            f'to change it, and its own writes to the file carry it through untouched. A change to the entry (now {code(t["entry_digest"])}) restarts triage from it.</span></p>')
    return card("Its entry, as reviewed", d + note, sub="read-only", id_="p-rd-entry")

AUDIT = [  # when, act, detail
    ("14:52", "start", "segment 42, without its model key, cost cap $0.00"),
    ("14:52", "stop", "segment 41, hold-spent, settled $3.16"),
    ("06:41", "start", "segment 41, keys OPENROUTER_API_KEY and OPENAI_API_KEY, cost cap $3.16"),
    ("06:41", "stop", "segment 40, missed-heartbeat, settled $0.84"),
    ("00:00", "start", "segment 40, cost cap $4.00"),
    ("00:00", "stop", "segment 39, segment-end"),
    ("yesterday 18:48", "start", "segment 39, without its model key, cost cap $0.00"),
    ("yesterday 18:48", "stop", "segment 38, crashed: settled at its reservation by mini2's boot sweep"),
    ("yesterday 11:16", "start", "segment 38, keys OPENROUTER_API_KEY and OPENAI_API_KEY, cost cap $2.98"),
    ("yesterday 11:16", "resume", "by ops, with Confirm"),
    ("yesterday 10:02", "stop", "segment 37, paused, settled $1.02"),
    ("yesterday 10:02", "pause", "by ops"),
]
AUDIT_ICON = {"start": "play", "stop": "cancel", "pause": "pause", "resume": "play"}

def audit_card():
    rows = "".join(f'<tr><td class="when" data-l="">{w}</td><td data-l=""><span class="rd-act">{ic(AUDIT_ICON[a], "ic ic--sm")}{a}</span></td><td class="wide" data-l="">{E(d)}</td></tr>'
                   for w, a, d in AUDIT)
    table = (f'<div class="tbl-wrap"><table class="tbl tbl--stack rd-audit"><caption class="sr">Its audit rows, newest first</caption>'
             f'<thead><tr><th scope="col">UTC</th><th scope="col">What</th><th scope="col">Detail</th></tr></thead><tbody>{rows}</tbody></table></div>')
    foot = '<p class="rd-foot">From mini2\'s resident audit file. A pause or resume made in the console is in its audit log too.</p>'
    return card("Audit", table + foot, sub="starts, stops, pauses and resumes, newest first", flush=True, id_="p-rd-audit")

def detail():
    t = TRIAGE
    k = f"""<div class="cards-4">
{card("Segment", f'<p class="kpi"><b>{t["uptime"]}</b><span>since {t["since"]} UTC</span></p><p class="rd-kp">Segment {t["segment"]}, the third today. It ends at 00:00 UTC at the latest.</p>', id_="p-rd-segment")}
{card("Spend today", f'<p class="kpi"><b>${t["spent"]}</b><span>of its ${t["day_hold"]} day hold</span></p>{pbar(1, "failed", "Spend today: $4.00 of its $4.00 day hold", 8)}<p class="rd-kp">Spent at {t["hold_spent_at"]} UTC. No model key until 00:00 UTC.</p>', id_="p-rd-spend")}
{card("Heartbeat", f'<p class="kpi"><b>{t["beat"]}</b><span>ago</span></p><p class="rd-kp">Missed after {mins(t["heartbeat"])}, which restarts it.</p>', id_="p-rd-beat")}
{card("Restarts", f'<p class="kpi"><b>{t["restarts_today"]}</b><span>today</span></p><p class="rd-kp">0 in the last 10 minutes. 5 within 10 minutes stop it.</p>', id_="p-rd-restarts")}
</div>"""
    held = banner("attention", "key", "Hold spent: running without its model key",
                  f'Its ${t["day_hold"]} day hold was spent at {t["hold_spent_at"]} UTC, so segment {t["segment"]} started with no model key and a cost cap of $0.00, '
                  'and its deterministic work goes on. At 00:00 UTC a new segment opens a new hold, with its keys.')
    inner = (fleet_tabs() + k + held +
             f'<div class="cols"><div class="stack">{segments_card()}{feed_card()}</div><div class="stack">{holds_card()}{egress_card()}</div></div>'
             + entry_card() + audit_card())
    end = f'{sbadge(t["state"])}{btn("Pause", "ghost", "pause", sm=False)}'
    return shell("Fleet", inner, "triage", sub=E(t["purpose"]), end=end, back="Residents")

DETAIL_CSS = """
.rs-tabs { margin: var(--space-2) 0 var(--space-2); }
.titlebar__end { display: flex; align-items: center; gap: 10px; }
.rd-kp { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
#p-rd-spend .pbar { margin: 0 0 var(--space-3); }
.rd-day th { position: static; padding: 14px var(--space-5) 8px; background: var(--surface-2); color: var(--ink); font-size: 12px; font-weight: 750; }
.rd-seg td { vertical-align: top; }
.rd-why { display: block; font-size: 13px; line-height: 18px; color: var(--ink); max-width: 260px; }
.rd-why.tinted { color: var(--tone-ink); font-weight: 650; }
.rd-code { display: block; margin-top: 2px; font-size: 11.5px; color: var(--ink-muted); }
.rd-how { font-size: 12px; line-height: 17px; color: var(--ink-muted); max-width: 260px; }
.rd-foot { display: flex; gap: 8px; align-items: flex-start; padding: var(--space-3) var(--space-5) var(--space-4); border-top: 1px solid var(--line); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.rd-foot .ic { flex: none; margin-top: 2px; }
.rd-pad { padding: 0 var(--space-5) var(--space-3); }
.rd-fields { font-family: var(--font-mono); font-size: 12px; color: var(--ink-muted); }
.rd-feed .code { font-size: 12px; }
.rs-v { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; min-width: 0; }
.rs-v small { flex-basis: 100%; font-size: 12px; color: var(--ink-muted); }
.rs-v .code, .rs-model .code, .fact dd .code { white-space: normal; overflow-wrap: anywhere; font-size: 12px; }
.fact dd small { display: block; margin-top: 2px; font-size: 12px; color: var(--ink-muted); }
.rs-models { display: grid; gap: 2px; justify-items: start; }
.rs-model { display: inline-flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.rs-model small { font-size: 11px; font-weight: 700; color: var(--ink-muted); }
.rd-entry-n { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-3); font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rd-entry-n .ic { flex: none; margin-top: 2px; color: var(--ink); }
.rd-entry-n b { color: var(--ink); }
.rd-act { display: inline-flex; align-items: center; gap: 6px; font-weight: 650; color: var(--ink); }
@media (max-width: 760px) {
  .rs-tabs { flex-wrap: nowrap; overflow-x: auto; }
  .titlebar__end { flex-wrap: wrap; }
  .rd-why, .rd-how { max-width: none; }
  .rd-day { display: block !important; padding: 0 !important; }
  .rd-day th { display: block; padding: 12px var(--space-4) 8px; }
  .rd-foot { padding: var(--space-3) var(--space-4) var(--space-4); }
  .rd-pad { padding: 0 var(--space-4) var(--space-3); }
}
"""

STATUS_LINE = "**Planned (#1136).** Only the job lifecycle feed it reads is built; nothing on this card is."

WHY = """**Why it works this way.**
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a resident starts only when one default job still fits beside it. A job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One trust population.** Its feed copy holds only the lines its entry's `reads` names, and what it keeps in its folder crosses authors only inside that population. That is the one thing the constitution's fourth container shape concedes; everything else a job's container keeps holds here too.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both, so a resident a hostile issue misleads can spend inside its hold or write as its App, not both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts, as that container's cost cap, and settles when it ends: with a verified exit line at its answered calls' cost plus the bound of each unanswered or in-flight call, never above its reservation; without one at its reservation. A spent hold ends the segment, and the next container that day starts without the model key.
- **Resume is paid.** It admits the resident from its entry as triggers.json reads now and, on the model side, reserves what is left of today's hold again (or, with today's hold spent, starts without its keys and spends nothing before 00:00 UTC), so it previews what it will spend and needs Confirm. A writer's resume spends no model money but gets its forge token again, so it needs Confirm too. Pause spends nothing, and stops in one order: a forge credential first, then the container (a model key leaves with it), grants, network, record, and the lease last.
- **The entry is read-only here.** Only a person widens a resident, by editing triggers.json. No console form, tool or worker path writes the block; the console's own writes carry it through untouched. The one unattended act is a pause.
- **The meter's stated limits.** Model calls go through the runner's meter and cost guard inside the container, so code in that container could call the provider with its key outside the meter, or write an exit line that under-reports. The bounds are the provider account's own limits, the segment's cap, and settlement at the reservation whenever the line does not verify (`OQ-062`)."""

if __name__ == "__main__":
    write("ResidentsScreen", card_marker("Planned and proposed", 2330, 1440, "Residents as a tab of Fleet: what needs a look, one card per resident with its state, segment, beat, restarts, spend or credential and partner, and every state with its one action"),
          "Residents", screen(), CSS)
    readme("ResidentsScreen", f"""
Residents as a tab of Fleet. A resident is a long-running service an operator reviewed: their own code in one container, which its worker starts, bounds, meters, renews credentials for, stops and shows, outside the job slots. The page leads with what needs a look, then shows each resident as one supervised thing.

{STATUS_LINE} It draws what the specs for issue #1136 propose (`REQ-RESIDENT-SERVICES`, `DES-RESIDENT-SUPERVISOR`, `INT-RESIDENTS-BLOCK`), which amend the constitution's container shapes. The console has no residents yet.

**How a person uses it.**
- **The tabs.** Fleet and Residents; Residents is current, and the console's Fleet stays the active nav item.
- **The numbers.** How many residents there are and of which kind, how many run now (and how many spent their hold), today's spend against the day holds, and what residents reserve from mini2's host budget.
- **Needs a look.** Crash loops first, then holds spent, each with its sentence and its one action. Here triage spent its $4.00 day hold at 14:52 UTC and runs without its model key until 00:00 UTC; *Open* shows its segments.
- **One card per resident.** Each shows:
  - its name, its state as a glyph and a word, and its purpose in one sentence;
  - its host and venue, its project, and the memory and cores it reserves (it holds no job slot);
  - its current segment's uptime, its heartbeat's age against when a beat counts as missed, and its restarts in the window against the number that stops it;
  - today's spend against its day hold as a meter (model side only), with a chip when the hold is spent;
  - the models it may call, decision models marked as such (`openrouter/nace-ai/drex-max`, decisions), and its provider keys by name; or the forge credential profile it holds, by name, with its renewal and expiry;
  - its exchange partner and which folder it writes and reads;
  - *Open*, and *Pause*.
- **Every state.** Each state a card can show (starting, running, restarting, paused by a person, by the fleet or after exit 2, crash loop, stopped, refused, runs elsewhere), with the sentence it says, its closed reason where it has one, and its one action. *Resume* is a paid act: its preview, drawn for triage after a crash loop on a day whose $4.00 hold is spent, says it admits from the entry as it reads now, starts without its model keys and spends nothing before 00:00 UTC, and opens a new $4.00 hold at 00:00 UTC; its button says so.

**Panels.** `p-rs-count`, `p-rs-running`, `p-rs-spend`, `p-rs-reserved`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.**
- Per resident, from `resident:status:<name>`: name, purpose, host, state as its closed word with its reason code, the current segment's start, the heartbeat's age, restarts in the window, today's spend against its hold, the credentials it holds by name and its exchange partner. From its entry: venue, project, models, exchange directories and reservation.
- Per host: what residents reserve from its budget.
- For *Resume*: the entry's digest as triggers.json reads now and what is left of today's hold, in the preview.

**Who sees what.** A viewer sees states, hosts, segments, beats, restarts and spend, without credential names, folders, reasons, *Pause* or *Resume* (ResidentsViewer). Residents are written by hand in triggers.json; *How to add one* shows the format.

{WHY}

**Fixture note.** This is a planned screen, and all of it is sample, from `RESIDENTS` in `tools/fixture.py`: triage (model side: drex max for decisions and gpt-5 for chat, a $4.00 day hold spent at 14:52 UTC, 1 GiB and 0.5 cores) and labeler (writer: the profile acme-labeler-app on github.com, 0.5 GiB and 0.25 cores), both on mini2, venue local, project api, with one exchange between them. The states' sentences, times and codes are examples.
""")

    write("ResidentDetail", card_marker("Planned and proposed", 2850, 1440, "One resident in full: its segments and how each settled, the lifecycle lines it reads, what it holds and may reach, its entry as read-only text, and its audit rows"),
          "triage", detail(), DETAIL_CSS)
    readme("ResidentDetail", f"""
One resident in full, here triage. The page answers what it is doing, what it has spent and why, and what it may reach and hold; its entry is shown as text that only a person changes.

{STATUS_LINE} It draws `DES-RESIDENT-SUPERVISOR`'s segments and settlement, `INT-RESIDENT-RUNTIME-CONTRACT`'s mounts and environment, and `INT-JOB-LIFECYCLE-FEED`'s per-resident copy, all proposed in issue #1136 (the feed itself is built; each resident's copy is not).

**How a person uses it.**
- **The title bar** gives its name, its purpose in one sentence, its state, and *Pause*.
- **The numbers.** The current segment's uptime, today's spend against its day hold, the heartbeat's age, and today's restarts with the window that stops it.
- **The banner** says the hold is spent: the segment started without its model key and a cost cap of $0.00, deterministic work goes on, and 00:00 UTC opens a new hold.
- **Segments.** One row per container, today's and yesterday's: its number, when it started and ended, why it ended in words and as its closed code, what it reserved, what it settled, and how: per call (answered cost, plus the bounds of calls unanswered or in flight, capped at the reservation) or at its reservation. Yesterday's segment 38 has no verified exit line, because mini2's worker died, so it settled at its reservation; the next segment that day had nothing left of the hold and ran without its keys.
- **Lifecycle feed.** What its copy reads (trigger 3 and two repositories), how many lines it holds of the host's, and the lines themselves: time, event, job and fields, ids and closed codes only. Every job line names its trigger and target, so the copy is filtered line by line, and an `ended` line carries the record's reason (none for these completed runs). A note says each host keeps its own feed, so forge admissions written by the receiver on mini1 are not in it.
- **What it holds.** Its image by digest, its command, where it runs and what it reserves, its folder by name, its models, its keys by name and whether this container has them, its exchange, its restart policy and its project.
- **Egress.** Its own internal network, the hosts it may reach by CONNECT to port 443, its grants (held for its whole life across segments, written again on a re-attach), and whether the proxy was recreated.
- **Its entry, as reviewed.** The entry from triggers.json as text, with no edit control, its digest, and the note that only a person changes it.
- **Audit.** Starts, stops, pauses and resumes, newest first, from the host's resident audit file: each segment's start and stop, with what it held and how it settled.

**Panels.** `p-rd-segment`, `p-rd-spend`, `p-rd-beat`, `p-rd-restarts`, `p-rd-segments`, `p-rd-feed`, `p-rd-holds`, `p-rd-egress`, `p-rd-entry`, `p-rd-audit`.

**The server provides.**
- The resident's status key, its segment records (`<logs>/residents/<name>.s<n>.json`: start, stop, reason, reservation, settlement, basis, ledger state) and its audit file (`<logs>/residents/audit/YYYY-MM.jsonl`).
- Its feed copy's filter and lines, read from `<residentsDir>/<name>/feed/`.
- Its entry from triggers.json, verbatim, with its digest; its network, hosts and grants.
- **Across hosts.** The console runs on mini1 and triage on mini2. Its segments come from Valkey (`resident:segments:<name>`, the newest 20, written when each segment closes), so they show anywhere. Its feed copy and audit file stay on mini2: a console on mini1 names mini2 as the host that holds them, and one on mini2 shows them.

**Who sees what.** Operators only for the entry, the keys and profiles by name, the folders, the reasons and the audit; a viewer's version keeps the numbers, the state word and the segments' times and amounts. On a writer's page the credential row names its forge profile, and the audit lists each renewal and withdrawal of its token.

{WHY}

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`. The feed lines draw the fixture's runs gh-03a9 and gh-444c on mini2 (their costs and reserves as on Runs); their start times, the segment times and amounts, the audit rows, the 61 lines in mini2's feed and the entry's references are sample. The feed and audit panels are drawn as a console on mini2 shows them; a console on mini1 shows the segments the same way and, in place of those two panels, names mini2 as the host that holds them.
""")

    write("ResidentsViewer", card_marker("Planned and proposed", 1310, 1440, "Residents as a viewer sees them: states, hosts, segments, beats, restarts and spend; no credential names, folders, reasons, Pause or Resume"),
          "Residents, as a viewer", viewer(), CSS)
    readme("ResidentsViewer", f"""
Residents as a viewer sees them: what runs, where, for how long, whether it beats, and what it has spent. Nothing on it acts.

{STATUS_LINE} The viewer's version of ResidentsScreen, proposed in issue #1136.

**How a person uses it.**
- **The numbers**, **Needs a look** and **one card per resident**, read as on the operator's page, with *Open* to a resident's page.
- **One line under the numbers** says what is the operator's.

**Panels.** `p-rs-count`, `p-rs-running`, `p-rs-spend`, `p-rs-reserved`, `p-rs-viewer`, `p-rs-needs`, `p-rs-list`.

**The server provides.** The same rows as the operator's page, as ids, times, counts and closed words, without the credential names and folders.

**Who sees what.** Left out for a viewer:
- *Pause* and *Resume*;
- the names of the keys and the forge profile a resident holds (a card says "a write token on github.com");
- its exchange folders (the partner's name stays);
- the states panel, whose sentences are reasons, and the entry and audit on the resident's page.

{WHY}

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
""")

    write("ResidentsPhone", card_marker("Planned and proposed", 3040, 390, "Residents on a phone: the counts first, what needs a look, each resident as one card, and every state as a list"),
          "Residents on a phone", phone(), CSS)
    readme("ResidentsPhone", f"""
Residents on a phone. The question on a phone is "is each one running, and has anything stopped or spent its hold", so the counts and what needs a look come first.

{STATUS_LINE} The phone version of ResidentsScreen, proposed in issue #1136.

**How a person uses it.**
- **The tabs** scroll inside themselves.
- **The counts**: residents on mini2, running, holds spent, today's spend and what they reserve, with one line on the slots and the holds.
- **Needs a look**, as on desktop, with *Open*.
- **One card per resident**, as on desktop, in one column: state, purpose, host and reservation, segment, beat, restarts, spend or credential, partner, *Open* and *Pause*.
- **Every state** as a list: each state's glyph and word with its sentence and reason code. *Resume* previews as on desktop.

**Panels.** `p-rs-count`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**Who sees what.** A viewer gets the same card without *Pause*, credential names, folders and the states list, as on ResidentsViewer.

{WHY}

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
""")
    print("residents written")
