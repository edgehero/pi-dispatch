"""A resident's living page (proposed): a file the resident keeps rewriting, drawn by the console, with questions a
person answers into the resident's inbox. Also a calmer Residents tab and a Residents row on Overview.

Every card draws the page from `design/examples/resident-page.triage.json`, after `check_page` holds it to the format
(v1), so the example and the cards cannot drift apart.

Five cards:
- ResidentPage: triage's page, its living page first, then one line per kind, the rest folded.
- ResidentPageStates: what the page card shows in each state, in Parked, after an answer, and to a viewer.
- ResidentsCompact: the Residents tab with one summary line, each fact said once, the exchange pair drawn as a pair.
- OverviewResidents: Overview's Residents row, one chip per resident.
- ResidentPageFlow: how it fits pi-dispatch, from the resident's file to a person's answer and back."""
import json
import re
from pathlib import Path
from pulse import *
from gen_config2 import COMMON_CSS
from gen_residents import (sbadge, STATE, meter, code, mem, cores, mins, utc, TODAY, TRIAGE, LABELER, HOLD_SPENT, tabs, act,
                           tbl, FEED, AUDIT, AUDIT_ICON, entry_text, MEANING, SEGMENTS, CSS as RS_CSS, DETAIL_CSS)

EXAMPLE = Path(__file__).resolve().parent.parent / "examples" / "resident-page.triage.json"
PAGE = json.loads(EXAMPLE.read_text())


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


# ======================================================================== the format, v1
PAGE_MAX_BYTES = 65536
CAPS = dict(summary=200, blocks=20, numbers=6, columns=6, rows=50, list=20, text=2000, label=40, question=4000, choices=4, questions=3)
TONES = ("ok", "attention", "failed", "idle")
CUES = {"input": "Awaiting input", "decision": "Awaiting decision", "owner-decision": "Awaiting owner decision", "information": "Awaiting information"}
OPTIONS = ("free-text", "approve-decline", "choice")
KEY_RE = re.compile(r"^[a-z][a-z0-9-]{0,47}$")
CHOICE_RE = re.compile(r"^[a-z][a-z0-9-]{0,23}$")
ITEM_RE = re.compile(r"^(github|gitlab|gitea|azure):[A-Za-z0-9._-]+/[A-Za-z0-9._-]+#[1-9][0-9]*$")
JOB_RE = re.compile(r"^(gh|gl|gt|az|cr|lo)-[0-9a-f]{4}(-r[0-9]+)?$")
TIME_RE = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")


def check_cell(c):
    if isinstance(c, str):
        assert len(c) <= CAPS["label"] * 2, c
    elif isinstance(c, bool) or not isinstance(c, (int, dict)):
        raise AssertionError(f"cell {c!r}")
    elif isinstance(c, dict):
        (k,) = [k for k in c if k != "text"] or ["text"]
        assert k in ("item", "job", "time", "status"), c
        if k == "item": assert ITEM_RE.match(c["item"]), c
        if k == "job": assert JOB_RE.match(c["job"]), c
        if k == "time": assert TIME_RE.match(c["time"]), c
        if k == "status": assert c["status"] in TONES and len(c.get("text", "")) <= CAPS["label"], c


def check_page(page, raw):
    """The worker's reader in miniature: every rule a page must meet, or the build stops."""
    assert len(raw.encode()) <= PAGE_MAX_BYTES
    assert set(page) <= {"version", "updatedAt", "tone", "summary", "blocks"} and page["version"] == 1
    assert TIME_RE.match(page["updatedAt"]) and page["tone"] in TONES and len(page["summary"]) <= CAPS["summary"]
    blocks = page["blocks"]
    assert len(blocks) <= CAPS["blocks"]
    asks = [b for b in blocks if b["type"] == "question"]
    assert len(asks) <= CAPS["questions"] and len({b["key"] for b in asks}) == len(asks)
    for b in blocks:
        t = b["type"]
        if t == "numbers":
            assert 1 <= len(b["items"]) <= CAPS["numbers"]
            for i in b["items"]:
                assert len(i["label"]) <= CAPS["label"] and isinstance(i["value"], int) and i.get("tone", "idle") in TONES
        elif t == "table":
            assert 1 <= len(b["columns"]) <= CAPS["columns"] and len(b["rows"]) <= CAPS["rows"]
            for r in b["rows"]:
                assert len(r) == len(b["columns"])
                for c in r: check_cell(c)
        elif t == "list":
            assert len(b["items"]) <= CAPS["list"] and all(len(i) <= CAPS["text"] for i in b["items"])
        elif t == "text":
            assert len(b["text"]) <= CAPS["text"]
        elif t == "question":
            assert KEY_RE.match(b["key"]) and b["cue"] in CUES and b["options"] in OPTIONS and len(b["question"]) <= CAPS["question"]
            if "item" in b: assert ITEM_RE.match(b["item"])
            if b["options"] == "choice":
                ch = b["choices"]
                assert 2 <= len(ch) <= CAPS["choices"] and all(CHOICE_RE.match(c["key"]) and len(c["label"]) <= CAPS["label"] for c in ch)
            else:
                assert "choices" not in b
        else:
            raise AssertionError(f"block type {t}")


check_page(PAGE, EXAMPLE.read_text())
ASKS = [b for b in PAGE["blocks"] if b["type"] == "question"]
UPDATED = PAGE["updatedAt"][11:16]


# ======================================================================== drawing a page
def item_text(ref):
    return ref.split(":", 1)[1]


def cell(c):
    if isinstance(c, int):
        return f'<span class="lp-num">{c}</span>'
    if isinstance(c, str):
        return E(c)
    if "item" in c:
        return f'<a class="link code" href="#">{E(item_text(c["item"]))}</a>'
    if "job" in c:
        return f'<a class="link code" href="#">{E(c["job"])}</a>'
    if "time" in c:
        return f'<time datetime="{c["time"]}">{c["time"][11:16]} UTC</time>'
    return f'<span class="lp-st tone-{c["status"]}"><span class="dot"></span>{E(c.get("text", ""))}</span>'


