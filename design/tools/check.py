"""Check every card the way the Design System frame shows it, in both themes, at the card's width and at 390 px.

A card fails on: an inline style= attribute, a <script>, a web font, an @import, a <link> or a url() that leaves the
page (the console's CSP allows none of them); a page wider than the card at its own width, or wider than 390 px on a
phone; a console error; or a marker height more than 60 px off the measured page. Prints one line per card and exits
1 if any card fails. build.py runs it after every build.

A page drawn calm (#1675: [data-calm], the part of a card that is the page itself) also fails past its bounds: at most 7
panels and 330 words, and no longer than 2,000 px at 1440 (two screens of 900 and a bit) or 2,900 px on a phone (three and a bit). Home had 12 panels and
1,650 words over five screens. Three panels and 105 words were too clean for the owner, six were right but for the pinned
pages (27 Dec). The fullest calm page has 7 panels and about 205 words, so 220 left room for real names and no more. The same
evening he found that much could not be reached: 33 functions hid behind a button More. They came back as a list in sight, of up to 9
lines, and 260 words and the extra height are what that list took. On 27 Dec he missed what happened to a goal and when, and the models of an automation on its
own page: 330 is what those take on the fullest page (325). And he said that text does not matter where something needs his full attention, so a
request in full ([data-full]) counts for neither words nor height. A page of setting up, and Add a machine, ask one thing ([data-one], #1762): one
panel and 80 words, since the fullest of them takes 69.

Last, reach.py asks whether every function of a page that is replaced has a way on the new one, and features.py whether what was
built in the two weeks to 28 Dec is still in sight or one press away. routes.py walks the things a person does, step by step.

A step of a To do says where it is done and holds its command or its page (#1743). Right under its last step stands the button that ends it (#1872).
What opens from a line has room: a choice is at least 260 px wide, on a phone too (#1875).

A part of a calm page, and a part with a headline that takes its place in another state, has at most 25 words in sentences (#1792). A page
could stay under its 330 words with 60 of them in one paragraph, and the states of a page were not measured at all: the middle one of 344 parts
on the pages had no sentence, and that of 779 other parts had 30 words. 25 is one sentence of the longest kind, or two short ones; the fullest part on a
page that a person called right has 25 (27 to 29 Dec)."""
import html, re, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from shoot import harness
from paths import COMPONENTS
import reach
import features
import routes
from playwright.sync_api import sync_playwright

CALM = {"words": 330, "panels": 7, "wide": 2000, "phone": 2900}
ONE = {"words": 80, "panels": 1}
CALM_JS = """(() => { const c = document.querySelector("[data-calm]"); if (!c) return null;
  const n = (e) => e.innerText.trim().split(/\\s+/).filter(Boolean).length, asks = [...c.querySelectorAll("[data-ask]")].reduce((a, e) => a + n(e), 0);
  return [c.querySelector("[data-one]") ? 1 : 0, n(c) - asks, c.querySelectorAll("[data-panel]").length, Math.round(c.getBoundingClientRect().bottom - [...c.querySelectorAll("[data-full]")].reduce((a, e) => a + e.getBoundingClientRect().height, 0))]; })()"""

# A request in full keeps the rules of every request (#1675, the owner on 28 Dec): its mark, its project or its machine, the title of the one record, and
# on a To do nothing is picked at first. A title that is left out stands in the h1, on the task itself.
ASK_JS = """() => [...document.querySelectorAll('[data-calm] .rq, .offpage .rq')].map((r) => { const h = r.querySelector('.rq-h'), q = r.querySelector('.rq-q'); return {
  mark: !!h.querySelector('.mk'), todo: !!h.querySelector('.mk--todo') || !!r.querySelector('.rq-2 .btn[disabled]'), project: !!h.querySelector('.wf-ptag, .rq-at'), title: (q || document.querySelector('h1')).innerText.trim(), picked: !!r.querySelector('.op--on') }; })"""


# A step of a To do (#1743, the owner on 29 Dec: it names a file, and that is hard to find): it says where, and it holds the thing itself. That is a command
# with Copy, a button that opens the page, or work by hand. Its one line never sends a person to a file or to the issue.
STEP_JS = """() => [...document.querySelectorAll('.do-s')].map((s) => ({ what: s.querySelector('.do-t b').innerText.trim(), where: !!s.querySelector('.do-w')?.innerText.trim(),
  has: !!s.querySelector('.do-c .btn, .do-m .btn, .tk__acts .btn') || s.matches('.do-s--hand, .do-s--done') || /^Show the command/.test(s.querySelector('.cl-more')?.innerText || ''), }))
  .concat([...document.querySelectorAll('[data-calm] .rq .mk--todo, .offpage .rq .mk--todo')].filter((m) => m.closest('.rq-h') && !m.closest('.rq').querySelector('.do')).map(() => ({ what: 'a To do without steps', where: true, has: false })))"""
