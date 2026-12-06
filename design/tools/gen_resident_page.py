"""A resident's living page and the calmer residents pages (#1160): every residents card of Fleet, drawn as the console
renders them since #1167 (`admin/src/console/panels/residents.mjs`), and two proposed cards beside them.

Every card that draws a page draws it from `design/examples/resident-page.triage.json`, after `check_page` holds it to the
format (v1), so the example and the cards cannot drift apart.

Built (#1167, with #1162, #1164 and #1166), one layout:
- ResidentsScreen, ResidentsCompact, ResidentsViewer and ResidentsPhone: the Residents tab, one summary line, Needs a look as
  the one place a problem is said, the exchange pair drawn as a pair, every state folded.
- ResidentPage and ResidentDetail: a resident's page, its status line, its living page first, what it gets one line per
  kind, its segments, its pages and the rest folded under More (ResidentDetail draws More open).
- ResidentPageStates: what the page card says in each state, after an answer, in Parked and to a viewer.
Built (#1168): OverviewResidents, Overview's Residents card in its states, drawn with gen_overview.py's card.
Proposed: ResidentPageFlow, a guide."""
import json
import re
from pathlib import Path
from pulse import *
from gen_config2 import COMMON_CSS
from gen_residents import (sbadge, STATE, code, mem, cores, mins, utc, TODAY, YESTERDAY, TRIAGE, LABELER, HOLD_SPENT, tabs, act,
                           tbl, FEED, AUDIT, AUDIT_ICON, entry_text, MEANING, SEGMENTS, keys, CSS as RS_CSS, DETAIL_CSS)
from gen_overview import (RESIDENTS_CSS as OVERVIEW_RESIDENTS_CSS, rchip, residents_card, CRASH_LINE, TRIAGE_LINE, TRIAGE_PAGE_LINE,
                          UNKNOWN_LINE, UNKNOWN_NOTE)

EXAMPLE = Path(__file__).resolve().parent.parent / "examples" / "resident-page.triage.json"
PAGE = json.loads(EXAMPLE.read_text())


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


# ======================================================================== the format, v1
PAGE_MAX_BYTES = 65536
# Each question block brings 8 KiB to the page beside its 64 KiB, and counts toward its own cap, never toward the 20 blocks.
QUESTION_BYTES = 8192
CAPS = dict(summary=200, blocks=20, numbers=6, columns=6, rows=50, list=20, text=2000, label=40, question=4000, choices=4, questions=50)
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
    assert set(page) <= {"version", "updatedAt", "tone", "summary", "blocks"} and page["version"] == 1
    assert TIME_RE.match(page["updatedAt"]) and page["tone"] in TONES and len(page["summary"]) <= CAPS["summary"]
    blocks = page["blocks"]
    asks = [b for b in blocks if b["type"] == "question"]
    assert len(blocks) - len(asks) <= CAPS["blocks"]
    assert len(asks) <= CAPS["questions"] and len({b["key"] for b in asks}) == len(asks)
    assert len(raw.encode()) <= PAGE_MAX_BYTES + len(asks) * QUESTION_BYTES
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


# ======================================================================== drawn as the console renders them
def sm(glyph):
    return ic(glyph, "ic ic--sm")


def panel(id_, inner):
    """A panel as the page draws it: `<section id data-panel>` around what its renderer returns."""
    return f'<section id="{id_}" data-panel>{inner}</section>'


def kcard(title, body, sub="", end="", flush=False):
    """The kit's card (`ui.card`): a div, its head, then its body."""
    head = (f'<div class="card__head"><h2>{title}</h2>{f"<span class=card__sub>{sub}</span>" if sub else ""}'
            f'{f"<span class=end>{end}</span>" if end else ""}</div>')
    return f'<div class="card{" card--flush" if flush else ""}">{head}{body}</div>'


def toneline(tone, glyph, text):
    """A sentence with its tone's glyph (`toneLine`)."""
    return f'<span class="lp-line tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


TONE_GLYPH = {"ok": "done", "attention": "attention", "failed": "failed", "idle": "info"}
# Each state of a living page as a tone, a glyph and a word (`PAGE_STATE_WORDS`).
PAGE_STATE = {"live": ("ok", "done", "Live"), "off": ("idle", "info", "Not switched on"), "none": ("idle", "clock", "None yet"),
              "refused": ("failed", "failed", "Refused"), "stale": ("attention", "clock", "Stale"), "stopped": ("attention", "pause", "Stopped"),
              "unknown": ("idle", "info", "Not known")}
UPDATED = utc(TODAY, PAGE["updatedAt"][11:16])
NEEDS_ORDER = "crash loops first, then refusals, exits 2, egress lost or unconfirmed, shared worker names, questions and holds spent"
CRASH = f"Stopped at {utc(TODAY, LABELER['stopped_at'])} after {LABELER['restart'][0] + 1} failures in {LABELER['restart'][1]} minutes. Resume starts it from its entry."
VIEWER_TEXT = ("You see each resident&#39;s state, host, segments, heartbeat, restarts and spend, of its living page its state, its time and its "
               "questions&#39; fixed words, and on its page the job lines its feed copy holds, a job&#39;s folder by its last part. Its entry and its own "
               "folders, the credentials it holds by name, its egress hosts, the reason codes behind its state and behind each segment&#39;s end, the words "
               "its living page holds, its audit rows, Pause, Resume and the answers to its questions are for operators.")


# ======================================================================== the Residents tab
def summary_strip():
    t = TRIAGE
    return panel("p-rs-summary", f'<div class="lp-strip"><span>{sm("box")}<b>2</b> residents on mini2</span><span>{sm("running")}<b>1</b> running</span>'
                 f'<span>{sm("spend")}<b>${t["spent"]} of ${t["day_hold"]}</b> settled today</span>'
                 f'<span>{sm("layers")}<b>{mem(t["memory"])} and {cores(t["cpus"])}</b> reserved on mini2 before any job, no job slot</span></div>')


def needs(operator=True):
    rows = [
        ("failed", "failed", "labeler", "stopped in a crash loop: it failed more often than its restart window allows", "crash-loop",
         btn("Resume", "paid", "play") if operator else btn("Open", "", "chev-r"), ""),
        ("parked", "parked", "triage", f"asks {len(ASKS)} questions on its page, which a person answers there or on the Parked page", "", btn("Open", "", "chev-r"), " rs-need--q"),
        ("attention", "key", "triage", f"spent its ${TRIAGE['day_hold']} day hold: {HOLD_SPENT}", "hold-spent", btn("Open", "", "chev-r"), ""),
    ]
    lis = "".join(f'<li class="rs-need{q}"><span class="tile tile--sm tone-{tone}">{sm(glyph)}</span><div><p><b class="code">{n}</b> {said}'
                  f'{(" " + code(reason)) if reason and operator else ""}</p></div>{action}</li>' for tone, glyph, n, said, reason, action, q in rows)
    return panel("p-rs-needs", kcard("Needs a look", f'<ul class="rs-needs">{lis}</ul>', sub=NEEDS_ORDER))


def rcard(name, r, page_line, say, operator=True):
    """One resident's card (`residentCard`): its state, its purpose (an operator's alone, #1176), its page's line or a sentence of its state, Open and its action."""
    page = f'<p class="rc-page">{page_line}</p>' if page_line else ""
    s = f'<p class="rc-say">{say}</p>' if say else ""
    return (f'<section class="card rs-card" aria-labelledby="rs-{name}"><div class="rs-head"><h2 id="rs-{name}" class="code">{name}</h2>{sbadge(r["state"])}</div>'
            f'{f"""<p class="rs-purpose">{E(r["purpose"])}</p>""" if operator else ""}{page}{s}<div class="rs-act">{btn("Open", "", "chev-r")}{act(r, operator)}</div></section>')