def numbers(b):
    return '<div class="lp-nums">' + "".join(
        f'<div class="lp-n tone-{i.get("tone", "idle")}"><b>{i["value"]}</b><span>{E(i["label"])}</span></div>' for i in b["items"]) + "</div>"


def question(b, answered=None):
    """A question block: the cue's fixed words, the resident's question (escaped, operators only), and its controls."""
    about = f' <span class="lp-about">about <a class="link code" href="#">{E(item_text(b["item"]))}</a></span>' if "item" in b else ""
    head = f'<p class="lp-q__h"><span class="chip tone-parked">{ic("parked", "ic ic--sm")}{CUES[b["cue"]]}</span>{about}</p>'
    text = f'<p class="lp-q__t">{E(b["question"])}</p>'
    if answered:
        ctl = f'<p class="lp-q__done">{state_line("ok", "done", answered)}</p>'
    elif b["options"] == "choice":
        ctl = '<div class="lp-q__c">' + "".join(btn(E(c["label"]), "primary" if i == 0 else "", sm=False) for i, c in enumerate(b["choices"])) + "</div>"
    elif b["options"] == "approve-decline":
        ctl = f'<div class="lp-q__c">{btn("Approve", "primary", "done", sm=False)}{btn("Decline", "", "cancel", sm=False)}</div>'
    else:
        ctl = f'<div class="lp-q__c lp-q__free"><textarea class="input" rows="2" aria-label="Your answer"></textarea>{btn("Answer", "primary", sm=False)}</div>'
    return f'<div class="lp-q" id="q-{b["key"]}">{head}{text}{ctl}</div>'


def state_line(tone, icon, text):
    return f'<span class="lp-line tone-{tone}">{ic(icon, "ic ic--sm")}<span>{text}</span></span>'


def table_block(b):
    th = "".join(f'<th scope="col">{E(c)}</th>' for c in b["columns"])
    trs = "".join("<tr>" + "".join(f'<td data-l="{E(b["columns"][i])}">{cell(c)}</td>' for i, c in enumerate(r)) + "</tr>" for r in b["rows"])
    return (f'<h3 class="lp-h">{E(b["title"])}</h3><div class="tbl-wrap"><table class="tbl tbl--stack lp-tbl"><caption class="sr">{E(b["title"])}</caption>'
            f'<thead><tr>{th}</tr></thead><tbody>{trs}</tbody></table></div>')


def list_block(b):
    lis = "".join(f"<li>{E(i)}</li>" for i in b["items"])
    return f'<details class="lp-more"><summary>{E(b["title"])}</summary><ul class="lp-list">{lis}</ul></details>'


def page_body(page=PAGE, answered=None):
    """The blocks in the console's order: numbers, then questions, then the rest as the resident ordered them."""
    out = [numbers(b) for b in page["blocks"] if b["type"] == "numbers"]
    qs = [b for b in page["blocks"] if b["type"] == "question"]
    if qs:
        out.append(f'<div class="lp-qs"><h3 class="lp-h">Waiting on you <span class="lp-count">{len(qs)}</span></h3>'
                   + "".join(question(b, (answered or {}).get(b["key"])) for b in qs) + "</div>")
    for b in page["blocks"]:
        if b["type"] == "table": out.append(table_block(b))
        elif b["type"] == "list": out.append(list_block(b))
        elif b["type"] == "text": out.append(f'<p class="lp-text">{E(b["text"])}</p>')
    return "".join(out)


TONE_ICON = {"ok": "done", "attention": "attention", "failed": "failed", "idle": "info"}


def page_card(note=None, answered=None, id_="p-lp-page"):
    top = f'<p class="lp-sum">{state_line(PAGE["tone"], TONE_ICON[PAGE["tone"]], E(PAGE["summary"]))}</p>'
    note = note or ""
    foot = (f'<p class="lp-foot">{ic("info", "ic ic--sm")}<span>Written by triage in <span class="code">/pages/page.json</span>, checked by mini2’s worker, '
            f'drawn by the console: no script or styling of its own. An answer goes to triage’s inbox and is audited as <b>question-answer</b>.</span></p>')
    return card("Its page", note + top + page_body(answered=answered) + foot, sub=f"written by triage, updated {UPDATED} UTC, 58 s ago", id_=id_)


def viewer_page_card():
    cues = ", ".join(f"1 {CUES[b['cue']][9:].lower()}" for b in ASKS)
    body = (f'<p class="lp-sum">{state_line(PAGE["tone"], TONE_ICON[PAGE["tone"]], "Its page asks for a look.")}</p>'
            f'<ul class="c2-list"><li>{ic("parked")}<span><b>{len(ASKS)} questions</b> wait on an operator: {cues}.</span></li>'
            f'<li>{ic("clock")}<span>Updated {UPDATED} UTC.</span></li>'
            f'<li>{ic("eye")}<span>The page holds triage’s own words, so operators read it. A viewer sees its state, its time and its questions’ fixed words.</span></li></ul>')
    return card("Its page", body, sub="as a viewer sees it", id_="p-lp-viewer")


# ======================================================================== ResidentPage
def status_strip():
    t = TRIAGE
    return (f'<section class="lp-strip" id="p-lp-status" data-panel>'
            f'<span>{ic("running", "ic ic--sm")}<b>{t["uptime"]}</b> in segment {t["segment"]}</span>'
            f'<span>{ic("beat", "ic ic--sm")}beat <b>{t["beat"]}</b> ago</span>'
            f'<span>{ic("rerun", "ic ic--sm")}<b>{t["restarts_window"]}</b> restarts in {t["restart"][1]} min</span>'
            f'<span class="lp-strip__att">{ic("key", "ic ic--sm")}<b>${t["spent"]} of ${t["day_hold"]}</b> today: {HOLD_SPENT}</span></section>')