# Where a To do ends (#1872, the owner on 1 Jan: he did it, and then did not send it): each To do in full has its button right under its steps, and a To do
# with one step has no box to tick beside it.
END_JS = """() => [...document.querySelectorAll('.rq--do')].map((r) => { const s = r.querySelectorAll('.do-s'), e = r.querySelector('.do')?.parentElement.querySelector('.do ~ .do-e .btn'); return { mail: !!r.querySelector('.do-m'),
  what: (r.querySelector('.rq-q') || document.querySelector('h1')).innerText.trim(), end: e ? e.innerText.trim() : '', one: s.length === 1 && !!s[0].querySelector('input[type=checkbox]') }; })"""
# What opens from a line has room (#1875, the owner on 1 Jan, of a menu of 114 px in the column of its button): the choices a page offers, and a menu that is open.
ROOM = 260
ROOM_JS = """() => [...document.querySelectorAll('.ops, details[open] > .wnet-menu')].filter((e) => e.getClientRects().length).map((e) => ({ id: e.closest('[id]')?.id || '', w: Math.round(e.getBoundingClientRect().width) }))"""
FILE = re.compile(r"[\w-]+/[\w./-]+\.\w{1,5}\b|\b[\w-]+\.(md|ts|js|mjs|json|ya?ml|sh|py|env)\b|\b(this|the) (issue|ticket|comment|readme|docs|documentation)\b", re.I)


def steps(pg):
    out = []
    for s in pg.evaluate(STEP_JS):
        if not s["where"]: out.append(f"a step that does not say where: {s['what'][:40]!r}")
        if not s["has"]: out.append(f"a step without its command or its page: {s['what'][:40]!r}")
        if FILE.search(s["what"]): out.append(f"a step that points to another place: {s['what'][:40]!r}")
    for r in pg.evaluate(END_JS):
        if not (r["end"].startswith("Done, tell ") or r["mail"] and r["end"] == "I sent it"):  # a mail to somebody else ends when it is sent (#1895)
            out.append(f"a To do without its Done under its steps: {r['what'][:40]!r}")
        if r["one"]: out.append(f"a To do of one step with a box to tick: {r['what'][:40]!r}")
    return out


def room(pg):
    return [f"{r['id']}: a choice of {r['w']} px, under {ROOM}" for r in pg.evaluate(ROOM_JS) if r["w"] < ROOM]


PLAN_JS = """() => [...document.querySelectorAll('[data-plan]')].map((l) => ({ who: l.dataset.plan, text: l.innerText.replace(/\\s+/g, ' '), around: (l.closest('[data-panel]') || l).innerText,
  bars: [...l.querySelectorAll('[role=meter]')].map((m) => [m.getAttribute('aria-label'), +m.getAttribute('aria-valuenow')]) }))"""


def plans(pg):
    """Design rule 22 (#1746): a bar is a number that the provider gave, with its time, and a plan reads the same on every page."""
    from planuse import GOOGLE_MONTH
    out = []
    for p in pg.evaluate(PLAN_JS):
        bars = [b for b in p["bars"] if not b[0].startswith("Its credit")]
        if p["who"] == "chatgpt" and (bars or re.search(r"\d+%|has room", p["text"])): out.append(f"a ChatGPT plan with a number or a green word: {p['text'][:50]!r}")
        if p["who"] == "chatgpt" and "no number" not in p["text"]: out.append("a ChatGPT plan that does not say that OpenAI gives no number")
        if bars and not re.search(r"\bread \d\d:\d\d", p["around"]): out.append(f"a bar of a plan without the time it was read: {p['text'][:50]!r}")
        if p["who"] == "google" and any(b[0].lower().startswith("month") and b[1] != GOOGLE_MONTH for b in bars): out.append("Google AI Ultra reads another number here")
    return out


# Sentences of a part (design rule 27): its paragraphs, but for a request, a step, a line, a table, a form, and what is a number or a key of a drawing.
SAY = 25
SAY_JS = """() => [...document.querySelectorAll('[data-panel]')].filter((p) => p.closest('[data-calm]') || p.querySelector('.pg-say')).map((p) => ({ id: p.id,
  words: [...p.querySelectorAll('p')].filter((e) => e.getClientRects().length && !e.querySelector('.btn') && !e.closest('[data-ask], li, .rq, .do, .do-e, .do-m, table, details, label, form, .st-f') && !e.matches('.pg-say, .ask1__w, .ask1__s, .hs, .hx, .sp-n, .do-p, .mr__h, .mx__k, .wk__tot, .hw-key, .wf-key, .lgc-k, .ice-k'))
    .map((e) => e.innerText.trim()).filter(Boolean).join(' ').split(/\\s+/).filter(Boolean).length }))"""


def says(pg):
    return [f"{s['id']}: {s['words']} words in sentences, of at most {SAY}" for s in pg.evaluate(SAY_JS) if s["words"] > SAY]


