"""Progress through time (#1668): the parts of a project, week by week, drawn the same way on its Progress tab (WorkProgress), its
Overview (WorkProject), Projects (WorkProjects) and Home (WorkHomeCalm). The data stands here once, so the four agree."""
from pulse import ic

# two checks, as a message that was read: completed, and it held
CHECKS = ('<svg class="ic ic--sm" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" '
          'd="M2.5 12.8 6.8 17l8-9M11 16.2l.8.8 9.7-10"/></svg>')
gicon = lambda glyph: CHECKS if glyph == "proven" else ic(glyph, "ic ic--sm")

WEEKS = ["5 Oct", "12 Oct", "19 Oct", "26 Oct", "2 Nov", "9 Nov", "16 Nov", "23 Nov", "30 Nov", "7 Dec"]   # Mondays; the last one is this week so far
# 0 not started, 1 planned, 2 being built, 3 works, 4 proven, x broke, q not known, u could not be read
PST = {"0": ("", "", "Not started"), "1": ("clock", "idle", "Planned"), "2": ("running", "running", "Being built"), "3": ("done", "ok", "Works"),
       "4": ("done", "ok", "Proven"), "x": ("failed", "failed", "Broke"), "q": ("", "", "Not known"), "u": ("", "", "Could not be read")}
PARTS = {
    "web": [("Sign in", "2344444444"), ("Orders", "1223444444"), ("Search", "0012344444"), ("Checkout", "012234xx34"), ("Exports", "0001122222"), ("Invoices", "0000011122")],
    "api": [("Keys", "4444444444"), ("Orders", "3444444444"), ("Webhooks", "1223444444"), ("Rate limits", "0000112223"), ("Exports", "0012222222")],
    "billing": [("Plans", "4444444444"), ("Payments", "3444444444"), ("Invoices", "0011222222"), ("Exports", "0000000111")],
}
MOVED = {"web": "Checkout is proven since Monday", "api": "Rate limits works since 7 Dec", "billing": "Invoices is being built"}


def works(p, week=-1):
    return sum(1 for _, s in PARTS[p] if s[week] in "34")


def runs_of(s):
    out = []
    for c in s:
        if out and out[-1][0] == c:
            out[-1][1] += 1
        else:
            out.append([c, 1])
    return out


def lane(name, s, more="", small=False):
    """One part: its states as one line of blocks, each as long as it lasted, and its state now."""
    at, blocks, said = 0, [], []
    for c, n in runs_of(s):
        glyph, tone, word = PST[c]
        said.append(f"{word.lower()} from {WEEKS[at]}")
        inner = "" if c in "0qu" else gicon(glyph) + (f"<b>{word}</b>" if n >= (4 if small else 2) else "")
        blocks.append(f'<i class="pg-s pg-s--{c}{f" tone-{tone}" if tone else ""} pg-w{n}">{inner}</i>')
        at += n
    c, n = runs_of(s)[-1]
    glyph, tone, word = PST[c]
    since = "all 10 weeks" if n == len(WEEKS) else f"since {WEEKS[-n]}"
    return (f'<li class="pg-r"><a class="pg-n" href="#">{name}</a><span class="pg-b" role="img" aria-label="{name}: {", ".join(said)}">{"".join(blocks)}</span>'
            f'<span class="pg-now tone-{tone}">{gicon(glyph)}<span><b>{word}</b><small>{more or since}</small></span></span></li>')


def part_lines(p, more=None, small=False):
    more = more or {}
    return f'<ul class="pg-rs{" pg-rs--sm" if small else ""}">{"".join(lane(n, s, more.get(n, ""), small) for n, s in PARTS[p])}</ul>'


def weeks_head(on=None, small=False):
    cells = "".join(f'<a class="pg-wk{" pg-wk--on" if i == on else ""}{" pg-wk--odd" if i % 2 else ""}{" pg-wk--off" if small and i % 3 else ""}" href="#"{" aria-current=" + chr(34) + "date" + chr(34) if i == on else ""}>{"This week" if i == 9 and not small else w}</a>' for i, w in enumerate(WEEKS))
    return f'<div class="pg-r pg-r--h"><span class="pg-n">Week of</span><span class="pg-b">{cells}</span><span class="pg-now">Now</span></div>'


def legend():
    return '<p class="pg-k">' + "".join(f'<span><i class="pg-s pg-s--{c} tone-{PST[c][1]}">{gicon(PST[c][0])}</i>{PST[c][2]}</span>' for c in "1234x") + "</p>"