def gets_card():
    t = TRIAGE
    rows = [
        ("box", "Image", f'{code("ghcr.io/acme/triage-resident@sha256:dfcff2d7…")}', f'on {t["host"]}, {t["venue"]}, 1 GiB and 0.5 cores, no job slot'),
        ("bolt", "Models", "drex-max (decisions), gpt-5", "keys by name: OPENROUTER_API_KEY, OPENAI_API_KEY"),
        ("globe", "Reaches", "openrouter.ai, api.openai.com", "port 443 only, through the host proxy"),
        ("queue", "Reads", "trigger 3; acme/api, acme/api-docs", "the job lines its feed copy holds"),
        ("chain", "Exchange", 'sends to <a class="link code" href="#">labeler</a>', "and reads its receipts"),
        ("parked", "Pages", "page.json and 2 HTML pages; an inbox for answers", 'its entry says <span class="code">"pages"</span>, with <span class="code">"questions": true</span>'),
    ]
    lis = "".join(f'<li class="ld-row"><span class="ld-k">{ic(i, "ic ic--sm")}{k}</span><span class="ld-v">{v}<small>{s}</small></span></li>' for i, k, v, s in rows)
    return card("What it gets", f'<ul class="ld-list">{lis}</ul>', sub="from its entry, as reviewed", id_="p-lp-gets")


def segments_compact():
    def lasted(a, b):
        (d1, t1), (d2, t2) = a, b
        m = (int(t2[:2]) * 60 + int(t2[3:])) - (int(t1[:2]) * 60 + int(t1[3:])) + (1440 if d2 != d1 else 0)
        return f"{m // 60}h {m % 60:02d}m"
    rows = [[str(n), utc(*a), lasted(a, b), f'{words}', st if st else '<span class="faint">none</span>'] for n, a, b, why, words, res, st, basis in SEGMENTS]
    table = tbl("Segments, newest first", [("Segment", False), ("Started", False), ("Lasted", False), ("Why it ended", False), ("Settled", True)], rows)
    foot = ('<p class="rd-foot">A segment settles at what its answered calls cost, each unanswered call at its pre-call bound, '
            'capped at what it reserved; without a verified exit line, at what it reserved.</p>')
    return card("Segments", table + foot, sub="one container each, newest first", flush=True, id_="p-lp-segments")


def pages_card():
    """#1162's Pages card: the HTML pages in /pages, opened rendered with scripts, forms and loads blocked. page.json is
    drawn as Its page, never listed here."""
    rows = [("overview.html", "15:30 UTC", "18 KiB"), ("decisions.html", "15:30 UTC", "9 KiB")]
    lis = "".join(f'<li class="rowpill">{ic("folder", "ic ic--sm")}<b class="code">{n}</b><span>{t}, {z}</span><a class="rowpill__act" href="#">Open</a></li>' for n, t, z in rows)
    note = (f'<p class="lp-foot">{ic("shield", "ic ic--sm")}<span>Opened as pages, with scripts, forms and loads blocked (#1162). '
            f'<span class="code">page.json</span> is drawn above as Its page, not listed here.</span></p>')
    return card("Pages", f'<ul class="rows">{lis}</ul>' + note, sub="the HTML pages triage keeps in /pages", id_="p-lp-pages")


def folded():
    feed = tbl("Lifecycle lines in its copy", [("At", False), ("Event", False), ("Job", False)],
               [[utc(TODAY, tm), code(ev), f'<a class="link code" href="#">{j}</a>'] for tm, ev, j, f in FEED])
    audit = tbl("Its audit rows", [("At", False), ("What", False), ("Detail", False)],
                [[utc(*w), f'<span class="rd-act">{ic(AUDIT_ICON[a], "ic ic--sm")}{a}</span>', d] for w, a, d in AUDIT[:5]])
    parts = [("Lifecycle feed", f"{len(FEED)} lines today", feed), ("Its entry", "read-only, changed in the triggers file", f'<pre class="code rd-entry">{E(entry_text())}</pre>'),
             ("Audit", f"{len(AUDIT)} rows, newest first", audit)]
    body = "".join(f'<details class="lp-fold"><summary><b>{t}</b><span>{s}</span></summary><div class="lp-fold__b">{b}</div></details>' for t, s, b in parts)
    return card("More", body, sub="folded until you need it", id_="p-lp-more")


def resident_page():
    t = TRIAGE
    inner = (status_strip() + f'<div class="cols"><div class="stack">{page_card()}{segments_compact()}</div>'
             f'<div class="stack">{gets_card()}{pages_card()}{folded()}</div></div>')
    end = f'{sbadge(t["state"])}{act(t, sm=False)}'
    return shell("Fleet", inner, "triage", sub=E(t["purpose"]), end=end, back="Residents")


# ======================================================================== ResidentPageStates
STATES = [
    ("ok", "done", "Live", f"The page as triage last wrote it, with its time: updated {UPDATED} UTC, 58 s ago.", "none"),
    ("idle", "info", "Not switched on", "labeler has no pages. Its entry can add <span class=\"code\">\"pages\"</span>, in the triggers file.", "none"),
    ("failed", "failed", "Refused", "A newer page was refused: <span class=\"code\">page-too-big</span>, 81 KiB of at most 64 KiB. Shown: the page from 15:20 UTC.", "Fix what the resident writes"),
    ("attention", "clock", "Stale", "Running, but no new page for 12 minutes. Shown as of 15:26 UTC.", "Open its log"),
    ("attention", "pause", "Stopped", "Shown as of the stop, 15:21 UTC. Its questions can still be answered; the answers wait in its inbox until it starts.", "Resume"),
    ("idle", "info", "Not known", "Valkey did not answer, so the page could not be read. Never drawn as empty.", "none"),
]


def states_card():
    rows = "".join(f'<tr><td data-l="">{state_line(tone, icon, f"<b>{w}</b>")}</td><td class="wide" data-l="">{say}</td><td class="act" data-l="">{a}</td></tr>'
                   for tone, icon, w, say, a in STATES)
    table = (f'<div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><caption class="sr">The page card in each state</caption>'
             f'<thead><tr><th scope="col">State</th><th scope="col">What the page card shows</th><th scope="col" class="act">What to do</th></tr></thead><tbody>{rows}</tbody></table></div>')
    return card("Its page, in each state", table, flush=True, id_="p-lp-states")


