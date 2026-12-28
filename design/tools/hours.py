"""When an automation may run (#1675, and the issue for quiet hours of one automation): its quiet hours, a pause until a time, and its runs, as a
week of hours. The owner missed it on 28 Dec: the hours stood in Settings alone, and an automation's own page never said them.

A row is a day and its width is 24 hours, so a night that comes back every day is one column. Blue is open, grey is quiet, strong grey is a pause until a time."""
from gen_work import sm
from gen_work12 import switch

DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
DATE = (7, 8, 9, 10, 11, 12, 13)
NOW_H = (2, 15.65)                              # Wed 9 Dec, 15:39
WORKDAYS, WEEKEND = range(5), (5, 6)
WEB = [(WORKDAYS, 20, 4), (WEEKEND, 0, 6)]      # acme/web on weekdays, everything in the weekend
FRONTEND = [(0, 10.2, "ok"), (0, 14.1, "ok"), (1, 9.4, "ok"), (1, 15.8, "ok"), (2, 12.7, "you"), (2, 14.2, "now")]


def spans(quiet):
    """The quiet hours of each day: an overnight window belongs to the day it starts on and runs into the next."""
    out = {d: [] for d in range(7)}
    for days, a, b in quiet:
        for d in days:
            if a < b:
                out[d].append((a, b))
            else:
                out[d].append((a, 24)); b and out[(d + 1) % 7].append((0, b))
    return out


def hm(h):
    return f"{int(h):02d}:{round(h % 1 * 60):02d}"


def hours(quiet, marks=(), until=None, now=NOW_H, says="", key=True, new=()):
    """A week of hours. marks: (day, hour, kind), kind ok, bad, you, now, plan (a start to come) or moved (a start that waits for the end of a
    quiet time: it has the hour it goes to). until: (day, hour) where a pause ends, 7 or more is next week. new: quiet hours not saved yet."""
    q, n = spans(quiet), spans(new)
    x = lambda h: f"{h / 24 * 100:.2f}%"
    li = ""
    for d in range(7):
        s = f'<rect class="hr-o" x="0" y="3" width="100%" height="16" rx="5"/>'
        s += "".join(f'<rect class="hr-q" x="{x(a)}" y="3" width="{x(b - a)}" height="16" rx="3"/>' for a, b in q[d])
        if until and d >= now[0]:
            a, b = now[1] if d == now[0] else 0, 24 if until[0] > d else until[1]
            s += f'<rect class="hr-p" x="{x(a)}" y="3" width="{x(b - a)}" height="16" rx="3"/>' if b > a else ""
        s += "".join(f'<line class="hr-g" x1="{x(h)}" x2="{x(h)}" y1="0" y2="22"/>' for h in (6, 12, 18))
        s += "".join(f'<rect class="hr-new" x="{x(a)}" y="4" width="{x(b - a)}" height="14" rx="3"/>' for a, b in n[d])
        for m in marks:
            if m[0] == d and m[2] == "moved":
                s += f'<circle class="hr-m hr-m--plan hr-m--was" cx="{x(m[1])}" cy="11" r="4.5"/><circle class="hr-m hr-m--plan" cx="{x(m[3])}" cy="11" r="4.5"/>'
            elif m[0] == d:
                s += f'<rect class="hr-m hr-m--bad" x="{x(m[1])}" y="6.5" width="9" height="9" rx="1.5"/>' if m[2] == "bad" else f'<circle class="hr-m hr-m--{m[2]}" cx="{x(m[1])}" cy="11" r="4.5"/>'
        if d == now[0]:
            s += f'<line class="hr-now" x1="{x(now[1])}" x2="{x(now[1])}" y1="0" y2="22"/>'
        li += f'<li{" class=hr-on" if d == now[0] else ""}><b>{DAYS[d]} {DATE[d]}</b><svg height="22" aria-hidden="true">{s}</svg></li>'
    text = lambda sp: "; ".join(f'{DAYS[d]} {", ".join(f"{hm(a)} to {hm(b)}" for a, b in sorted(sp[d]))}' for d in range(7) if sp[d])
    label = says or ("Quiet: " + (text(q) or "never") + (f". Paused until {DAYS[until[0] % 7]} {hm(until[1])}" if until else ""))
    axis = "<li class=hr-a aria-hidden=true><b></b><span>" + "".join(f"<small>{t}</small>" for t in ("00:00", "06:00", "12:00", "18:00", "24:00")) + "</span></li>"
    k = [("o", "may start"), ("q", "quiet, it waits")] + ([("p", "paused")] if until else []) + ([("new", "new")] if new else [])
    names = {"ok": "ran", "bad": "failed", "you": "waits for you", "now": "at work", "plan": "will start", "moved": "will start"}
    seen = [] if key == "short" else [n for n in ("ok", "bad", "you", "now", "plan") if any(m[2] == n or (n == "plan" and m[2] == "moved") for m in marks)]
    legend = '<p class="hr-k">' + "".join(f'<span><i class="hr-i hr-i--{c}"></i>{t}</span>' for c, t in k) + "".join(f'<span><i class="hr-d hr-d--{n}"></i>{names[n]}</span>' for n in seen) + "</p>" if key else ""
    return f'<div class="hr" role="img" aria-label="{label}"><ul>{axis}{li}</ul></div>{legend}'