LOGIN_JS = """() => [...document.querySelectorAll('[data-login]')].map((l) => ({ text: l.innerText.replace(/\\s+/g, ' '), chat: l.dataset.plan === 'chatgpt', press: [...l.querySelectorAll('.btn, button')].map((b) => b.innerText.trim()) }))"""


def signins(pg):
    """Design rule 24 (#1756): a login says until when it is signed in, and has the button for it at any time."""
    out = []
    for l in pg.evaluate(LOGIN_JS):
        if not re.search(r"signed in until|sign in before|renews its sign-in itself|signed out|when it ends is not known", l["text"], re.I): out.append(f"a login that does not say until when it is signed in: {l['text'][:40]!r}")
        if not l["chat"] and not any(p.startswith("Sign in") for p in l["press"]): out.append(f"a login without its sign-in button: {l['text'][:40]!r}")
    return out


def asks(pg, titles):
    out = []
    for r in pg.evaluate(ASK_JS):
        if not r["mark"]: out.append("a request without its mark")
        if not r["project"]: out.append("a request without its project or its machine")
        if r["title"] not in titles: out.append(f"a request with words of its own: {r['title'][:40]!r}")
        if r["todo"] and r["picked"]: out.append("a choice picked where pi suggests nothing")
    return out


def main():
    rows, failed = [], 0
    from gen_work24 import ASKS
    titles = {html.unescape(a[3]) for a in ASKS.values()}
    with sync_playwright() as p:
        b = p.chromium.launch()
        for d in sorted(x for x in COMPONENTS.iterdir() if x.is_dir()):
            src = d / "preview.html"
            t = src.read_text()
            m = re.match(r"<!-- @dsCard (.*?) -->", t)
            attrs = dict(re.findall(r'(\w+)=("[^"]*"|\S+)', m.group(1))) if m else {}
            W, H = int(attrs.get("width", 960)), int(attrs.get("height", 0))
            group = attrs.get("group", "").strip('"')
            body = t.split("</head>", 1)[-1]
            flags = []
            if re.search(r"\sstyle=", body): flags.append("style=")
            if "<script" in t: flags.append("script")
            if re.search(r"@font-face|@import|<link\b", t): flags.append("font or outside stylesheet")
            if re.search(r"url\(\s*['\"]?(?!#|data:)", t): flags.append("url() outside the page")
            for theme in ("dark", "light"):
                for w in ([W, 390] if d.name != "Cover" and W != 390 else [W]):
                    pg = b.new_page(viewport={"width": w, "height": 300})
                    errs = []
                    pg.on("console", lambda msg: errs.append(msg.text) if msg.type == "error" else None)
                    pg.goto(harness(src, theme).as_uri())
                    pg.wait_for_timeout(60)
                    sw = pg.evaluate("document.documentElement.scrollWidth")
                    sh = pg.evaluate("Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)")
                    calm = pg.evaluate(CALM_JS)
                    asks_ = asks(pg, titles) + steps(pg) + plans(pg) + signins(pg) + says(pg)
                    room_ = room(pg)
                    pg.close()
                    if calm and theme == "light":
                        one, words, panels, end = calm
                        bound = ONE if one else CALM
                        most = CALM["phone" if w == 390 else "wide"]
                        if words > bound["words"]: flags.append(f"calm {w}: {words} words")
                        if panels > bound["panels"]: flags.append(f"calm {w}: {panels} panels")
                        if end > most: flags.append(f"calm {w}: ends at {end} of {most}")
                    if theme == "light" and w == W: flags += asks_
                    if theme == "light": flags += [f"{w}: {r}" for r in room_]
                    if sw > w: flags.append(f"{theme} {w}: {sw} wide")
                    if errs: flags.append(f"{theme} {w}: {len(errs)} console errors")
                    if theme == "dark" and w == W and H and abs(sh - H) > 60: flags.append(f"height {H} vs {sh}")
            failed += bool(flags)
            print(f"{group:<22} {d.name:<22} {W}x{H:<5} {' '.join(flags) or 'ok'}")
        page = b.new_page(viewport={"width": 1440, "height": 900})
        def card(n):
            page.goto(harness(COMPONENTS / n / "preview.html", "light").as_uri())
            return page
        lost = reach.problems(card)
        print("\n".join(["", *lost]) if lost else "every function of an old page has a way on the new one")
        failed += len(lost)
        gone = features.problems(card)
        print("\n".join(["", *gone]) if gone else f"all {len(features.FEATURES)} features of the last two weeks are where they should be")
        failed += len(gone)
        lost = routes.problems(card)
        print("\n".join(["", *lost]) if lost else f"all {sum(map(len, routes.ROUTES.values()))} steps of {len(routes.ROUTES)} routes are there")
        failed += len(lost)
        b.close()
    print(f"{failed} cards with problems")
    return 1 if failed else 0

if __name__ == "__main__":
    sys.exit(main())