def parked_card():
    rows = (f'<ul class="rows">'
            f'<li class="rowpill tone-parked">{ic("parked", "ic ic--sm")}{tag("api")}<span class="code">gh-2f6a</span><span>Awaiting decision, a run</span><a class="rowpill__act" href="#">Answer</a></li>'
            f'<li class="rowpill tone-parked">{ic("box", "ic ic--sm")}{tag("api")}<b class="code">triage</b><span>Awaiting decision, about acme/api#140</span><a class="rowpill__act" href="#">Answer</a></li>'
            f'<li class="rowpill tone-parked">{ic("box", "ic ic--sm")}{tag("api")}<b class="code">triage</b><span>Awaiting owner decision</span><a class="rowpill__act" href="#">Answer</a></li></ul>')
    note = f'<p class="lp-foot">{ic("info", "ic ic--sm")}<span>A resident’s questions list with the runs’ questions, and count in Overview’s Needs you. Same words, same answer.</span></p>'
    return card("In Parked", rows + note, sub="everything waiting on a person, in one list", id_="p-lp-parked")


def answered_card():
    b = ASKS[0]
    body = question(b, "Answered: <b>Queue a review</b>, by ops at 15:40 UTC. In triage’s inbox; it closes when triage drops the question from its page.")
    msg = {"v": 1, "id": "q7c1e0b4", "mode": "answer", "source": "console", "content": {"key": b["key"], "generation": 1, "answer": {"choice": "review"}}}
    line = f'<pre class="code lp-inbox">{E(json.dumps(msg))}</pre>'
    return card("After an answer", body + f'<p class="lp-h">The file in <span class="code">/inbox/000001-q7c1e0b4.json</span>, as a steer message reaches a job</p>' + line, id_="p-lp-answered")


def states_page():
    inner = (f'<div class="stack">{states_card()}</div><div class="cols"><div class="stack">{answered_card()}{parked_card()}</div>'
             f'<div class="stack">{viewer_page_card()}</div></div>')
    return shell("Fleet", inner, "A resident’s page, in each state", sub="What the page card says when the page is live, missing, refused, stale or stopped, and where its questions go.", back="Residents")


# ======================================================================== ResidentsCompact
def summary_strip():
    return (f'<section class="lp-strip" id="p-rc-summary" data-panel><span><b>2</b> residents on mini2</span><span><b>1</b> running</span>'
            f'<span><b>$4.00 of $4.00</b> spent today</span><span><b>1 GiB, 0.5 cores</b> reserved, no job slot</span></section>')


def compact_card(name, r, page_line, waiting, state_say, body_extra=""):
    q = f'<span class="chip tone-parked">{ic("parked", "ic ic--sm")}{waiting} waiting on you</span>' if waiting else ""
    return f"""<section class="card rc-card" aria-labelledby="rc-{name}">
  <div class="rs-head"><h2 id="rc-{name}" class="code">{name}</h2>{sbadge(r["state"])}</div>
  <p class="rs-purpose">{E(r["purpose"])}</p>
  <p class="rc-page">{page_line}</p>
  <p class="rc-say">{state_say}</p>
  <div class="rs-act">{btn("Open", "", "chev-r")}{q}{act(r) if not body_extra else ""}</div>{body_extra}
</section>"""


def compact_page():
    t_line = state_line(PAGE["tone"], TONE_ICON[PAGE["tone"]], E(PAGE["summary"]))
    triage = compact_card("triage", TRIAGE, t_line, len(ASKS), f'Running {TRIAGE["uptime"]} on mini2, beat {TRIAGE["beat"]} ago.')
    resume = confirm("paid", "Resume labeler", [
        "It stopped at 15:21 UTC: it failed more often than its restart window allows",
        "It starts from its entry as the triggers file reads now, with its forge token, and calls no model",
        "Clears only this pause, and only if it is still the one shown here",
        "Audited as resident-resume",
    ], "Pause labeler again", "Resume labeler")
    labeler = compact_card("labeler", LABELER, state_line("idle", "info", "No pages: its entry has none."),
                           0, "Stopped at 15:21 UTC after 6 failures in 10 minutes.", f'<div class="rc-confirm">{resume}</div>')
    pair = (f'<section id="p-rc-pair" data-panel class="rc-pair"><h2 class="rc-pair__h">{ic("chain", "ic ic--sm")}<b>triage</b> sends to <b>labeler</b>'
            f'<span>one exchange, on mini2</span></h2><div class="rc-pair__g">{triage}<span class="rc-arrow" aria-hidden="true">{ic("chev-r")}</span>{labeler}</div></section>')
    needs = card("Needs a look", f"""<ul class="rs-needs">
<li class="rs-need"><span class="tile tile--sm tone-failed">{ic("failed", "ic ic--sm")}</span><div><p><b class="code">labeler</b> stopped in a crash loop at 15:21 UTC</p></div>{btn("Resume", "paid", "play")}</li>
<li class="rs-need"><span class="tile tile--sm tone-attention">{ic("key", "ic ic--sm")}</span><div><p><b class="code">triage</b> spent today’s $4.00: {HOLD_SPENT}</p></div>{btn("Open", "", "chev-r")}</li>
<li class="rs-need rs-need--q"><span class="tile tile--sm tone-parked">{ic("parked", "ic ic--sm")}</span><div><p><b class="code">triage</b> asks you 2 questions</p></div>{btn("Answer", "primary", "parked")}</li>
</ul>""", sub="each fact said once, here", id_="p-rc-needs")
    states = "".join(f'<tr><td data-l="">{sbadge(s)}</td><td class="wide" data-l="">{E(say)}</td></tr>' for s, say, a in MEANING)
    every = (f'<details class="lp-fold lp-fold--card"><summary><b>Every state</b><span>what each means</span></summary><div class="lp-fold__b">'
             f'<div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><thead><tr><th scope="col">State</th><th scope="col">What it means</th></tr></thead><tbody>{states}</tbody></table></div></div></details>')
    inner = (f'<div class="stack"><section id="p-rs-tabs" data-panel>{tabs("Residents")}</section></div>' + summary_strip()
             + f'<div class="stack">{needs}{pair}<section class="card" id="p-rc-states" data-panel>{every}</section></div>')
    return shell("Fleet", inner, "Residents", sub="Long-running services you reviewed, each supervised by its worker outside the job slots.")