def pair(operator=True):
    t_line = (toneline(PAGE["tone"], TONE_GLYPH[PAGE["tone"]], E(PAGE["summary"])) if operator else
              toneline(PAGE["tone"], TONE_GLYPH[PAGE["tone"]], f'Its page asks for a look. <small class="faint">Live, updated {UPDATED}</small>'))
    triage = rcard("triage", TRIAGE, t_line, "", operator)
    labeler = rcard("labeler", LABELER, "", toneline("failed", "failed", CRASH), operator)
    return panel("p-rs-list", f'<section class="rc-pair" aria-label="triage and labeler, one exchange"><h2 class="rc-pair__h">{sm("chain")}<b class="code">triage</b> and '
                 f'<b class="code">labeler</b> share one exchange<span>on mini2</span></h2><div class="rc-pair__g">{triage}'
                 f'<span class="rc-arrow" aria-hidden="true">{ic("chev-r")}</span>{labeler}</div></section>')


def every_state():
    rows = "".join(f'<tr><td data-l="">{sbadge(s)}</td><td class="wide" data-l="">{E(say)}</td><td class="act" data-l="">{E(a)}</td></tr>' for s, say, a in MEANING)
    return panel("p-rs-states", f'<div class="card"><details class="lp-fold lp-fold--card"><summary><b>Every state</b><span>what each means, and its one action</span></summary>'
                 f'<div class="lp-fold__b"><div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><caption class="sr">Every state a resident can show</caption>'
                 f'<thead><tr><th scope="col">State</th><th scope="col">What it means</th><th scope="col" class="act">Its one action</th></tr></thead>'
                 f'<tbody>{rows}</tbody></table></div></div></details></div>')


# Resume, previewed for labeler after its crash loop: the action's own lines (`resident-resume`), as the confirm slot
# opens them under the cards (Needs a look and the cards are one slot-after stack).
L = LABELER
RESUME = confirm("paid", "Resume resident labeler, from its entry as the triggers file reads now", [
    f"It is stopped by a stored pause: a crash loop: it failed more often than its restart window allows, by mini2 at {TODAY} {L['stopped_at']} UTC",
    f"Admits labeler from its entry in the triggers file as it reads now (entry {L['entry_digest']}), so an entry narrowed while it was stopped comes back narrow; its restarts count from 0",
    f"It gets its forge token again (profile {L['forge']['profile']} on {L['forge']['host']}) and calls no model",
    "Clears only labeler&#39;s pause, and only if it is still the one shown here; the fleet&#39;s queues and the other residents are unchanged",
    "Audited as resident-resume",
], "Pause labeler again", "Resume labeler")

TITLE_SUB = "Long-running services you reviewed, each supervised by its worker outside the job slots, with one kind of credential."


def tab_page(operator=True):
    viewer = "" if operator else panel("p-rs-viewer", f'<p class="collapsed">{sm("eye")}<b>Viewer.</b> {VIEWER_TEXT}</p>')
    inner = (f'<div class="stack">{panel("p-rs-tabs", tabs("Residents"))}{viewer}{summary_strip()}</div>'
             f'<div class="stack" data-slot-after>{needs(operator)}{pair(operator)}</div>{RESUME if operator else ""}'
             f'<div class="stack">{every_state()}</div>')
    return shell("Fleet", inner, "Residents", sub=TITLE_SUB, role="operator" if operator else "viewer")


# ======================================================================== a resident's page
def status_strip():
    t = TRIAGE
    return panel("p-lp-status", f'<div class="lp-strip"><span>{sm("running")}<b>{t["uptime"]}</b> in segment {t["segment"]}, since {utc(TODAY, t["since"])}</span>'
                 f'<span>{sm("beat")}beat <b>{t["beat"]}</b> ago, missed after {mins(t["heartbeat"])}</span>'
                 f'<span>{sm("rerun")}<b>{t["restarts_window"]}</b> restarts in {t["restart"][1]} minutes, stops past {t["restart"][0]}</span>'
                 f'<span class="lp-strip__att">{sm("key")}<b>${t["spent"]} of ${t["day_hold"]}</b> settled today: spent, {HOLD_SPENT}</span></div>')


def item_link(ref):
    return f'<a class="link code" href="#">{E(ref.split(":", 1)[1])}</a>'


def page_cell(c):
    if isinstance(c, int):
        return f'<span class="lp-num">{c}</span>'
    if isinstance(c, str):
        return E(c)
    if "item" in c:
        return item_link(c["item"])
    if "job" in c:
        return f'<a class="code" href="#">{E(c["job"])}</a>'
    if "time" in c:
        return utc(c["time"][:10], c["time"][11:16])
    return f'<span class="lp-st tone-{c["status"]}"><span class="dot"></span>{E(c.get("text", ""))}</span>'


def page_block(b):
    if b["type"] == "numbers":
        return '<div class="lp-nums">' + "".join(f'<div class="lp-n tone-{i.get("tone", "idle")}"><b>{i["value"]}</b><span>{E(i["label"])}</span></div>' for i in b["items"]) + "</div>"
    if b["type"] == "table":
        return f'<h3 class="lp-h">{E(b["title"])}</h3>' + tbl(E(b["title"]), [(E(c), False) for c in b["columns"]], [[page_cell(c) for c in r] for r in b["rows"]])
    if b["type"] == "list":
        return f'<details class="lp-more"><summary>{E(b["title"])}</summary><ul class="lp-list">' + "".join(f"<li>{E(i)}</li>" for i in b["items"]) + "</ul></details>"
    if b["type"] == "text":
        return f'<p class="lp-text">{E(b["text"])}</p>'
    return ""


CUES = {"input": "Awaiting input", "decision": "Awaiting decision", "owner-decision": "Awaiting owner decision", "information": "Awaiting information"}
HINT = "Nothing is sent until you confirm. The answer starts no run and spends nothing."


def forms(b):
    """A question's answer forms (`questionAnswerForms`): one button per choice, approve and decline, or a text box."""
    if b["options"] == "choice":
        return '<div class="qform__act">' + "".join(btn(E(c["label"]), "answer", sm=False) for c in b["choices"]) + f'</div><p class="field__hint">{HINT}</p>'
    if b["options"] == "approve-decline":
        return (f'{btn("Preview approval", "primary", "done", sm=False)}<label>Reason for declining (optional)</label>'
                f'<textarea class="input" rows="2" placeholder="Why not?"></textarea>{btn("Preview decline", "danger", sm=False)}')
    return f'<textarea class="input" rows="3" aria-label="Your answer"></textarea><div class="qform__act">{btn("Preview the answer", "answer", "comment", sm=False)}</div><p class="field__hint">{HINT}</p>'


def question(b, said=None, operator=True):
    """A question block (`pageQuestion`): the cue's fixed words, what it is about, the question (an operator's), its state, and
    its forms while it is open."""
    about = f' <span class="lp-about">about {item_link(b["item"])}</span>' if operator and "item" in b else ""
    head = f'<p class="lp-q__h">{chip(CUES[b["cue"]], "parked", "parked")}{about}</p>'
    text = f'<p class="lp-q__t">{E(b["question"])}</p>' if operator else ""
    state = f'<p class="lp-q__s">{said or "Waiting for an answer."}</p>'
    return f'<div class="lp-q{" lp-q--done" if said else ""}">{head}{text}{state}{forms(b) if operator and not said else ""}</div>'


FOOT = (f'<p class="lp-foot">{sm("info")}<span>Written by triage in <span class="code">/pages/page.json</span>, checked by mini2&#39;s worker and drawn by the '
        f'console: no script or styling of its own. An answer goes to triage&#39;s read-only /inbox and is audited as <b>question-answer</b>; it starts no run and spends nothing.</span></p>')