def marks(p):
    """One mark for each part, by its state now: on a project's card and on Home."""
    order = sorted(PARTS[p], key=lambda x: "x43210".index(x[1][-1]))
    lab = ", ".join(f"{n} {PST[s[-1]][2].lower()}" for n, s in order)
    return f'<span class="pg-ms" role="img" aria-label="{lab}">' + "".join(f'<i class="pg-s pg-s--{s[-1]} tone-{PST[s[-1]][1]}">{gicon(PST[s[-1]][0])}</i>' for _, s in order) + "</span>"


def screen(week, caption="", cls=""):
    """The product as it looked, a sample screen of web: what works is on it, what broke says so."""
    st = {n: s[week] for n, s in PARTS["web"]}
    ok = lambda n: st[n] in "34"
    r = lambda x, y, w, h, c="pg-i2", rx=3: f'<rect class="{c}" x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}"/>'
    if not ok("Sign in"):
        body = r(56, 34, 48, 8) + r(56, 47, 48, 8) + r(66, 61, 28, 9, "pg-i3") + '<text x="80" y="24" text-anchor="middle">Sign in</text>'
    else:
        body = r(8, 9, 24, 7, "pg-i3") + r(142, 8, 9, 9, "pg-i2", 4.5) + (r(40, 7, 92, 11, "pg-i1", 5.5) + '<text x="47" y="15">Search</text>' if ok("Search") else "")
        if ok("Orders"):
            body += "".join(r(8, y, w, 6) + r(130, y, 22, 6) for y, w in ((28, 74), (40, 58), (52, 66), (64, 49)))
        else:
            body += '<text x="80" y="52" text-anchor="middle">Welcome</text>'
        if ok("Checkout"):
            body += r(118, 79, 34, 12, "pg-i3", 6) + '<text class="pg-t3" x="135" y="87.5" text-anchor="middle">Pay</text>'
        if st["Checkout"] == "x":
            body += r(88, 79, 64, 12, "pg-ix", 6) + '<text class="pg-tx" x="120" y="87.5" text-anchor="middle">Paying fails</text>'
    pic = f'<svg class="pg-pic" viewBox="0 0 160 100" role="img" aria-label="web in the week of {WEEKS[week]}"><rect class="pg-i0" x=".5" y=".5" width="159" height="99" rx="8"/>{body}</svg>'
    return f'<figure class="pg-f{" " + cls if cls else ""}">{pic}{f"<figcaption>{caption}</figcaption>" if caption else ""}</figure>'


def docs_screen(caption):
    r = lambda x, y, w, h, c="pg-i2": f'<rect class="{c}" x="{x}" y="{y}" width="{w}" height="{h}" rx="3"/>'
    body = "".join(r(8, y, w, 5) for y, w in ((12, 28), (23, 22), (34, 30), (45, 24), (56, 27))) + '<text x="50" y="20">Export orders</text>' + "".join(r(50, y, w, 5) for y, w in ((28, 98), (37, 84))) + r(50, 50, 100, 38, "pg-i1") + "".join(r(56, y, w, 4, "pg-i3") for y, w in ((58, 52), (67, 70), (76, 40)))
    return f'<figure class="pg-f"><svg class="pg-pic" viewBox="0 0 160 100" role="img" aria-label="The documentation of api, this week"><rect class="pg-i0" x=".5" y=".5" width="159" height="99" rx="8"/>{body}</svg><figcaption>{caption}</figcaption></figure>'


def parts_line(p):
    """On a project's card."""
    if p not in PARTS:
        return '<p class="pc__c">No parts named yet. <a class="link" href="#">Name them</a></p>'
    return f'<div class="pg-pc">{marks(p)}<span><b>{works(p)} of {len(PARTS[p])} parts work</b><small>{MOVED[p]}</small></span></div>'