# ======================================================================== OverviewResidents
def overview_page():
    chips = [
        ("triage", TRIAGE, "running", "Sorting stopped at 14:52: today’s model money is spent.", 2),
        ("labeler", LABELER, "failed", "Crash loop since 15:21 UTC.", 0),
    ]
    lis = "".join(
        f'<li class="ov-r tone-{tone}"><a href="#" class="ov-r__a"><span class="ov-r__top"><span class="dot"></span><b class="code">{n}</b>'
        f'<span class="ov-r__st">{STATE[r["state"]][2]}</span>{f"<span class=chip-q>{q} for you</span>" if q else ""}</span>'
        f'<span class="ov-r__line">{say}</span><span class="ov-r__host">{r["host"]}</span></a></li>'
        for n, r, tone, say, q in chips)
    row = card("Residents", f'<ul class="ov-rs">{lis}</ul>', end='<a class="link" href="#">Open Residents</a>', sub="2 on mini2, waiting on you first", id_="p-ov-residents")
    needs = card("Needs you", f"""<div class="bigpair">
    <a href="#" class="big tone-parked"><span class="big__n"><span class="tri"></span>3</span><span class="big__l">questions</span></a>
    <a href="#" class="big tone-failed"><span class="big__n"><span class="tri tri--down"></span>4</span><span class="big__l">to fix</span></a>
  </div>
  <ul class="rows">
    <li class="rowpill tone-parked">{ic('parked', 'ic ic--sm')}{tag('api')}<span class="code">gh-2f6a</span><a class="rowpill__act" href="#">Answer</a></li>
    <li class="rowpill tone-parked">{ic('box', 'ic ic--sm')}{tag('api')}<b class="code">triage</b><span>2 questions</span><a class="rowpill__act" href="#">Answer</a></li>
    <li class="rowpill tone-failed">{ic('box', 'ic ic--sm')}<b class="code">labeler</b><span>crash loop</span><a class="rowpill__act" href="#">Resume</a></li>
    <li class="rowpill tone-failed">{ic('failed', 'ic ic--sm')}{tag('web')}<span class="code">gh-f0c2</span><a class="rowpill__act" href="#">Re-run</a></li>
    <li class="rowpill tone-failed">{ic('hourglass', 'ic ic--sm')}{tag('api')}<span class="code">gh-5d10</span><a class="rowpill__act" href="#">Retry</a></li>
  </ul>""", id_="p-needs", cls="kp")
    lead = (f'<p class="te-lead">{ic("info", "ic ic--sm")}<span>Overview gains one card, Residents, under its four numbers; only Needs you is drawn beside it here. '
            f'Its questions also count in Needs you. The rest of Overview is unchanged.</span></p>')
    inner = lead + f'<div class="ov-top">{needs}{row}</div>'
    return shell("Overview", inner, "Overview", parked=3)


# ======================================================================== ResidentPageFlow
FLOW = [
    ("box", "In triage’s container", "Writes <span class=\"code\">/pages/page.json</span>, replacing it whole each time. Nothing else it holds changes: no port, no terminal, no exec."),
    ("fleet", "mini2’s worker, each 5 s tick", "Reads the page when it changed. Checks the format and its caps, takes out its own keys’ values, and keeps the last good page beside the reason a newer one was refused."),
    ("layers", "Valkey", "Holds <span class=\"code\">resident:page:triage</span>, and one question record per question block, in the store skills’ questions use."),
    ("home", "Every console", "Draws the page on triage’s page, a line on Residents and Overview, and its questions in Parked and Needs you."),
    ("edit", "A person", "Answers with <b>question-answer</b>: an operator only, never a tool, audited. Free: nothing starts and nothing spends."),
    ("fleet", "mini2’s worker", "Writes the answer as one file into <span class=\"code\">/inbox</span>, as it writes a steer message for a job. triage reads it but cannot write there."),
    ("box", "In triage’s container", "Reads its inbox with its own cursor in <span class=\"code\">/state</span>, acts, and drops the question from its page; its record closes."),
]


