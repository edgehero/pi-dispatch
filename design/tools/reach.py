"""What a page could do, the page that takes its place can do too, and a person can get there (27 Dec, #1675).

The first calm pages passed a comparison of words: a button counted as kept when its name stood anywhere on the card, also in the notes
under the page. The owner found that much could not be reached any more, and he was right. So this asks the other question. For each
control of an old page (a link, a button, a fold, a field), one of these has to hold:

- it is on the new page or in the sidebar, by its name;
- NAMED: it has another name there, and that name is on the page;
- BEHIND: it is one press behind something that is on the page;
- STATE: it stands on the page only in a state, and the card draws that state;
- SHOWN: it was behind a press, and now stands open on the page;
- PANEL: the part it stands in is on the new card as it was, behind something that is on the page.

It asks of every page of the console that it is drawn calm at all, or that NO_CALM_PAGE says why not.

It also asks of every new page that a part drawn as opened (its heading ends in "opened" or "opens this") has its way on the page.

What is only sample data (a task's title, a run's id, a file) is DATA. A row that names nothing on either page fails too, so the lists
stay true. check.py runs this after it has measured every card. When a new page is built and its old card goes, its row here goes."""
import re
from paths import COMPONENTS

COMMON = {"cancel", "?", "search", "ask pi", "new task", "more", "on github"}
DATA = [r"(gh|gl|sb|local)[-:][\w-]+.*", r"[\w/-]*#\d+.*", r"trigger \d+", r"[\w./-]+\.(png|md|txt|har|json|csv|html)\b.*", r"open [\w.-]+\.png.*", r"\d+ (more|jan|dec|nov|oct|sep).*", r"\d+ [\w ]+ in line.*", r"\d+", r"\+?\d+ (in always on|more files|need you|needs you)"]


def norm(t):
    t = re.sub(r"\s+", " ", t.replace("’", "'")).strip().lower()
    t = re.sub(r"[…]$", "", t)
    if " ¦ " in t:
        a, b = t.split(" ¦ ")
        return f"{norm(a)} ¦ {b}"
    return re.sub(r"[ ,·]*\d+( you)?$", "", t).strip() if not re.fullmatch(r"\d+|#?\d+", t) else t


JS = """(sel) => { const out = []; for (const root of document.querySelectorAll(sel)) for (const e of root.querySelectorAll('a,button,summary,select,textarea,[role=switch],input,label.op')) {
  if (e.type === 'radio' && !e.closest('.seg')) { const l = e.closest('label'); if (l) out.push([(l.querySelector('b') || l).innerText.split('\\n')[0], '@' + ((e.closest('[data-panel]') || {}).id || 'head')]); continue; }
  const panel = (e.closest('[data-panel]') || {}).id || 'head'; const names = [e.getAttribute('aria-label') || '', e.placeholder || '', ...(e.innerText || '').split('\\n'), (e.innerText || '')];
  for (const b of e.querySelectorAll('b, span')) names.push(b.innerText || '');
  if (e.type === 'checkbox' || e.type === 'text') { const l = e.closest('label'); if (l) names.push(l.innerText.split('\\n')[0]); }
  out.push([...names.filter((x) => x.trim()), '@' + panel]); } return out; }"""
# words that say nothing without their panel: Change on a machine's labels is not Change on its health probes. In the map such a name
# has its panel behind it, as in "Change ¦ p-who-labels", once a word stands in more than one panel of the old page
LOOSE = {"open", "edit", "change", "remove", "undo", "all", "decide", "list", "preview", "restart", "upgrade", "answer"}