PROGRESS_CSS = """
.pg-rs { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.pg-r { display: grid; grid-template-columns: 96px minmax(0, 1fr) 124px; gap: 12px; align-items: center; min-width: 0; }
.pg-rs--sm .pg-r, .pg-r--sm { grid-template-columns: 84px minmax(0, 1fr) 104px; gap: 10px; }
.pg-n { min-width: 0; overflow-wrap: anywhere; font-size: 14px; line-height: 20px; font-weight: 600; color: var(--ink); text-decoration: none; }
.pg-b { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 3px; min-width: 0; }
.pg-s { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: 0; height: 28px; overflow: hidden; border-radius: 8px; font-size: 12px; line-height: 16px; font-style: normal; white-space: nowrap; color: var(--tone-ink); }
.pg-s--2, .pg-s--3 { background: var(--tone-tint); }
.pg-s b { overflow: hidden; font-weight: 650; }
.pg-s--0 { background: var(--surface-2); }
.pg-s--q { color: var(--ink-muted); }
.pg-s--u { box-shadow: inset 0 0 0 1px var(--line); border-radius: 0; opacity: .7; }
.pg-s--1 { box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.pg-s--4 { background: var(--tone); color: var(--on-tone); }
.pg-s--x { background: var(--tone); color: var(--on-tone); }
.pg-w1 { grid-column: span 1; } .pg-w2 { grid-column: span 2; } .pg-w3 { grid-column: span 3; } .pg-w4 { grid-column: span 4; } .pg-w5 { grid-column: span 5; }
.pg-w6 { grid-column: span 6; } .pg-w7 { grid-column: span 7; } .pg-w8 { grid-column: span 8; } .pg-w9 { grid-column: span 9; } .pg-w10 { grid-column: span 10; }
.pg-b--y { grid-template-columns: repeat(52, minmax(0, 1fr)); gap: 1px; }
.pg-b--y .pg-s { border-radius: 4px; } .pg-b--y .pg-w1 .ic, .pg-b--y .pg-w2 .ic { display: none; }
WIDE
.pg-now { display: flex; align-items: flex-start; gap: 6px; color: var(--tone-ink, var(--ink-muted)); font-size: 13px; line-height: 17px; }
.pg-now .ic { flex: none; margin-top: 1px; }
.pg-now span { display: grid; }
.pg-now small, .pg-pc small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.pg-r--h { margin-bottom: 6px; }
.pg-r--h .pg-n, .pg-r--h .pg-now { color: var(--ink-faint); font-size: 12px; font-weight: 500; }
.pg-wk { display: grid; justify-content: center; padding: 4px 0; border-radius: var(--radius-pill); font-size: 12px; line-height: 16px; color: var(--ink-muted); text-decoration: none; white-space: nowrap; }
.pg-wk--off { visibility: hidden; }
.pg-wk--on { background: var(--primary); color: var(--on-primary); font-weight: 650; }
.pg-k { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 12px 0 0; font-size: 13px; line-height: 20px; color: var(--ink-muted); }
.pg-k span { display: inline-flex; align-items: center; gap: 6px; }
.pg-k .pg-s, .pg-ms .pg-s { width: 20px; height: 20px; border-radius: 6px; }
.pg-ms { display: inline-flex; flex-wrap: wrap; gap: 3px; }
.pg-pc { display: grid; gap: 6px; font-size: 13.5px; line-height: 19px; }
.pg-pc > span:last-child { display: grid; }
.pg-f { display: grid; gap: 6px; margin: 0; min-width: 0; }
.pg-f figcaption { font-size: 12px; line-height: 16px; color: var(--ink-muted); }
.pg-pic { display: block; width: 100%; height: auto; aspect-ratio: 8 / 5; overflow: visible; }
img.pg-pic { object-fit: cover; object-position: top; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface-2); }
.pg-pic text { font-size: 7px; fill: var(--ink-muted); }
.pg-i0 { fill: var(--surface); stroke: var(--line); } .pg-i1 { fill: var(--surface-2); } .pg-i2 { fill: var(--surface-3); } .pg-i3 { fill: var(--ink); } .pg-ix { fill: var(--failed-tint); }
.pg-pic .pg-t3 { fill: var(--surface); } .pg-pic .pg-tx { fill: var(--failed-ink); }
.pg-top { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 18px; align-items: center; margin-bottom: 16px; }
.pg-top p { margin: 0; }
.pg-say { overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
.pg-hs { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; }
.pg-hs li { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 10px; align-items: start; }
.pg-hs li > :first-child { justify-self: start; }
@media (max-width: 760px) {
  .pg-r, .pg-rs--sm .pg-r, .pg-r--sm { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; }
  .pg-b { grid-column: 1 / -1; grid-row: 2; }
  .pg-rs { gap: 14px; }
  .pg-now span { display: flex; gap: 6px; }
  .pg-w1 b, .pg-w2 b, .pg-w3 b { display: none; }
  .pg-b--y .pg-s b, .pg-b--y .pg-w3 .ic { display: none; }
  .pg-wk--on { min-width: max-content; padding: 4px 8px; justify-self: center; }
  .pg-r--h:not(.pg-r--sm) .pg-wk--odd { visibility: hidden; }
  .pg-r--h .pg-n, .pg-r--h .pg-now { display: none; }
  .pg-top { grid-template-columns: minmax(0, 1fr); }
}
""".replace("WIDE", " ".join(f".pg-w{n} {{ grid-column: span {n}; }}" for n in range(11, 53)))