def flow_page():
    steps = "".join(f'<li class="fl-s"><span class="fl-n">{i}</span><div><p class="fl-w">{ic(icon, "ic ic--sm")}<b>{w}</b></p><p class="fl-t">{t}</p></div></li>'
                    for i, (icon, w, t) in enumerate(FLOW, 1))
    flow = card("From the file to an answer, and back", f'<ol class="fl">{steps}</ol>', id_="p-fl-steps")
    same = card("What stays as it is", f"""<ul class="c2-list">
  <li>{ic('shield')}<span><b>Only a person switches it on,</b> with <span class="code">"pages"</span> and <span class="code">"questions": true</span> in the entry. The console never writes the residents block.</span></li>
  <li>{ic('key')}<span><b>The one way in</b> is an answer to a question the resident asked itself: a choice it named, approve or decline, or a person’s text up to 8 KiB, its secrets taken out.</span></li>
  <li>{ic('eye')}<span><b>No script, no styling, no links</b> but to an item it reads or a run that exists. Its words are shown escaped, to operators.</span></li>
  <li>{ic('spend')}<span><b>Money:</b> a page and an answer spend nothing. A question never starts a job, unlike a skill’s question in fresh mode.</span></li>
  <li>{ic('failed')}<span><b>Fail loudly:</b> a page that breaks the format is refused with its reason, never drawn half or blank.</span></li>
</ul>""", id_="p-fl-same")
    fmt = card("The file", f"""<ul class="c2-list">
  <li>{ic('folder')}<span><b>One JSON file,</b> version 1, at most 64 KiB: <span class="code">updatedAt</span>, <span class="code">tone</span>, a <span class="code">summary</span> of up to 200 characters, and up to 20 blocks.</span></li>
  <li>{ic('layers')}<span><b>Five block types:</b> numbers (up to 6), a table (6 columns, 50 rows), a list, text, and a question.</span></li>
  <li>{ic('parked')}<span><b>A question</b> uses the skills’ question words (key, cue, options), plus a third option, <span class="code">choice</span>, with 2 to 4 named choices. At most 3 open.</span></li>
  <li>{ic('chain')}<span><b>A cell</b> is text, a number, an item (<span class="code">github:acme/api#140</span>), a run id, a time, or a status with a tone.</span></li>
</ul><p class="lp-foot">{ic('info', 'ic ic--sm')}<span>The example every card here draws: <span class="code">design/examples/resident-page.triage.json</span>.</span></p>""", id_="p-fl-file")
    inner = f'<div class="cols"><div class="stack">{flow}</div><div class="stack">{same}{fmt}</div></div>'
    return shell("Fleet", inner, "How a resident’s page fits", sub="From the file the resident writes to the answer it reads, through the parts pi-dispatch already has.", back="Residents")


# ======================================================================== styles
CSS = COMMON_CSS + RS_CSS + DETAIL_CSS + """
.code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.te-lead { display: flex; gap: 8px; align-items: flex-start; margin-bottom: var(--space-4); font-size: 13px; line-height: 20px; color: var(--ink-muted); }
.te-lead .ic { flex: none; margin-top: 2px; }
.lp-strip { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; margin-bottom: var(--space-5); padding: 12px 16px; border-radius: var(--radius-lg); background: var(--surface); font-size: 13.5px; color: var(--ink-muted); }
.lp-strip span { display: inline-flex; align-items: center; gap: 6px; }
.lp-strip b { color: var(--ink); font-weight: 650; }
.lp-strip__att { color: var(--attention-ink) !important; }
.lp-line { display: inline-flex; align-items: flex-start; gap: 8px; font-size: 14px; line-height: 20px; color: var(--ink); }
.lp-line .ic { flex: none; margin-top: 2px; }
.lp-line.tone-attention .ic { color: var(--attention-ink); }
.lp-line.tone-ok .ic { color: var(--ok-ink); }
.lp-line.tone-failed .ic { color: var(--failed-ink); }
.lp-line.tone-idle .ic { color: var(--ink-muted); }
.lp-sum { margin-bottom: var(--space-4); padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); }
.lp-sum .lp-line { font-weight: 600; }
.lp-nums { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-bottom: var(--space-4); }
.lp-n { display: grid; gap: 2px; padding: 10px 12px; border-radius: var(--radius-md); border: 1px solid var(--line); }
.lp-n b { font-size: 24px; line-height: 28px; font-weight: 750; font-variant-numeric: tabular-nums; }
.lp-n span { font-size: 12px; line-height: 16px; color: var(--ink-muted); }
.lp-n.tone-attention { background: var(--attention-tint); border-color: transparent; }
.lp-h { margin: var(--space-4) 0 var(--space-2); font-size: 13px; font-weight: 700; color: var(--ink); }
.lp-count { display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-left: 4px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 12px; }
.lp-qs { display: grid; gap: 8px; }
.lp-qs .lp-h { margin-top: 0; }
.lp-q { display: grid; gap: 8px; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 3px 0 0 var(--parked); background: var(--surface-2); }
.lp-q__h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-size: 12.5px; color: var(--ink-muted); }
.lp-q__t { font-size: 14px; line-height: 21px; color: var(--ink); }
.lp-q__c { display: flex; flex-wrap: wrap; gap: 8px; }
.lp-q__free textarea { flex: 1 1 260px; }
.lp-tbl td { vertical-align: middle; font-size: 13px; }
.lp-st { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.lp-st .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ink-faint); }
.lp-st.tone-ok .dot { background: var(--ok); }
.lp-st.tone-attention .dot { background: var(--attention); }
.lp-st.tone-failed .dot { background: var(--failed); }
.lp-more, .lp-fold { margin-top: var(--space-3); }
.lp-more summary, .lp-fold summary { cursor: pointer; font-size: 13px; color: var(--ink-muted); }
.lp-list { margin: var(--space-2) 0 0 18px; display: grid; gap: 4px; font-size: 13px; line-height: 19px; list-style: disc; }
.lp-foot { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-4); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.lp-foot .ic { flex: none; margin-top: 2px; }
.lp-fold { padding: 10px 0; border-top: 1px solid var(--line); }
.lp-fold:first-child { border-top: 0; margin-top: 0; }
.lp-fold summary { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.lp-fold summary b { color: var(--ink); }
.lp-fold__b { margin-top: var(--space-3); }
.lp-fold--card { border: 0; padding: 0; }
.lp-inbox { display: block; margin: 0; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.ld-list { display: grid; gap: 12px; }
.ld-row { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 2px 14px; align-items: baseline; font-size: 14px; line-height: 20px; }
.ld-k { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; color: var(--ink-muted); }
.ld-v { min-width: 0; }
.ld-v small { display: block; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.rc-pair { display: grid; gap: var(--space-3); }
.rc-pair__h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 14px; font-weight: 500; }
.rc-pair__h span { font-size: 12px; color: var(--ink-muted); }
.rc-pair__g { display: grid; grid-template-columns: minmax(0, 1fr) 28px minmax(0, 1fr); gap: var(--space-3); align-items: start; }
.rc-arrow { display: grid; place-items: center; height: 100%; color: var(--ink-muted); }
.rc-card { display: grid; align-content: start; gap: 10px; }
.rc-page { padding: 8px 10px; border-radius: var(--radius-md); background: var(--surface-2); }
.rc-page .lp-line { font-size: 13px; }
.rc-say { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rc-confirm .confirm { margin: 4px 0 0; }
.rs-need--q { background: var(--parked-tint); }
#p-lp-parked .rowpill { flex-wrap: wrap; border-radius: var(--radius-md); }
#p-lp-parked .rowpill .code { white-space: nowrap; overflow-wrap: normal; }
.ov-top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: var(--space-5); align-items: start; }
.ov-rs { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
.ov-r__a { display: grid; gap: 4px; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); color: var(--ink); text-decoration: none; }
.ov-r__a:hover { background: var(--surface-3, var(--surface-2)); }
.ov-r__top { display: flex; align-items: center; gap: 8px; }
.ov-r__top .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ink-faint); }
.ov-r.tone-running .dot { background: var(--running); }
.ov-r.tone-failed .dot { background: var(--failed); }
.ov-r__st { font-size: 12px; color: var(--ink-muted); }
.chip-q { margin-left: auto; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.ov-r__line { font-size: 13px; line-height: 19px; }
.ov-r__host { font-size: 12px; color: var(--ink-muted); font-family: var(--font-mono); }
.fl { display: grid; gap: 0; counter-reset: none; }
.fl-s { display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 12px; padding: 12px 0; border-top: 1px solid var(--line); }
.fl-s:first-child { border-top: 0; }
.fl-n { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--surface-2); font-weight: 750; font-size: 13px; }
.fl-w { display: flex; align-items: center; gap: 7px; font-size: 14px; }
.fl-t { margin-top: 2px; font-size: 13.5px; line-height: 20px; color: var(--ink-muted); }
@media (max-width: 1100px) { .ov-top { grid-template-columns: minmax(0, 1fr); } .rc-pair__g { grid-template-columns: minmax(0, 1fr); } .rc-arrow { transform: rotate(90deg); height: 20px; } }
@media (max-width: 760px) {
  .lp-nums { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ld-row { grid-template-columns: minmax(0, 1fr); }
  .lp-st { white-space: normal; }
}
"""