def living_page(answered=None):
    """Its page (`residentLivingPage`), an operator's: the summary with its tone, the numbers, its questions, then its other blocks
    in its own order."""
    answered = answered or {}
    blocks = PAGE["blocks"]
    nums = "".join(page_block(b) for b in blocks if b["type"] == "numbers")
    open_n = sum(1 for b in ASKS if b["key"] not in answered)
    head = "Waiting on you" if open_n else "Its questions"
    qs = (f'<div class="lp-qs"><h3 class="lp-h">{head} <span class="lp-count">{open_n or len(ASKS)}</span></h3>'
          + "".join(question(b, answered.get(b["key"])) for b in ASKS) + "</div>")
    rest = "".join(page_block(b) for b in blocks if b["type"] not in ("numbers", "question"))
    summary = f'<p class="lp-sum">{toneline(PAGE["tone"], TONE_GLYPH[PAGE["tone"]], E(PAGE["summary"]))}</p>'
    badge = f'<span class="badge tone-ok">{ic("done")}Live</span>'
    return panel("p-lp-page", kcard("Its page", summary + nums + qs + rest + FOOT, sub=f"written by triage, updated {UPDATED}", end=badge))


def model_rows(t):
    rate = {"openrouter/nace-ai/drex-max": "$0.06", "openai/gpt-5": "$1.25"}
    lis = "".join(f'<li><span class="code">{m}</span>{" <small class=lp-tag>decisions</small>" if kind == "decisions" else ""} <small>{rate[m]} per million input tokens</small></li>' for m, kind in t["models"])
    return f'<ul class="lp-models">{lis}</ul>'


def gets_row(glyph, kind, value, more=""):
    return f'<li class="ld-row"><span class="ld-k">{sm(glyph)}{kind}</span><span class="ld-v">{value}{f"<small>{more}</small>" if more else ""}</span></li>'


def gets(operator=True):
    t = TRIAGE
    where = f'on <b>{t["host"]}</b> {venue(t["venue"])} {tag(t["project"])}, {mem(t["memory"])} and {cores(t["cpus"])}, no job slot'
    lease = f'its lease held by {t["host"]}, generation {t["lease"]}.'
    rows = [gets_row("box", "Image", code(t["image"]) if operator else where, (f'{where}; command {code(t["command"])}; ' if operator else "") + lease)]
    rows.append(gets_row("bolt", "Models", model_rows(t), "1 decision model on openrouter; 1 chat model on openai" + (f"; keys by name: {keys(t)}" if operator else "")))
    rows.append(gets_row("globe", "Reaches", ", ".join(code(h) for h in t["egress"]) if operator else "its entry&#39;s hosts, which are for operators",
                         f'port 443 only, through the host&#39;s proxy, on {code("pi-resident-triage-net")}'))
    if operator:
        rows.append(gets_row("queue", "Reads", "trigger 3; " + ", ".join(t["reads"]["repos"]), "the job lines its feed copy holds, mounted read-only at /feed"))
    rows.append(gets_row("chain", "Exchange", f'with <a href="#" class="code">{t["exchange"]["partner"]}</a>', "one folder each way: it writes its own and reads its partner&#39;s"))
    rows.append(gets_row("parked", "Pages", "page.json and the pages it keeps in /pages; an inbox for answers, read-only at /inbox",
                         f'its entry says {code("pages")}, with {code("questions")}'))
    return panel("p-lp-gets", kcard("What it gets", f'<ul class="ld-list">{"".join(rows)}</ul>', sub="from its entry, as reviewed, and its worker"))


def segments(operator=True):
    def lasted(a, b):
        (d1, t1), (d2, t2) = a, b
        m = (int(t2[:2]) * 60 + int(t2[3:])) - (int(t1[:2]) * 60 + int(t1[3:])) + (1440 if d2 != d1 else 0)
        return f"{m // 60}h {m % 60}m"
    def settled(why, res, st, basis):
        if res is None:
            return '<span class="faint">none</span><small class="rd-how">no model key</small>'
        return st + (f'<small class="rd-how">at its reservation{": its holder was gone" if why == "crashed" and operator else ""}</small>' if basis == "reservation" else "")
    heads = [("Segment", False), ("Started", False), ("Lasted", False)] + ([("Why it ended", False)] if operator else []) + [("Settled", True)]
    rows = [[str(n), utc(*a), lasted(a, b)] + ([f'<span class="rd-why">{words}</span><span class="code rd-code">{why}</span>'] if operator else [])
            + [settled(why, res, st, basis)] for n, a, b, why, words, res, st, basis in SEGMENTS]
    foot = ('<p class="rd-foot">With a verified exit line a segment settles at what its answered calls cost, plus the pre-call bound of each call left '
            'unanswered or in flight, that bound part capped at its reservation. Without one, or with one that cannot say what its calls cost, it settles at its '
            'reservation, as a row marked at its reservation did. From Valkey, so every host shows them.</p>')
    return panel("p-lp-segments", kcard("Segments", tbl("Segments, newest first", heads, rows) + foot, sub="one container each, newest first; each reserves before it starts", flush=True))


PAGES = [("decisions.html", "15:30", "9 KB"), ("overview.html", "15:30", "18 KB")]


def pages_card():
    """Its pages (`residentPagesCard`, #1162): the files in /pages but page.json, each opened through the console."""
    lis = "".join(f'<li class="rowpill">{sm("folder")}<b class="code">{n}</b><span>{utc(TODAY, at)}, {z}</span><a class="rowpill__act" href="#">Open</a></li>' for n, at, z in PAGES)
    note = (f'<p class="lp-foot">{sm("shield")}<span>Opened inside the console in a sealed frame: an HTML page as a page where this console&#39;s host sets '
            f'PI_ARTIFACTS_RENDER_HTML=1, its own scripts running only with PI_ARTIFACTS_SCRIPTS=1 too, never with your session; otherwise as text. '
            f'page.json is drawn as Its page, never listed here. Kept on mini2.</span></p>')
    return panel("p-lp-pages", kcard("Pages", f'<ul class="rows">{lis}</ul>' + note, sub="the files triage keeps in /pages"))


def more(opened=False, operator=True):
    """More (`residentMore`): the lifecycle feed, its entry and its audit, each folded."""
    feed = tbl("Lifecycle lines in its copy, newest first", [("At", False), ("Event", False), ("Job", False), ("Fields", False)],
               [[utc(TODAY, tm), code(ev), ("id", f'<span class="code"><a href="#">{j}</a></span>'), f'<span class="rd-fields">{f}</span>'] for tm, ev, j, f in FEED])
    feed += (f'<p class="lp-foot">{sm("info")}<span>Ids and closed codes only. Mounted read-only at /feed. Each host keeps its own feed, so a job another host '
             'admitted is in that host&#39;s feed, not in this copy.</span></p>')
    entry = (f'<pre class="code rd-entry">{E(entry_text())}</pre><p class="rd-entry-n">{sm("shield")}<span><b>Only a person changes this, in the triggers file.</b> '
             'The console shows it and has no control to change it, and its own writes to the file carry it through untouched. A change to the entry restarts the resident from it.</span></p>')
    audit = tbl("Its audit rows, newest first", [("At", False), ("What", False), ("Detail", False)], [[utc(*w), f'<span class="rd-act">{sm(AUDIT_ICON[a])}{a}</span>', d] for w, a, d in AUDIT])
    audit += ('<p class="lp-foot">From mini2&#39;s resident audit file: its worker&#39;s own rows, and the pauses and resumes made with pi-dispatch resident on that host. '
              'A pause or resume made in the console is in the console&#39;s audit log, not here: a person&#39;s pause shows here as its worker&#39;s stop, reason paused.</p>')
    parts = [("Lifecycle feed", f"{len(FEED)} lines, newest first", feed),
             ("Its entry", "read-only, changed in the triggers file" if operator else "for operators", entry if operator else '<p class="note">The entry as the triggers file holds it is for operators.</p>'),
             ("Audit", f"{len(AUDIT)} rows: starts, stops, pauses and resumes, newest first" if operator else "for operators", audit if operator else '<p class="note">A resident&#39;s audit rows are for operators.</p>')]
    body = "".join(f'<details class="lp-fold"{" open" if opened else ""}><summary><b>{t}</b><span>{s}</span></summary><div class="lp-fold__b">{b}</div></details>' for t, s, b in parts)
    return panel("p-lp-more", kcard("More", body, sub="folded until you need it"))