def quiet_lane(quiet):
    """Quiet hours in a list of seven days: a day is a small bar of 24 hours. From Wednesday, as the week beside it."""
    q = spans(quiet)
    return "".join('<svg class="hr-l" width="26" height="12" role="img" aria-label="' + (f"{DAYS[d]}: quiet " + ", ".join(f"{hm(a)} to {hm(b)}" for a, b in sorted(q[d])) if q[d] else f"{DAYS[d]}: open") + '"><rect class="hr-o" width="26" height="12" rx="3"/>' +
                   "".join(f'<rect class="hr-q" x="{a / 24 * 26:.1f}" width="{(b - a) / 24 * 26:.1f}" height="12" rx="2"/>' for a, b in q[d]) + "</svg>" for d in (2, 3, 4, 5, 6, 0, 1))


def sets(rows):
    """Settings as lines: a name, its value, and an arrow, since each opens in its place. A value set here is bold, one of the deployment is grey."""
    return '<ul class="sets">' + "".join(f'<li><a href="#"><span>{n}</span>{f"<b>{v}</b>" if own else f"<small>{v}</small>"}</a></li>' for n, v, own in rows) + "</ul>"


HOURS_CSS = """
.hr ul { display: grid; gap: 3px; margin: 0; padding: 0; list-style: none; } .hr li { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 10px; align-items: center; } .hr b { color: var(--ink-muted); font-size: 12.5px; line-height: 16px; font-weight: 500; font-variant-numeric: tabular-nums; } .hr-on b { color: var(--ink); font-weight: 750; } .hr svg { display: block; width: 100%; overflow: visible; }
.hr-a > span { display: flex; justify-content: space-between; } .hr-a small { width: 0; color: var(--ink-muted); font-size: 12px; line-height: 16px; white-space: nowrap; } .hr-a small:nth-child(n + 2) { text-indent: -14px; } .hr-a small:last-child { text-indent: -34px; }
.hr-o { fill: color-mix(in srgb, var(--running) 30%, var(--surface)); } .hr-q { fill: color-mix(in srgb, var(--ink) 20%, var(--surface)); } .hr-p { fill: color-mix(in srgb, var(--ink) 62%, var(--surface)); } .hr-new { fill: none; stroke: var(--ink); stroke-width: 2; } .hr-g { stroke: var(--surface); stroke-width: 1.5; } .hr-now { stroke: var(--running); stroke-width: 2.5; }
.hr-m { stroke: var(--surface); stroke-width: 1.5; } .hr-m--ok { fill: var(--ok); } .hr-m--bad { fill: var(--failed); } .hr-m--you { fill: var(--parked); } .hr-m--now { fill: var(--running); } .hr-m--plan { fill: var(--surface); stroke: var(--running); stroke-width: 2; } .hr-m--was { stroke-dasharray: 2 2; fill: none; stroke: var(--ink); stroke-width: 1.5; }
.hr-k { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 12px 0 0; padding-left: 62px; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .hr-k span { display: inline-flex; align-items: center; gap: 6px; } .hr-i { width: 18px; height: 11px; border-radius: 3px; background: color-mix(in srgb, var(--running) 30%, var(--surface)); } .hr-i--q { background: color-mix(in srgb, var(--ink) 20%, var(--surface)); } .hr-i--p { background: color-mix(in srgb, var(--ink) 62%, var(--surface)); } .hr-i--new { background: none; box-shadow: inset 0 0 0 2px var(--ink); }
.hr-d { width: 9px; height: 9px; border-radius: 50%; background: var(--ok); } .hr-d--bad { border-radius: 2px; background: var(--failed); } .hr-d--you { background: var(--parked); } .hr-d--now { background: var(--running); } .hr-d--plan { background: none; box-shadow: inset 0 0 0 2px var(--running); }
.wh { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 40px; align-items: start; } .hr-l { display: block; } .pw .hr-l { width: 26px; }
.sets { margin: 0; padding: 0; list-style: none; } .sets li + li { border-top: 1px solid var(--line); } .sets a { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; } .sets a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.sets a > span { flex: none; max-width: 60%; } .sets b { font-weight: 650; text-align: right; } .sets small { color: var(--ink-muted); font-size: 13.5px; text-align: right; } .sets a:hover span { text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 760px) { .sets a { padding-block: 6px; } .wh { grid-template-columns: minmax(0, 1fr); gap: 16px; } .hr ul { gap: 1px; } .hr svg { height: 18px; } .hr li { grid-template-columns: 44px minmax(0, 1fr); gap: 8px; } .hr-k { padding-left: 0; } .pw .hr-l { width: 22px; } }
"""