def problems(open_card):
    """open_card(name) gives a Playwright page with that card on it. Returns what cannot be reached, one line each."""
    from reach_map import NO_CALM_PAGE, REACH
    out = []
    for old, row in REACH.items():
        if not (COMPONENTS / old).is_dir():
            out.append(f"{old} has no card any more: take its row out of reach_map.py")
            continue
        had, at = {}, {}
        for names in open_card(old).evaluate(JS, "main"):
            *names, panel = names
            if not names:
                continue
            at.setdefault(norm(names[0]), {}).setdefault(panel, [norm(names[0]), norm(names[-1] if "\n" in names[-1] else names[0])])
        for n, panels in at.items():
            for panel, names in panels.items():
                had[f"{n} ¦ {panel[1:]}" if n in LOOSE and len(panels) > 1 else n] = names
        on, drawn, page = set(), "", ""
        for new in row["to"]:
            g = open_card(new)
            on |= {norm(n) for names in g.evaluate(JS, "[data-calm], .wf-nav, .wf-new") for n in names}
            page += " " + norm(g.evaluate("() => document.querySelector('[data-calm]').innerText"))
            drawn += " " + norm(g.evaluate("() => (document.querySelector('.offpage') || {}).innerText || ''"))
        behind = {norm(o): k for k, v in row.get("behind", {}).items() for o in v}
        # panel: a part of the old page that the new card holds whole, and the line on the page that opens it
        for way, ids in row.get("panel", {}).items():
            for i in ids:
                mine = [n for n, panels in at.items() if i in {q[1:] for q in panels}]
                if not mine: out.append(f"{old}: reach_map.py names the part {i!r}, which has no control on the old page")
                for n in mine:
                    key = f"{n} ¦ {i}" if f"{n} ¦ {i}" in had else n
                    if key not in behind and not any(n in (norm(a) for a in v) for v in (row.get("named", {}), *row.get("state", {}).values(), *row.get("shown", {}).values())): behind[key] = way
        state = {norm(o): k for k, v in row.get("state", {}).items() for o in v}
        shown = {norm(o): k for k, v in row.get("shown", {}).items() for o in v}
        named = {norm(k): v for k, v in row.get("named", {}).items()}
        data = [re.compile(p) for p in DATA + row.get("data", [])]
        for n, names in sorted(had.items()):
            bare = n.split(" ¦ ")[0]
            if not n or bare in COMMON or ("¦" not in n and any(x in on for x in names)) or any(p.fullmatch(bare) for p in data):
                continue
            if n in named:
                if norm(named[n]) not in on: out.append(f"{old}: {n!r} should be {named[n]!r} on {row['to'][0]}, which is not on the page")
            elif n in behind:
                if norm(behind[n]) not in on: out.append(f"{old}: {n!r} should be behind {behind[n]!r}, which is not on the page of {row['to'][0]}")
            elif n in state:
                if norm(state[n]) not in drawn: out.append(f"{old}: {n!r} should stand in the state {state[n]!r}, which {row['to'][0]} does not draw")
            elif n in shown:
                if norm(shown[n]) not in page: out.append(f"{old}: {n!r} should stand open as {shown[n]!r}, which is not on the page of {row['to'][0]}")
            else:
                out.append(f"{old}: no way to {n!r} on {', '.join(row['to'])}")
        for kind in (named, behind, state, shown):
            out += [f"{old}: reach_map.py names {n!r}, which the old page does not have" for n in kind if n not in had]
    # a page that was never drawn: neither calm, nor taken over by one, nor on the list that says why not
    calm_ = {x.name for x in COMPONENTS.iterdir() if x.is_dir() and "data-calm" in (x / "preview.html").read_text()}
    work = {x.name for x in COMPONENTS.iterdir() if x.is_dir() and x.name.startswith("Work")}
    out += [f"{n}: no calm page, no row in reach_map.py, and no reason in NO_CALM_PAGE" for n in sorted(work - calm_ - set(REACH) - set(NO_CALM_PAGE))]
    out += [f"{n}: NO_CALM_PAGE names it, and it is not there any more or has a page now" for n in sorted(NO_CALM_PAGE) if n not in work - calm_ - set(REACH)]
    for d in sorted(x.name for x in COMPONENTS.iterdir() if x.is_dir() and "data-calm" in (x / "preview.html").read_text()):
        g = open_card(d)
        on = {norm(n) for names in g.evaluate(JS, "[data-calm], .wf-nav, .wf-new") for n in names} | {norm(t) for t in g.evaluate("() => [...document.querySelectorAll('[data-calm] h2')].map((e) => e.innerText)")}
        for t in g.evaluate("() => [...document.querySelectorAll('.offpage h2')].map((e) => e.innerText)"):
            m = re.fullmatch(r"(?!A )(.*?)(?:, opened| opens this)", t)
            if m and norm(m[1]) not in on: out.append(f"{d}: it draws {t!r}, and nothing on the page is called {m[1]!r}")
    return out


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    from check import harness
    with sync_playwright() as p:
        g = p.chromium.launch().new_page(viewport={"width": 1440, "height": 900})
        def card(n):
            g.goto(harness(COMPONENTS / n / "preview.html", "light").as_uri())
            return g
        found = problems(card)
    print("\n".join(found) or "every function of an old page has a way on the new one")