# ======================================================================== READMEs
FMT = """
**The file, version 1** (`page.json`, at most 64 KiB):

| Field | What it holds |
|---|---|
| `version` | 1 |
| `updatedAt` | when the resident wrote it, UTC |
| `tone` | `ok`, `attention`, `failed` or `idle`: the page's own state, drawn as a glyph and a colour |
| `summary` | one line, up to 200 characters |
| `blocks` | up to 20, drawn in this order: numbers, then questions, then the rest as written |

| Block | What it holds |
|---|---|
| `numbers` | up to 6 items: a `label` (40 characters), an integer `value`, an optional `tone` |
| `table` | a `title`, up to 6 `columns` and 50 `rows`; a cell is text, an integer, `{"item": "github:owner/repo#n"}`, `{"job": "gh-03a9"}`, `{"time": "…Z"}` or `{"status": tone, "text": …}` |
| `list` | a `title` and up to 20 items, folded |
| `text` | up to 2,000 characters |
| `question` | `key`, `cue` and `options` as a skill's question uses them, the `question` (4,000 characters), an optional `item`; with `options: "choice"`, 2 to 4 `choices` of a `key` and a `label`. At most 3 open |

An item links only when its repository is in the resident's `reads`, and a run id only when the run exists. Anything else in the file refuses the whole page with its reason (`page-too-big`, `page-invalid`, `page-too-many-questions`), and the last good page stays shown beside it.
"""