def restart_btn(r, operator=True):
    """A resident's second action on its own page (`residentRestart`, #1191): Restart while its worker runs it or is
    starting it, with no stored pause; none for a viewer."""
    if not operator or r["state"] not in ("running", "starting", "restarting"):
        return ""
    return btn("Restart", "ghost", "rerun", sm=False)


def resident_page(opened=False):
    t = TRIAGE
    inner = (f'<div class="stack">{panel("p-rd-tabs", tabs(None))}{status_strip()}</div>'
             f'<div class="cols"><div class="stack">{living_page()}{segments()}</div><div class="stack">{gets()}{pages_card()}{more(opened)}</div></div>')
    end = f'{sbadge(t["state"])}{act(t, sm=False)}{restart_btn(t)}'
    return shell("Fleet", inner, "triage", sub=E(t["purpose"]), end=end, back="Residents")


# ======================================================================== ResidentPageStates
STATES = [
    ("live", f"Live, updated {UPDATED}.", "none"),
    ("off", "Not switched on: its entry has no <span class=\"code\">pages</span>. An operator adds it in the triggers file.", "Add pages to its entry, if it should have one"),
    ("none", "Switched on, and no page yet: its worker reads page.json from its /pages folder each minute.", "Wait a minute, or look at what it writes"),
    ("refused", f"A newer page was refused (<span class=\"code\">page-too-big</span> at {utc(TODAY, '15:38')}). Shown: its last good page, updated {utc(TODAY, '15:20')}.", "Fix what the resident writes"),
    ("stale", f"Running, and no new page for 12m: shown as of {utc(TODAY, '15:26')}.", "Open its feed and audit under More"),
    ("stopped", f"Shown as of the stop, updated {utc(TODAY, '15:21')}. Its questions can still be answered: an answer waits for it and is in its /inbox when it starts.", "Resume"),
    ("unknown", "Not known: Valkey did not answer, so its page could not be read.", "none: the next refresh tries again"),
]


def states_card():
    rows = "".join(f'<tr><td data-l="">{toneline(PAGE_STATE[s][0], PAGE_STATE[s][1], "<b>" + PAGE_STATE[s][2] + "</b>")}</td><td class="wide" data-l="">{say}</td><td class="act" data-l="">{a}</td></tr>'
                   for s, say, a in STATES)
    table = (f'<div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><caption class="sr">Its page in each state</caption>'
             f'<thead><tr><th scope="col">State</th><th scope="col">What its page card says</th><th scope="col" class="act">What to do</th></tr></thead><tbody>{rows}</tbody></table></div>')
    return panel("p-lp-states", kcard("Its page, in each state", table, sub="never blank: each state is said", flush=True))


def answered_card():
    route, repro = ASKS
    done = {route["key"]: f"Answered, and in triage&#39;s /inbox: <b>Queue a review</b>, by ops at {utc(TODAY, '15:36')}.",
            repro["key"]: f"Answered, waiting for triage: <b>Approve</b>, by ops at {utc(TODAY, '15:37')}."}
    body = "".join(question(b, done[b["key"]]) for b in ASKS)
    msg = {"v": 1, "id": "7c1e0b4a9d2f4e6b8a1c3d5e7f9a0b2c", "mode": "answer", "source": "console", "content": {"key": route["key"], "generation": 1, "answer": {"choice": "review"}}}
    line = f'<pre class="code rd-entry">{E(json.dumps(msg))}</pre>'
    return panel("p-lp-answered", kcard("After an answer", f'<div class="lp-qs">{body}</div><p class="lp-h">The file in <span class="code">/inbox/000001-7c1e0b4a9d2f4e6b8a1c3d5e7f9a0b2c.json</span>, as a steer message reaches a job</p>' + line,
                                        sub="who answered what, and when: an operator&#39;s"))


def parked_card():
    rows = (f'<ul class="rows">'
            f'<li class="rowpill tone-parked">{sm("parked")}{tag("api")}<span class="code">gh-2f6a</span><span>Awaiting decision, a run</span><a class="rowpill__act" href="#">Answer</a></li>'
            f'<li class="rowpill tone-parked">{sm("box")}{tag("api")}<b class="code">triage</b><span>Awaiting decision, about acme/api#140</span><a class="rowpill__act" href="#">Answer</a></li>'
            f'<li class="rowpill tone-parked">{sm("box")}{tag("api")}<b class="code">triage</b><span>Awaiting owner decision</span><a class="rowpill__act" href="#">Answer</a></li></ul>')
    note = f'<p class="lp-foot">{sm("info")}<span>A resident&#39;s questions list with the runs&#39; questions, and count in Overview&#39;s Needs you. Same words, same answer.</span></p>'
    return panel("p-lp-parked", kcard("In Parked", rows + note, sub="everything waiting on a person, in one list"))


def viewer_card():
    cues = ", ".join(CUES[b["cue"]] for b in ASKS)
    items = (f'<ul class="c2-list"><li>{ic("parked")}<span><b>{len(ASKS)} questions</b> wait on an operator: {cues}.</span></li>'
             f'<li>{ic("clock")}<span>Updated {UPDATED}.</span></li>'
             f'<li>{ic("eye")}<span>Its page holds the resident&#39;s own words, so operators read it. You see its state, its time and its questions&#39; fixed words.</span></li></ul>')
    qs = '<div class="lp-qs">' + "".join(question(b, None, operator=False) for b in ASKS) + "</div>"
    body = f'<p class="lp-sum">{toneline(PAGE["tone"], TONE_GLYPH[PAGE["tone"]], "Its page asks for a look.")}</p>' + items + qs
    return panel("p-lp-viewer", kcard("Its page", body, sub=f"as a viewer sees it, updated {UPDATED}", end=f'<span class="badge tone-ok">{ic("done")}Live</span>'))


def states_page():
    inner = (f'<div class="stack">{states_card()}</div><div class="cols"><div class="stack">{answered_card()}{parked_card()}</div>'
             f'<div class="stack">{viewer_card()}</div></div>')
    return shell("Fleet", inner, "A resident’s page, in each state", sub="What its page card says when the page is live, missing, refused, stale or stopped, and where its questions go.", back="Residents")


