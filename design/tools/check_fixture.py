"""Name every card that draws a run differently from fixture.py: another target, host or venue for the same id, a
venue its host does not run, or a timeline bar that ends at another time. Run after the generators:
python3 check_fixture.py [Card ...]. Exit 1 on a mismatch.

It reads each card's visible text in small chunks (a list item, a table row, a paragraph) and judges a chunk only when
it names exactly one run id, so a row about one run is checked against that run alone. Ids the fixture does not know
are listed once, as a hint, and do not fail the check.

A timeline is judged by its geometry, since a bar's end is drawn, not written (issue #1139): the card's own axis labels
(`tax`, a clock time at an x position) give the time at every x, and a bar that ends where its run ended (completed,
failed, or parked waiting for an answer) and names one run in its title must end within a minute of that run's ended
time in the fixture. A run whose fixture time is not a clock time (running, waiting, yesterday) is not judged, nor is a
bar that is not the run's own span: a running bar ends at now, a held slot runs to now, a job in line starts after it.
A timeline that says its day (`rt-orientation`) must say the fixture's day, `DAY`."""
import re, sys, html, pathlib, collections
from fixture import RUNS, OTHER_RUNS, HOSTS, DAY

from paths import COMPONENTS as ROOT
ID = re.compile(r"\b(?:gh|gl|fj|az)-[0-9a-f]{4}(?:-r\d)?\b|\bsb-[0-9a-f]{4}\b")
TGT = re.compile(r"acme/[a-z-]+[#!]\d+")
HOST = re.compile(r"\b(mini1|mini2|build3)\b")
VTAG = re.compile(r'<span class="vtag">([a-z-]+)</span>')

def chunks(text):
    text = re.sub(r'<svg class="sprite".*?</svg>', "", text, flags=re.S)
    for raw in re.split(r"</(?:li|tr|p|h1|h2|dd)>", text):
        vis = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw)))
        yield raw, vis

AXIS = re.compile(r'<text class="tax" x="([0-9.]+)%"[^>]*>(\d\d):(\d\d)\b')
BAR = re.compile(r'<rect class="tp--(?:ok|failed|parked)" x="([0-9.]+)%"[^>]*\swidth="([0-9.]+)%"[^>]*><title>([^<]*)</title>')
CLOCK = re.compile(r"(\d\d):(\d\d)")

def bar_ends(card, text):
    """Each timeline bar's end that disagrees with the fixture, as mismatch lines."""
    marks = [(float(x), int(h) * 60 + int(m)) for x, h, m in AXIS.findall(text)]
    bars = BAR.findall(text)
    if not bars:
        return []
    # Two axis labels fix the scale and every other one must agree with it. A card whose bars cannot be read so fails.
    if len(marks) < 2 or marks[0][0] == marks[-1][0]:
        return [f"{card}: {len(bars)} timeline bars, but no axis to read their times from"]
    (x0, t0), (x1, t1) = marks[0], marks[-1]
    at = lambda x: t0 + (x - x0) * (t1 - t0) / (x1 - x0)
    if any(abs(at(x) - t) > 1 for x, t in marks):
        return [f"{card}: its timeline axis labels do not fall on one scale, so its bars cannot be judged"]
    bad = []
    for x, w, title in bars:
        ids = set(ID.findall(html.unescape(title)))
        if len(ids) != 1:
            continue
        (jid,) = ids
        row = RUNS.get(jid) or OTHER_RUNS.get(jid)
        ended = CLOCK.fullmatch(row[0] or "") if row else None
        if not ended:
            continue
        drawn, want = at(float(x) + float(w)), int(ended.group(1)) * 60 + int(ended.group(2))
        if abs(drawn - want) > 1:
            hhmm = f"{int(round(drawn)) // 60:02d}:{int(round(drawn)) % 60:02d}"
            bad.append(f"{card}: {jid}'s timeline bar ends at {hhmm}, the fixture says {row[0]}")
    return bad

ORIENTATION = re.compile(r'<div class="rt-orientation"><strong>([^<]*)</strong>')
DATE = re.compile(r"\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b")

def timeline_days(card, text):
    """Each timeline that names a day other than the fixture's, or none, as mismatch lines (issue #1139)."""
    day = DATE.search(DAY).group(0)
    bad = []
    for said in ORIENTATION.findall(text):
        dates = set(DATE.findall(html.unescape(said)))
        if dates != {day}:
            bad.append(f"{card}: its timeline says {', '.join(sorted(dates)) or 'no day'}, the fixture's day is {day}")
    return bad

def main(names):
    bad, unknown = [], collections.defaultdict(set)
    cards = names or sorted(d.name for d in ROOT.iterdir() if (d / "preview.html").exists())
    for card in cards:
        text = (ROOT / card / "preview.html").read_text()
        bad += bar_ends(card, text) + timeline_days(card, text)
        for raw, vis in chunks(text):
            ids = set(ID.findall(vis))
            if len(ids) != 1:
                continue
            (jid,) = ids
            row = RUNS.get(jid) or OTHER_RUNS.get(jid)
            if row is None:
                unknown[jid].add(card); continue
            _, target, _, host, venue, _ = row
            tg = set(TGT.findall(vis))
            if target and target.startswith("acme/") and tg and target not in tg:
                bad.append(f"{card}: {jid} drawn on {', '.join(sorted(tg))}, the fixture says {target}")
            hs = set(HOST.findall(vis))
            if host and len(hs) == 1 and host not in hs:
                bad.append(f"{card}: {jid} drawn on host {hs.pop()}, the fixture says {host}")
            vs = set(VTAG.findall(raw))
            if venue and len(vs) == 1 and venue not in vs:
                bad.append(f"{card}: {jid} drawn on venue {vs.pop()}, the fixture says {venue}")
            if len(hs) == 1 and len(vs) == 1:
                h, v = next(iter(hs)), next(iter(vs))
                if v not in HOSTS[h][0]:
                    bad.append(f"{card}: {jid} drawn on {v} on {h}, which runs {', '.join(HOSTS[h][0])}")
    for line in sorted(set(bad)):
        print("MISMATCH", line)
    if unknown:
        print("not in fixture.py (a hint):", "; ".join(f"{j} ({', '.join(sorted(c))})" for j, c in sorted(unknown.items())))
    print(f"{len(set(bad))} mismatches")
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