README = {
"ResidentPage": f"""
A resident's page with its **living page** first: what the resident is doing, in its own blocks, with the questions it asks you. Today the page shows only how the resident runs (segments, beats, restarts, the feed, the entry, the audit), never its work.

**How a person uses it.**
- **One status line** under the title: segment, beat, restarts and today's money, said once.
- **Its page** (`p-lp-page`), drawn from the file the resident writes:
  - its summary line, with its tone;
  - its numbers;
  - **Waiting on you:** each question with the cue's fixed words, what it is about, and one button per answer. An answer goes to the resident's inbox;
  - its tables and lists, a list folded.
- **What it gets** (`p-lp-gets`), one line per kind as a run's Loaded card: image, models and keys by name, what it reaches and reads, its exchange, its page.
- **Segments** (`p-lp-segments`): started, lasted, why it ended, settled. How a segment settles is said once, under the table.
- **Pages** (`p-lp-pages`, #1162): the HTML pages it keeps in `/pages`, each opened as a page with scripts, forms and loads blocked.
- **More** (`p-lp-more`): the lifecycle feed, its entry and its audit, folded.

**Panels.** `p-lp-status`, `p-lp-page`, `p-lp-segments`, `p-lp-gets`, `p-lp-pages`, `p-lp-more`.

**The server provides.**
- **Today:** everything ResidentDetail draws.
- **New:** the entry's `"pages"` with `"questions": true`, two mounts (`/pages` read-write, #1162; `/inbox` read-only, #1166), the worker's reader of `page.json` with its checks, `resident:page:<name>` in Valkey, a question record per question block, and each answer as a file in `/inbox`, as a steer message reaches a job (ResidentPageFlow).

**Who sees what.** Operators read the page and answer. A viewer sees its state, its time and its questions' fixed words (ResidentPageStates). An agent reads ids, counts and the cue words only.

**Why it works this way.**
- **Its work first.** A person opens a resident to see what it did and what it needs; how it runs is a line and a fold.
- **Each fact once.** Today the spent hold is said six times on two pages.
- **Fixed blocks, not HTML.** The resident reads issues, so its words can carry anyone's text. The console draws them with its own components, escaped, under its own CSP.
- **Questions are the skills' questions.** Same words, same Parked list, same person-only answer.

{FMT}
**Fixture note.** triage, its host, entry, segments, feed and audit are the fixture, as on ResidentDetail. Its page is `design/examples/resident-page.triage.json`, sample.
""",
"ResidentPageStates": """
What a resident's page card shows in each state, where its questions go, what an answer looks like, and what a viewer sees.

**How a person uses it.**
- **Its page, in each state:** live, not switched on, refused (with the reason and the last good page), stale, stopped (answers wait in the inbox), not known.
- **After an answer:** the question shows who answered what, and the file the worker wrote into `/inbox`, in the shape a steer message has (`INT-STEER-INBOX-CONTRACT`). It closes when the resident drops the question from its page.
- **In Parked:** a resident's questions list with the runs' questions, with the same Answer.
- **As a viewer sees it:** the state, the time and the questions' fixed words; no words the resident wrote.

**Panels.** `p-lp-states`, `p-lp-answered`, `p-lp-parked`, `p-lp-viewer`.

**The server provides.** As ResidentPage: the page in Valkey with its read time and, for a refused page, the reason and the last good copy; the question records; the answer file in the inbox.

**Who sees what.** Operators answer; viewers see fixed words; agents ids and counts.

**Why it works this way.**
- **Never blank, never half.** A refused or unread page says why, beside what was last good.
- **A stopped resident can still be asked.** Its answers wait in its inbox, so a person need not wait for a restart.

**Fixture note.** triage and labeler and their times are the fixture. Sample: the refused size, the stale time and the answer.
""",
"ResidentsCompact": """
The Residents tab, calmer: one summary line, each fact said once, and the two residents of one exchange drawn as a pair.

**How a person uses it.**
- **One summary line** in place of four number cards: how many, how many run, today's money, what they reserve.
- **Needs a look** says each problem once: a crash loop, a spent hold, and now the questions a resident asks (*Answer*).
- **The pair:** *triage sends to labeler*, side by side with an arrow. Each card: state, purpose, its page's summary line, one sentence on how it runs, *Open*, and its questions.
- **Resume opens on the card** it resumes (labeler), not mid-page.
- **Every state** is folded at the bottom.

**Panels.** `p-rs-tabs`, `p-rc-summary`, `p-rc-needs`, `p-rc-pair`, `p-rc-states`.

**The server provides.** What ResidentsScreen reads, plus each page's summary line and question count.

**Who sees what.** As ResidentsScreen; a viewer's card shows the page's state, not its words.

**Why it works this way.**
- **Two residents do not need four number cards.** A line says it.
- **A fact said once is read.** The spent hold lives in Needs a look; the card says only what the resident does now.
- **An exchange is a flow,** so the pair is drawn as one.

**Fixture note.** triage and labeler are the fixture. Sample: triage's page line.
""",
"OverviewResidents": """
Overview's **Residents** card: one chip per resident, so a person sees every resident at a glance and opens one in a tap.

**How a person uses it.**
- **One chip per resident:** a state dot, its name, its state, a count when it waits on you, its page's summary line (or its state's sentence) and its host. A tap opens its page.
- **Order:** waiting on you first, then problems, then the rest by name. At most 6 chips, then *+N in Residents*.
- **Needs you** counts a resident's questions with the runs' questions, and lists the resident once with *Answer*.
- The card is not drawn when the triggers file has no residents.

**Panels.** `p-needs`, `p-ov-residents`.

**The server provides.** What the Residents tab reads, plus each page's summary line and question count.

**Who sees what.** A viewer's chip shows the state and the question count, not the page's words.

**Why it works this way.**
- **Residents run all day,** so Overview shows them all day, not only when one breaks.
- **One tap** from Overview to the resident's page.

**Fixture note.** triage and labeler are the fixture. Sample: the summary lines and the question count.
""",
"ResidentPageFlow": f"""
How a resident's living page fits pi-dispatch: from the file the resident writes to a person's answer it reads, through the parts pi-dispatch already has.

**The steps.**
1. The resident writes `/pages/page.json` (#1162's folder), replacing it whole.
2. Its worker reads it on its 5 second tick when it changed, checks it, takes out its own keys' values, and keeps the last good page.
3. Valkey holds `resident:page:<name>` and a question record per question block, in the store skills' questions use.
4. Every console draws it: the resident's page, Residents, Overview, Parked and Needs you.
5. A person answers with `question-answer`: an operator only, never a tool, audited, free.
6. The worker writes the answer as one file into `/inbox`, read-only in the container, as it writes a steer message for a job.
7. The resident reads its inbox with its own cursor in `/state` and drops the question from its page; the record closes.

**What stays as it is.**
- **Only a person switches it on,** with `"pages"` and `"questions": true` in the entry; the console never writes the residents block.
- **The one way in** is an answer to a question the resident asked itself: no port, no terminal, no exec.
- **No script, no styling;** links only to an item it reads or a run that exists.
- **Free:** a page and an answer spend nothing, and a question never starts a job.
- **Fail loudly:** a page that breaks the format is refused with its reason.

**Panels.** `p-fl-steps`, `p-fl-same`, `p-fl-file`.

{FMT}
**Fixture note.** triage and mini2 are the fixture; the example file is sample.
""",
}


if __name__ == "__main__":
    write("ResidentPage", card_marker("Fleet", 2400, 1440, "A resident’s page with its living page first: its summary, numbers, questions and latest work, then one line per kind"),
          "triage, its page", resident_page(), CSS)
    write("ResidentPageStates", card_marker("Fleet", 1500, 1440, "The living page in each state, after an answer, in Parked and as a viewer sees it"),
          "A resident’s page, in each state", states_page(), CSS)
    write("ResidentsCompact", card_marker("Fleet", 1500, 1440, "The Residents tab, calmer: one summary line, each fact once, the exchange pair drawn as a pair"),
          "Residents, calmer", compact_page(), CSS)
    write("OverviewResidents", card_marker("Screens", 900, 1440, "Overview’s Residents card: one chip per resident, waiting on you first"),
          "Overview, residents", overview_page(), CSS)
    write("ResidentPageFlow", card_marker("Fleet", 1300, 1440, "How a resident’s living page fits: from the file it writes to the answer it reads"),
          "How a resident’s page fits", flow_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("resident page cards written")