# ======================================================================== OverviewResidents
def overview_page():
    """Overview's Residents card as the console draws it, in its states: an operator's, triage first since it waits on
    a person, then labeler's crash loop; a viewer's, each state's sentence in place of the page's words; and Valkey not
    answering."""
    asks = len(ASKS)
    op = residents_card([rchip("triage", "running", TRIAGE_PAGE_LINE, asks), rchip("labeler", "crash-loop", CRASH_LINE)])
    viewer = residents_card([rchip("triage", "running", TRIAGE_LINE, asks), rchip("labeler", "crash-loop", CRASH_LINE)], id_="p-ov-residents-viewer")
    unknown = residents_card([rchip("labeler", "unknown", UNKNOWN_LINE), rchip("triage", "unknown", UNKNOWN_LINE)], id_="p-ov-residents-unknown", notes=[UNKNOWN_NOTE])
    cap = lambda t: f'<p class="card__sub">{t}</p>'
    inner = (f'<div class="stack">{cap("As an operator sees it: triage waits on a person, so it comes first, with its page&#39;s summary line; labeler, in a crash loop, comes next.")}{op}'
             f'{cap("As a viewer sees it: each state&#39;s sentence and the question count, never the page&#39;s words.")}{viewer}'
             f'{cap("When Valkey does not answer: each chip it could not read is Not known, said once under them.")}{unknown}</div>')
    return shell("Overview", inner, "Overview", sub="Residents, under the four numbers: one chip per resident, waiting on a person first.", parked=1 + asks)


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
  <li>{ic('folder')}<span><b>One JSON file,</b> version 1, at most 64 KiB and 8 KiB more per question: <span class="code">updatedAt</span>, <span class="code">tone</span>, a <span class="code">summary</span> of up to 200 characters, up to 20 blocks, and up to 50 questions beside them.</span></li>
  <li>{ic('layers')}<span><b>Five block types:</b> numbers (up to 6), a table (6 columns, 50 rows), a list, text, and a question.</span></li>
  <li>{ic('parked')}<span><b>A question</b> uses the skills’ question words (key, cue, options), plus a third option, <span class="code">choice</span>, with 2 to 4 named choices. Up to 50 open; long words are cut, with a link to read them whole.</span></li>
  <li>{ic('chain')}<span><b>A cell</b> is text, a number, an item (<span class="code">github:acme/api#140</span>), a run id, a time, or a status with a tone.</span></li>
</ul><p class="lp-foot">{ic('info', 'ic ic--sm')}<span>The example every card here draws: <span class="code">design/examples/resident-page.triage.json</span>.</span></p>""", id_="p-fl-file")
    inner = f'<div class="cols"><div class="stack">{flow}</div><div class="stack">{same}{fmt}</div></div>'
    return shell("Fleet", inner, "How a resident’s page fits", sub="From the file the resident writes to the answer it reads, through the parts pi-dispatch already has.", back="Residents")


# ======================================================================== styles
# The residents cards' own rules, as the console serves them (`admin/src/console/residents-css.mjs`, which pastes them):
# the parts both pages draw, then the tab's, then a resident's page's.
SHARED_CSS = """
.lp-strip { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; padding: 12px 16px; border-radius: var(--radius-lg); background: var(--surface); font-size: 13.5px; line-height: 20px; color: var(--ink-muted); }
.lp-strip > span { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap; }
.lp-strip b { color: var(--ink); font-weight: 650; }
.lp-strip .lp-strip__att { color: var(--attention-ink); }
.lp-line { display: inline-flex; align-items: flex-start; gap: 8px; min-width: 0; font-size: 14px; line-height: 20px; color: var(--ink); }
.lp-line > span { min-width: 0; overflow-wrap: anywhere; }
.lp-line .ic { flex: none; margin-top: 2px; color: var(--ink-muted); }
.lp-line.tone-attention .ic { color: var(--attention-ink); }
.lp-line.tone-ok .ic { color: var(--ok-ink); }
.lp-line.tone-failed .ic { color: var(--failed-ink); }
.lp-line.tone-refused .ic { color: var(--refused-ink); }
.lp-line.tone-running .ic { color: var(--running-ink); }
.lp-fold { padding: 10px 0; border-top: 1px solid var(--line); }
.lp-fold:first-child { border-top: 0; padding-top: 0; }
.lp-fold summary { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; cursor: pointer; font-size: 13px; color: var(--ink-muted); }
.lp-fold summary b { color: var(--ink); }
.lp-fold__b { margin-top: var(--space-3); min-width: 0; }
.lp-fold--card { border: 0; padding: 0; }
.rs-st td:first-child { white-space: nowrap; }
.stack > [data-panel] { min-width: 0; }
"""
TAB_CSS = SHARED_CSS + """
.rs-needs { display: grid; gap: 8px; }
.rs-need { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border-radius: var(--radius-md); background: var(--attention-tint); }
.rs-need p { font-size: 14px; line-height: 20px; color: var(--ink); }
.rs-need .tile { background: var(--surface); }
.rs-need--q { background: var(--parked-tint); }
.rs-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
.rs-grid + .rc-pair, .rc-pair + .rc-pair, .rc-pair + .rs-grid { margin-top: var(--space-5); }
.rs-card { display: grid; align-content: start; gap: 10px; min-width: 0; }
.rs-head { display: flex; align-items: center; gap: 10px; }
.rs-head h2 { font-size: 16px; font-weight: 700; min-width: 0; overflow-wrap: anywhere; }
.rs-head .badge { margin-left: auto; }
.rs-purpose { font-size: 16px; line-height: 23px; font-weight: 650; color: var(--ink); }
.rc-page { padding: 8px 10px; border-radius: var(--radius-md); background: var(--surface-2); }
.rc-page .lp-line { font-size: 13px; }
.rc-say .lp-line { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rs-act { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.rc-pair { display: grid; gap: var(--space-3); }
.rc-pair__h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 14px; font-weight: 500; }
.rc-pair__h > span { font-size: 12px; color: var(--ink-muted); }
.rc-pair__g { display: grid; grid-template-columns: minmax(0, 1fr) 28px minmax(0, 1fr); gap: var(--space-3); align-items: start; }
.rc-arrow { display: grid; place-items: center; height: 100%; color: var(--ink-muted); }
@media (max-width: 1100px) { .rs-grid { grid-template-columns: minmax(0, 1fr); } .rc-pair__g { grid-template-columns: minmax(0, 1fr); } .rc-arrow { transform: rotate(90deg); height: 20px; } }
@media (max-width: 760px) {
  .rs-need { grid-template-columns: auto minmax(0, 1fr); }
  .rs-need > .btn, .rs-need > form { grid-column: 2; justify-self: start; }
  .rs-st td.act { grid-column: 1 / -1; text-align: left; }
}
"""
PAGE_CSS = SHARED_CSS + """
.titlebar__end { display: flex; align-items: center; gap: 10px; }
.lp-strip .lp-strip__say { flex-basis: 100%; }
.c2-list + .lp-qs { margin-top: var(--space-4); }
.lp-q .qform__act { display: flex; flex-wrap: wrap; gap: 8px; }
.lp-sum { margin-bottom: var(--space-4); padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); }
.lp-sum .lp-line { font-weight: 600; }
.lp-note { margin-bottom: var(--space-4); }
.lp-nums { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin-bottom: var(--space-4); }
.lp-n { display: grid; gap: 2px; padding: 10px 12px; border-radius: var(--radius-md); border: 1px solid var(--line); min-width: 0; }
.lp-n b { font-size: 24px; line-height: 28px; font-weight: 750; font-variant-numeric: tabular-nums; }
.lp-n span { font-size: 12px; line-height: 16px; color: var(--ink-muted); overflow-wrap: anywhere; }
.lp-n.tone-attention { background: var(--attention-tint); border-color: transparent; }
.lp-n.tone-failed { background: var(--failed-tint); border-color: transparent; }
.lp-n.tone-ok { background: var(--ok-tint); border-color: transparent; }
.lp-h { margin: var(--space-4) 0 var(--space-2); font-size: 13px; font-weight: 700; color: var(--ink); overflow-wrap: anywhere; }
.lp-h .code, .lp-text .code { white-space: normal; overflow-wrap: anywhere; }
.lp-count { display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-left: 4px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 12px; }
.lp-qs { display: grid; gap: 8px; margin-bottom: var(--space-4); }
.lp-qs .lp-h { margin-top: 0; margin-bottom: 0; }
.lp-q { display: grid; gap: 8px; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 3px 0 0 var(--parked); background: var(--surface-2); min-width: 0; }
.lp-q--done { box-shadow: inset 3px 0 0 var(--ok); }
.lp-q__h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-size: 12.5px; color: var(--ink-muted); }
.lp-q__t { font-size: 14px; line-height: 21px; color: var(--ink); overflow-wrap: anywhere; }
.lp-q__s { font-size: 13px; line-height: 19px; color: var(--ink-muted); overflow-wrap: anywhere; }
.lp-q__s b { color: var(--ink); }
.lp-num { font-variant-numeric: tabular-nums; }
.lp-st { display: inline-flex; align-items: center; gap: 6px; }
.lp-st .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ink-faint); flex: none; }
.lp-st.tone-ok .dot { background: var(--ok); }
.lp-st.tone-attention .dot { background: var(--attention); }
.lp-st.tone-failed .dot { background: var(--failed); }
.lp-more { margin-top: var(--space-3); }
.lp-more summary { cursor: pointer; font-size: 13px; color: var(--ink-muted); overflow-wrap: anywhere; }
.lp-list { margin: var(--space-2) 0 0 18px; display: grid; gap: 4px; font-size: 13px; line-height: 19px; list-style: disc; overflow-wrap: anywhere; }
.lp-text { margin-top: var(--space-3); font-size: 14px; line-height: 21px; color: var(--ink); overflow-wrap: anywhere; }
.lp-foot { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-4); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.lp-foot .ic { flex: none; margin-top: 2px; }
.lp-foot > span { min-width: 0; overflow-wrap: anywhere; }
.ld-list { display: grid; gap: 12px; }
.ld-row { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 2px 14px; align-items: baseline; font-size: 14px; line-height: 20px; }
.ld-k { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; color: var(--ink-muted); }
.ld-v { min-width: 0; overflow-wrap: anywhere; }
.ld-v small { display: block; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.ld-v .code { white-space: normal; overflow-wrap: anywhere; font-size: 12.5px; }
.lp-models { display: grid; gap: 2px; }
.lp-models small { display: inline; color: var(--ink-muted); font-size: 12px; }
.lp-models .lp-tag { font-size: 11px; font-weight: 700; }
.lp-pool summary { cursor: pointer; }
.lp-pool .lp-models { margin-top: 4px; }
.lp-egress { display: grid; gap: 6px; margin-top: 6px; }
.rs-v { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; min-width: 0; }
.rs-v small { flex-basis: 100%; font-size: 12px; color: var(--ink-muted); }
.c2-list { display: grid; gap: 8px; }
.c2-list > li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.c2-list > li > .ic { margin-top: 1px; }
.c2-list b { color: var(--ink); font-weight: 650; }
.rd-why { display: block; font-size: 13px; line-height: 18px; color: var(--ink); max-width: 260px; }
.rd-code { display: block; margin-top: 2px; font-size: 11.5px; color: var(--ink-muted); }
.rd-how { display: block; font-size: 12px; line-height: 17px; color: var(--ink-muted); }
.rd-foot { display: flex; gap: 8px; align-items: flex-start; padding: var(--space-3) var(--space-5) var(--space-4); border-top: 1px solid var(--line); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.rd-foot .ic { flex: none; margin-top: 2px; }
.rd-fields { font-family: var(--font-mono); font-size: 12px; color: var(--ink-muted); }
.tbl td > time { white-space: nowrap; }
pre.rd-entry { display: block; margin: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12px; line-height: 18px; white-space: pre; overflow-x: auto; max-width: 100%; }
.rd-entry-n { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-3); font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rd-entry-n .ic { flex: none; margin-top: 2px; color: var(--ink); }
.rd-entry-n b { color: var(--ink); }
.rd-act { display: inline-flex; align-items: center; gap: 6px; font-weight: 650; color: var(--ink); }
@media (max-width: 760px) {
  .titlebar__end { flex-wrap: wrap; }
  .lp-nums { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ld-row { grid-template-columns: minmax(0, 1fr); }
  .rd-why { max-width: none; }
  .rd-foot { padding: var(--space-3) var(--space-4) var(--space-4); }
  .tbl.tbl--stack td > time { white-space: normal; }
}
"""
# The proposed card's stylesheet (#1161's), kept as it was: ResidentPageFlow draws with it.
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


FMT = """
**The file, version 1** (`page.json`, at most 64 KiB, and 8 KiB more for each question it asks):

| Field | What it holds |
|---|---|
| `version` | 1 |
| `updatedAt` | when the resident wrote it, UTC |
| `tone` | `ok`, `attention`, `failed` or `idle`: the page's own state, drawn as a glyph and a colour |
| `summary` | one line, up to 200 characters |
| `blocks` | up to 20, and up to 50 questions beside them, drawn in this order: numbers, then questions, then the rest as written |

| Block | What it holds |
|---|---|
| `numbers` | up to 6 items: a `label` (40 characters), an integer `value`, an optional `tone` |
| `table` | a `title`, up to 6 `columns` and 50 `rows`; a cell is text, an integer, `{"item": "github:owner/repo#n"}`, `{"job": "gh-03a9"}`, `{"time": "…Z"}` or `{"status": tone, "text": …}` |
| `list` | a `title` and up to 20 items, folded |
| `text` | up to 2,000 characters |
| `question` | `key`, `cue` and `options` as a skill's question uses them, the `question` (4,000 characters), an optional `item`; with `options: "choice"`, 2 to 4 `choices` of a `key` and a `label`. Up to 50 open; past a page's share its words are cut, with a link to read them whole |

An item links only when its repository is in the resident's `reads`, and a run id only when the run exists. Anything else in the file refuses the whole page with its reason (`page-too-big`, `page-invalid`, `page-question-unsupported` where its entry asks no questions, `page-questions-too-many`), and the last good page stays shown beside it.
"""

WHY = """**Why it works this way.**
- **Each fact once (#1167).** A problem is said in Needs a look and only there, so a spent hold is said once on the tab and once on a resident's page, not six times; a card says what the resident does now, and the rest is folded.
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts and settles when it ends: with a verified exit line at what its calls cost, without one at its reservation.
- **Resume needs Confirm; Pause does not.** Resume clears only the stored pause its preview showed and admits the resident from its entry as the triggers file reads now; Pause spends nothing, so an agent may make it alone (`dispatch_resident_pause`).
- **The entry is read-only here.** Only a person widens a resident, by editing the triggers file; no console form, tool or worker path writes the block."""

TAB = """
**How a person uses it.**
- **The tabs.** Automation's: All, Triggers, Watch, Dispatchers, Residents and Starters. Residents is current, and Automation is the lit section (#1257 moved Residents here from Fleet).
- **One summary line** in place of four number cards: how many residents and on which hosts, how many run, today's money settled against the day holds, and what residents reserve from mini2's budget (triage's 1 GiB and 0.5 cores: labeler, stopped in a crash loop, reserves nothing).
- **Needs a look** is the one place a problem is said: crash loops first, then refusals, exits 2, egress lost or unconfirmed, shared worker names, questions and holds spent, each with its sentence, its closed reason and its one action. Here labeler stopped in a crash loop and offers *Resume*; triage asks 2 questions on its page; triage spent its $4.00 day hold, with *Open*.
- **The pair.** The two residents of one exchange are drawn side by side with an arrow: *triage and labeler share one exchange*. A resident with no partner has a card of its own.
- **Each card:** its name, its state as a glyph and a word, its purpose, its living page's summary line with its tone where it keeps one (#1164), or one sentence of its state (labeler: *Stopped at 15:21 UTC after 6 failures in 10 minutes. Resume starts it from its entry.*; a refusal names what to fix), *Open*, and *Pause* or, over a stored pause, *Resume*.
- **Resume opens under the cards.** Needs a look and the cards are one stack the preview opens after, so labeler's preview never opens between Needs a look and its card. It names the stored pause and who stored it, admits labeler from its entry as the triggers file reads now, says it gets its forge token again and calls no model, and clears only that pause.
- **Every state** is folded at the bottom: each closed state, what it means, and its one action. A name no worker has written yet is *Not started yet*; a row Valkey did not answer is *Not known*, said once above the cards.
"""

TAB_PROVIDES = """**The server provides.**
- Per resident, from the worker's own reader (`readResidents`, `@edgehero/pi-dispatch/resident-view`): its status, its pause row, its lease holder, its newest segments, for a model side today's spend with the day's spent mark, and for an entry with `pages` its living page's head (`resident:page:<name>`: tone, summary, times and counts).
- From its entry in the triggers file: purpose, host and venue, project, size, models, keys by name, forge profile, exchange partner, heartbeat and restart window.
- Per host: what its worker says its residents reserve (the registry row's `residentMemMiB`, `residentCpuCenti` and `residentCount`).
- The parked questions, for how many each resident asks."""

README = {
"ResidentsScreen": f"""
Residents, a tab of Automation since #1257 (`/fleet/residents` until #1259 moves it). A resident is a long-running service an operator reviewed: their own code in one container, which its worker starts, bounds, meters, renews credentials for, stops and shows, outside the job slots. The page says what is there in one line, then what needs a look, then each resident as one supervised thing.

**Built (#1136; calmer since #1167).** The console draws it from the snapshot's `residents` (`INT-CONSOLE-STATE-API`, "Residents and the lifecycle feed"): the names of the triggers file's `residents` block, each joined with what its worker last said in Valkey.
{TAB}
**Panels.** `p-rs-tabs`, `p-rs-summary`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

{TAB_PROVIDES}

**Who sees what.** A viewer sees states, hosts, the summary line and the living page's tone, without a purpose, key or profile names, reason codes, the page's own words, *Pause* or *Resume* (ResidentsViewer). An agent reads the same rows as ids, times, counts and closed words. Residents are written by hand in the triggers file; no page writes them.

{WHY}

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`: triage (model side: drex max for decisions and gpt-5, a $4.00 day hold spent at 14:52 UTC, running, its living page from `design/examples/resident-page.triage.json`) and labeler (writer: the profile acme-labeler-app on github.com, stopped in a crash loop at 15:21 UTC), both on mini2, venue local, project api, with one exchange between them. The entry digest and the preview's times are sample.
""",
"ResidentsCompact": f"""
The Residents tab, calmer (#1167): one summary line, each fact said once, and the two residents of one exchange drawn as a pair. Drawn as the console renders it, ResidentsScreen's page.

**What changed.**
- **One summary line** in place of four number cards for two residents.
- **Needs a look** says each problem once; the card's hold chip, spend bar and keys note, which said triage's spent hold again, are gone.
- **The pair** is drawn as one, with an arrow.
- **Each card** says what the resident does now: its page's summary line, or one sentence of its state.
- **Resume** opens under the cards, never between Needs a look and the card it resumes.
- **Every state** is folded.

**Panels.** `p-rs-tabs`, `p-rs-summary`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.** What ResidentsScreen reads: each resident's living page head (its summary line, tone and counts) among it.

**Who sees what.** As ResidentsScreen; a viewer's card shows the page's tone and time, not its words.

**Fixture note.** triage and labeler are the fixture, as on ResidentsScreen. Sample: triage's page line.
""",
"ResidentsViewer": f"""
Residents as a viewer sees them: what runs, where, and what needs a look. Nothing on it acts.

**Built (#1136; calmer since #1167).** The viewer's version of ResidentsScreen, the same route.

**How a person uses it.**
- **One line under the tabs** says what is the operator's.
- **The summary line**, **Needs a look**, **the pair** and **Every state**, read as on the operator's page, with *Open* where an operator has *Pause* or *Resume*.
- **triage's card** says its page's tone and time, never its words.

**Panels.** `p-rs-tabs`, `p-rs-viewer`, `p-rs-summary`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.** The same rows as the operator's page (`residentsForRole`), without a purpose, credential names, folders, egress hosts, the entry, the reason codes behind a state or a segment's end, or the words its living page holds.

**Who sees what.** Left out for a viewer:
- *Pause* and *Resume*: each needing a look has *Open* instead;
- each card's purpose, the operator's own words (#1176), as on Overview's chip and under a resident page's title;
- the closed reason beside a need, and what to fix of a refusal;
- a living page's summary line and every word it holds.

{WHY}

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
""",
"ResidentsPhone": f"""
Residents on a phone: the same page as ResidentsScreen at 390 px. The question on a phone is "is each one running, and has anything stopped or spent its hold", so the summary line and what needs a look come first.

**Built (#1136; calmer since #1167).** The phone width of ResidentsScreen, the same route.

**How a person uses it.**
- **The tabs**, then **the summary line**, its items wrapping.
- **Needs a look**, each row's action under its sentence; the Resume preview opens under the cards, as on desktop.
- **The pair** in one column, the arrow turned down: state, purpose, its page's line or its state's sentence, *Open* and *Pause* or *Resume*.
- **Every state**, folded, a stacked table when opened.
- Nothing scrolls the page sideways: a long name or sentence wraps.

**Panels.** `p-rs-tabs`, `p-rs-summary`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**Who sees what.** A viewer gets the same page without *Pause*, *Resume*, a purpose, credential names, reason codes and the page's words, as on ResidentsViewer.

{WHY}

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
""",
"ResidentPage": f"""
A resident's page (`/fleet/resident?name=`) with its **living page** first: what the resident is doing, in its own blocks, with the questions it asks you; how it runs is one line, what it gets one line per kind, and the rest is folded.

**Built (#1167, with #1162, #1164 and #1166).** Drawn as the console renders it, from the snapshot's resident row, its living page read from Valkey with its questions' records, its pages from the host that keeps them, and on its own host its feed copy and audit file.

**How a person uses it.**
- **One status line** under the title (`p-lp-status`): its segment, its beat, its restarts and today's money, a spent hold said here once; where its state holds it, one sentence more (a crash loop's *Stopped at ... after 6 failures in 10 minutes. Resume starts it from its entry.*, a refusal with what to fix, a pause, a lease held elsewhere).
- **Its page** (`p-lp-page`), drawn from the file the resident writes, its state said whenever it is not live:
  - its summary line, with its tone;
  - its numbers;
  - **Waiting on you:** each question with the cue's fixed words, what it is about, and one form per answer; once answered, who answered what and when, and whether it is in the resident's /inbox or waits for it;
  - its tables, its lists folded and its text, in its own order; an item linked only for a repository its entry reads, a run only where it exists.
- **What it gets** (`p-lp-gets`), one line per kind as a run's Loaded card: its image and where it runs (with its lease, and who holds it where that is elsewhere), its models with each one's input rate and its keys by name (more than two models folded, as *5 decision models and 1 chat model on openrouter*), what it reaches (with a grant found not holding or a proxy no check could read), what it reads, its exchange, its pages.
- **Segments** (`p-lp-segments`): started, lasted, why it ended, settled. How a segment settles is said once, under the table.
- **Pages** (`p-lp-pages`, #1162): the files it keeps in `/pages`, each with its time and size, opened inside the console (ArtifactPage, #1192): an HTML page in a sealed frame, drawn as a page where the console's host sets `PI_ARTIFACTS_RENDER_HTML=1` and its own scripts running only with `PI_ARTIFACTS_SCRIPTS=1` too, as text otherwise; *None kept* where its host keeps no file.
- **More** (`p-lp-more`): the lifecycle feed, its entry and its audit, folded.

**Panels.** `p-rd-tabs`, `p-lp-status`, `p-lp-page`, `p-lp-segments`, `p-lp-gets`, `p-lp-pages`, `p-lp-more`.

**The server provides.**
- **From before:** everything ResidentDetail drew.
- **New:** `resident:page:<name>` read whole (the page judged again by this release), its questions' records by the page's keys, the entry's `pages` and `reads`, each listed model's input rate from pi's pinned catalog, and its pages' manifest from the host that keeps them.

**Who sees what.** Operators read the page's words, answer, and see who answered what and when. A viewer sees its state, its time and its questions' fixed words (ResidentPageStates). An agent's page reads its counts and times.

**Why it works this way.**
- **Its work first.** A person opens a resident to see what it did and what it needs; how it runs is a line and a fold.
- **Each fact once.** The spent hold is said once on the page, in its status line.
- **Fixed blocks, not HTML.** The resident reads issues, so its words can carry anyone's text. The console draws them with its own components, escaped, under its own CSP.
- **Questions are the skills' questions.** Same words, same Parked list, same person-only answer.

{FMT}
**Fixture note.** triage, its host, entry, segments, feed and audit are the fixture, as on ResidentDetail. Its page is `design/examples/resident-page.triage.json`, sample; its two pages' names and sizes are sample.
""",
"ResidentDetail": f"""
One resident in full (`/fleet/resident?name=`), here triage: ResidentPage's page with its folds open, so its feed, its entry and its audit show.

**Built (#1136; calmer since #1167).** The console draws it from the snapshot's resident row and, on the resident's own host, its feed copy and audit file (`DES-RESIDENT-SUPERVISOR`, `INT-RESIDENT-RUNTIME-CONTRACT`, `INT-JOB-LIFECYCLE-FEED`). A name the triggers file does not hold is a 404.

**How a person uses it.**
- **The title bar** gives its name, its purpose in one sentence, a way back to Residents, its state, and its actions: *Pause*, or *Resume* over a stored pause, and *Restart* while its worker runs it (#1191), which stops it and starts it again at once from its entry as the triggers file reads now, with a Confirm, counting no restart toward a crash loop.
- **The tabs.** Automation's, none current: this is one resident's page under them.
- **The status line, Its page, What it gets, Segments and Pages**, as on ResidentPage.
- **More**, opened here:
  - **Lifecycle feed.** The lines its copy holds, newest first: time, event, job and fields, ids and closed codes only, mounted read-only at /feed; each host keeps its own feed.
  - **Its entry.** The entry from the triggers file as text, two spaces deep, each secret reference replaced by a marker, with no edit control.
  - **Audit.** Starts, stops, pauses and the rest from the host's resident audit file, newest first. A pause or resume made in the console is in the console's audit log, not here.

**Panels.** `p-rd-tabs`, `p-lp-status`, `p-lp-page`, `p-lp-segments`, `p-lp-gets`, `p-lp-pages`, `p-lp-more`.

**The server provides.** As ResidentPage. **Across hosts:** a console on another host reads neither file: the folds name the host that holds them, with a link; the segments and the living page come from Valkey, so they show anywhere.

**Who sees what.** Operators only for the purpose under the title (#1176), the image, command, keys and forge profile by name, the egress hosts, what it reads, the entry, why each segment ended, the audit and the page's words; a viewer's version keeps the status line, the state word, the segments without why each ended, the feed copy, the models with their rates, the lease and its pages.

{WHY}

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`. The feed lines draw the fixture's runs gh-03a9 and gh-444c on mini2; their start times, the segment times and amounts, the lease generations, the audit rows and the entry's references are sample. The folds are drawn as a console on mini2 shows them.
""",
"ResidentPageStates": """
What a resident's page card says in each state, what an answer looks like, where its questions go, and what a viewer sees.

**Built (#1167, with #1164 and #1166).** Drawn as the console renders the page card (`p-lp-page`) in each state.

**How a person uses it.**
- **Its page, in each state** (`p-lp-states`): live, not switched on, none yet, refused (with the reason and the last good page), stale, stopped (an answer waits for it and is in its /inbox when it starts), not known. Never blank.
- **After an answer** (`p-lp-answered`): each question says who answered what and when, and whether the answer is in the resident's /inbox or waits for it: until its worker's next tick while it runs, until it starts while it is stopped; the file the worker wrote into `/inbox` has the shape a steer message has (`INT-STEER-INBOX-CONTRACT`). It closes when the resident drops the question from its page.
- **In Parked** (`p-lp-parked`): a resident's questions list with the runs' questions, with the same answer.
- **As a viewer sees it** (`p-lp-viewer`): the page's tone, its time and its questions' fixed words; no words the resident wrote.

**Panels.** `p-lp-states`, `p-lp-answered`, `p-lp-parked`, `p-lp-viewer`.

**The server provides.** As ResidentPage: the page in Valkey with its read time and, for a refused page, the reason and the last good copy; the question records with who answered.

**Who sees what.** Operators answer and read who answered; viewers see fixed words; agents ids and counts.

**Why it works this way.**
- **Never blank, never half.** A refused or unread page says why, beside what was last good.
- **A stopped resident can still be asked.** Its answers wait for it, so a person need not wait for a restart.

**Fixture note.** triage and labeler and their times are the fixture. Sample: the refused size's time, the stale time, the answers and the inbox file's id.
""",
"OverviewResidents": """
Overview's **Residents** card (`/`, under the four numbers): one chip per resident, so a person sees every resident at a glance and opens one in a tap.

**Built (#1168).** Drawn as the console renders it (`overviewResidents`), from the snapshot's residents with their living pages' heads and the parked questions, and live as Overview's other cards are.

**How a person uses it.**
- **One chip per resident**, a link to its page: a state dot and its state's word, its name, how many questions it asks where it waits on a person, one line, and its host. The line is its living page's summary for an operator where the Residents tab's card shows that alone, else its state's sentence, in the tab card's words.
- **Order:** waiting on a person first, then problems in the order Needs you lists them (a crash loop, a refusal, an exit 2, egress lost or unconfirmed, a shared worker name), then the rest by name. At most 6 chips, then *+N in Residents*.
- **Not drawn** when the triggers file declares no resident. Where Valkey does not answer, each chip it could not read is *Not known*, said once under them (`p-ov-residents-unknown`).
- **Needs you** counts a resident's questions with the runs' questions, each a row with *Answer*, and each of its problems as one to fix.
- **On a phone,** one chip per row.

**Panels.** `p-ov-residents`, `p-ov-residents-viewer`, `p-ov-residents-unknown`.

**The server provides.** What the Residents tab reads: each resident's state, host and segment, its living page's head (its summary line and tone), and its open questions, counted from the parked rows.

**Who sees what.** An operator reads each page's summary line. A viewer's chip (`p-ov-residents-viewer`) shows the state, its sentence and the question count, never the page's words or the purpose. An agent reads the same as ids, counts and closed words.

**Why it works this way.**
- **Residents run all day,** so Overview shows them all day, not only when one breaks.
- **One tap** from Overview to the resident's page.
- **Who waits on a person comes first,** since a question is the one thing only a person moves on.

**Fixture note.** triage and labeler are the fixture: triage runs and asks the two questions of its living page (`design/examples/resident-page.triage.json`), and labeler is stopped in a crash loop. Sample: the Not known state.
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
    tab, page = TAB_CSS, PAGE_CSS
    write("ResidentsScreen", card_marker("Fleet", 1500, 1440, "Residents, a tab of Automation: one summary line, what needs a look, the exchange pair drawn as a pair with each card's page line or state, a Resume preview under the cards, every state folded"),
          "Residents", tab_page(), tab)
    write("ResidentsCompact", card_marker("Fleet", 1500, 1440, "The Residents tab, calmer: one summary line, each fact once, the exchange pair drawn as a pair"),
          "Residents, calmer", tab_page(), tab)
    write("ResidentsViewer", card_marker("Fleet", 1300, 1440, "Residents as a viewer sees them: states, the summary line, what needs a look and each page's tone; no key or profile names, reasons, page words, Pause or Resume"),
          "Residents, as a viewer", tab_page(operator=False), tab)
    write("ResidentsPhone", card_marker("Phone", 2600, 390, "Residents on a phone: the same panels in one column, the pair stacked, and the page never scrolls sideways"),
          "Residents on a phone", tab_page(), tab)
    write("ResidentPage", card_marker("Fleet", 2400, 1440, "A resident’s page with its living page first: its status line, its summary, numbers, questions and latest work, then one line per kind, its pages and the rest folded"),
          "triage, its page", resident_page(), page)
    write("ResidentDetail", card_marker("Fleet", 3200, 1440, "One resident in full: its status line, its living page, what it gets, its segments and pages, and More opened: its feed, its entry and its audit"),
          "triage", resident_page(opened=True), page)
    write("ResidentPageStates", card_marker("Fleet", 1500, 1440, "The living page in each state, after an answer, in Parked and as a viewer sees it"),
          "A resident’s page, in each state", states_page(), page)
    write("OverviewResidents", card_marker("Screens", 900, 1440, "Overview’s Residents card: one chip per resident, waiting on a person first, as an operator and a viewer see it"),
          "Overview, residents", overview_page(), OVERVIEW_RESIDENTS_CSS)
    write("ResidentPageFlow", card_marker("Fleet", 1300, 1440, "How a resident’s living page fits: from the file it writes to the answer it reads"),
          "How a resident’s page fits", flow_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("residents cards written")
