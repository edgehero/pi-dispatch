"""Work first (#1352): progress through time (#1668), 27 Dec.

Card:
- WorkProgress: Projects > a project > Progress, a tab of its own: what works week by week, how the product looked, where the work
  went and how often it asked a person. In short it stands on the project's Overview (WorkProjectCalm), on Projects (WorkProjectsCalm) and on
  Home (WorkHomeCalm); progress.py draws all four from one set of parts."""
from gen_work22 import *
from progress import *

PPRG = ("**Built by #1668**, part of #1352: the tab at `/projects/<id>/progress`. A viewer and an agent's token read how many parts are in each state, week by week. "
        "Let pi propose parts is a small paid run a person asks for: what it hands back fills a form, and nothing is a part before a person confirmed it.")
#        new, repair, upkeep, the pipeline itself
WENT = [(5, 1, 1, 3), (6, 1, 1, 4), (5, 2, 1, 5), (6, 2, 1, 3), (7, 2, 1, 3), (6, 1, 1, 3), (2, 8, 1, 3), (4, 5, 1, 2), (7, 1, 1, 1), (3, 0, 0, 1)]
ASKED = [9, 8, 11, 6, 5, 4, 8, 5, 3, 1]
KINDS = [("new", "New"), ("repair", "Repair"), ("upkeep", "Upkeep"), ("own", "The pipeline itself")]
ON = 6                                                   # the week of 16 Nov is the one open below


def band(title, sub, cells, now, small):
    return (f'<div class="pg-r pgb"><span class="pg-n">{title}<small>{sub}</small></span><span class="pg-b">{"".join(cells)}</span>'
            f'<span class="pg-now"><span><b>{now}</b><small>{small}</small></span></span></div>')


def went_col(i):
    y, out = 92, []
    for (k, _), n in zip(KINDS, WENT[i]):
        if n:
            h = n * 5.2
            y -= h
            out.append(f'<rect class="pgb__{k}" x="14%" y="{y + 1.2:.1f}" width="72%" height="{h - 1.2:.1f}" rx="2"/>')
    lab = ", ".join(f"{n} {w.lower()}" for (_, w), n in zip(KINDS, WENT[i]) if n)
    return f'<svg class="pgb__c{" pgb__c--on" if i == ON else ""}" height="96" role="img" aria-label="Week of {WEEKS[i]}: {lab}"><text x="50%" y="{y - 4:.0f}" text-anchor="middle">{sum(WENT[i])}</text>{"".join(out)}</svg>'


def asked_col(i):
    h = ASKED[i] * 4
    return f'<svg class="pgb__c{" pgb__c--on" if i == ON else ""}" height="64" role="img" aria-label="Week of {WEEKS[i]}: {ASKED[i]} times"><text x="50%" y="{56 - h}" text-anchor="middle">{ASKED[i]}</text><rect class="pgb__ask" x="30%" y="{60 - h}" width="40%" height="{h}" rx="2"/></svg>'


def progress_page():
    n, all_ = works("web"), len(PARTS["web"])
    facts = f"""<dl class="wac-facts">{fact("What works", f"{n} of {all_} parts", f"{n - works('web', 0)} more than in the week of 5 Oct")}{fact("Last week", f"{sum(WENT[8])} tasks", f"{WENT[8][0]} new, {WENT[8][1]} repair")}{fact("It asked you", f"{ASKED[8]} times last week", f"{ASKED[2]} in the week of 19 Oct")}</dl>"""
    now = wcard("Where it stands", f'<div class="pg-top">{screen(9, "This week, from staging")}<div><p class="pg-say">Checkout is proven. Exports and Invoices are being built.</p></div></div>' + facts, id_="p-wpg-now", sub="this week so far")
    pics = '<div class="pgp">' + "".join(screen(i, cap) for i, cap in [(0, "5 Oct"), (2, "19 Oct"), (4, "2 Nov"), (6, "16 Nov"), (9, "This week")]) + "</div>"
    kinds = '<p class="pg-k">' + "".join(f'<span><i class="pgk pgk--{k}"></i>{w}</span>' for k, w in KINDS) + "</p>"
    seg = '<div class="seg" role="group" aria-label="Range"><button type="button" aria-pressed="true">10 weeks</button><button type="button" aria-pressed="false">A year</button></div>'
    weeks = wcard("Week by week", '<h3 class="wf-h3 pg-h">How it looked</h3>' + pics + '<h3 class="wf-h3">What works</h3>' + weeks_head(ON) +
                  part_lines("web", {"Search": "2 tasks still open"}) + legend() + '<h3 class="wf-h3">What it took</h3>' +
                  band("Where the work went", "finished tasks", [went_col(i) for i in range(10)], f"{WENT[9][0]} new of {sum(WENT[9])}", "this week so far") + kinds +
                  band("It asked you", "times", [asked_col(i) for i in range(10)], "Once", "this week so far"), id_="p-wpg-weeks", sub="since 5 Oct, when its parts were named", end=seg)
    week = wcard("The week of 16 Nov", f'<div class="pgw"><div>{screen(6, "The last picture of that week")}</div><div><p class="pg-say">Checkout broke. 8 of 14 tasks were repair.</p><ul class="wq-lines">' +
                 pline("failed", "Broke", "Checkout, on 17 Nov", "The test of main failed: paying with a saved card. web#498 was merged before it.", btn("Open", "ghost", "chev-r")) +
                 pline("ok", "Fixed", "Works again since 30 Nov", "With web#503, in the second round.") +
                 pline("running", "Went on", "Exports", "2 tasks finished.") +
                 pline("idle", "Decided", "Guests can&#39;t save a card", "By sam, on 19 Nov.") + "</ul></div></div>", id_="p-wpg-week",
                 end=btn("Earlier", "ghost", "chev-l") + btn("Later", "ghost", "chev-r"))
    P = lambda name, tests, by: [f"<b>{name}</b><small>{tests}</small>", by, btn("Change", "ghost")]
    lab, files = (lambda x: f"the label {code(x)}"), (lambda x: f"files in {code(x)}")
    parts = wcard("The parts of web", wt([("Part", False), ("A task belongs to it by", False), ("", False)], [
        P("Sign in", "signing in and out", lab("sign-in")), P("Orders", "opening and changing an order", files("src/orders/**")), P("Search", "finding an order by its number", files("src/search/**")),
        P("Checkout", "paying with a new and a saved card", f'{lab("checkout")}, or {files("src/checkout/**")}'), P("Exports", "nothing yet", lab("exports")), P("Invoices", "nothing yet", lab("invoices"))]) +
        acts(btn("Add a part", "", "plus") + btn("Let pi propose parts", "ghost", "edit")) + note("Under each part stands what the test of main checks. With a label and files, either is enough. At most 10 parts. A new name keeps the part&#39;s history. A part you remove keeps its past weeks.") + note(f"A task with the label {code('bug')} is repair, and so is one that a failed test of main opened.") + acts(btn("Change what counts as repair", "ghost")), id_="p-wpg-parts", sub="yours to name")
    pic = wcard("The picture of a week", props([("From", "screen.png, kept by Deploy web to staging"), ("Which one", "the newest of the week: the image called screen, or else the first by its name"), ("Kept", "a year, at most 1 MB each, on mini1")]) + acts(btn("Add a photo", "", "plus")) +
                note("A photo is for hardware, or for anything without a screen."), id_="p-wpg-pic")
    when = wcard("When a part moves", wt([("It becomes", False), ("When", False)], [
        ["<b>Planned</b>", "a task of it is on the roadmap or the board"], ["<b>Being built</b>", "a run works on it, or a pull request of it is open"],
        ["<b>Works</b>", "the test of main passed for it, or you marked it"], ["<b>Proven</b>", "it worked for 7 days, a test in those days passed too, and nothing of it broke"],
        ["<b>Broke</b>", "the test of main failed for it, or a merge of it was taken back"]]) + note("A merge alone moves nothing to Works, and pi never calls its own work proven."), id_="p-wpg-when")
    states = wcard("In every state", tile_row(
        state_tile(None, "No parts yet", "Name 5 to 10 parts of this project, and see them move week by week.", btn("Name the parts", "", "plus") + btn("Let pi propose them", "ghost")),
        state_tile("decide", "pi proposes parts", "6 parts from the folders and labels of acme/web. Change them, then confirm. One small run.", btn("Look at them", "")),
        state_tile(None, "Weeks before that", "Not known. The line starts in the week the parts were named, never earlier.", ""),
        state_tile(None, "No test of main", "A part shows Being built until you mark it. You marked Orders as working on 2 Nov. It never becomes Proven.", btn("Set up a test", "", "plus")),
        state_tile("fix", "The test says nothing about it", "Invoices is not in the last test. It keeps its state, with not tested since 23 Nov.", ""),
        state_tile("fix", "A week that could not be read", "That week has a gap and says so. It is never drawn as Not started.", ""),
        state_tile(None, "No picture that week", "The frame says no picture. An older one is not shown again as new.", ""),
        state_tile(None, "Broke and works again in one week", "The week shows Broke. The week itself says that it was fixed.", ""),
        state_tile(None, "Files alone", "Not started, until a pull request changes one of its files: an issue does not say which files it is about.", ""),
        state_tile(None, "A year", "52 weeks on the same lines, without words in the short blocks. One picture for each quarter, and the last.", ""),
        state_tile(None, "A quiet week", "Nothing finished: 0 tasks, and every part keeps its state.", ""),
        state_tile(None, "As a viewer", "How many parts are in each state, week by week. No names, no sentence and no picture.", ""),
        state_tile(None, "A read-only console", "The same page. The parts can&#39;t be changed here.", ""),
        state_tile(None, "On a phone", "The name stands over its line, and the pictures are two beside each other.", "")), id_="p-wpg-states")
    tabs = views(["Overview", "Progress", "Board", "Roadmap", "Timeline", "Knowledge", "Runs", "Skills", "Settings"], "Progress", "Project views")
    inner = head("web", f'{ptag("web")} acme/web', end=btn("New task", "primary", "plus", sm=False)) + tabs + now + weeks + week + cols2_(parts, pic + when) + states
    return wshell("Projects", ["Projects", "web", "Progress"], inner)


CSS23 = """
.pg-h { margin-top: 0; }
.pgp { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.pgb { align-items: end; margin-top: 10px; }
.pgb .pg-n { display: grid; align-self: center; }
.pgb .pg-n small { color: var(--ink-muted); font-size: 12px; font-weight: 500; }
.pgb .pg-now { align-self: center; color: var(--ink); }
.pgb__c { display: block; width: 100%; border-radius: 8px; }
.pgb__c--on { background: var(--surface-2); }
.pgb__c text { font-size: 12px; fill: var(--ink-muted); font-variant-numeric: tabular-nums; }
.pgb__new { fill: var(--ok); } .pgb__repair { fill: var(--ok-tint); stroke: var(--ok); } .pgb__upkeep { fill: var(--idle); } .pgb__own { fill: var(--attention); } .pgb__ask { fill: var(--ink-muted); }
.pgk { width: 14px; height: 14px; border-radius: 4px; }
.pgk--new { background: var(--ok); } .pgk--repair { background: var(--ok-tint); box-shadow: inset 0 0 0 1px var(--ok); } .pgk--upkeep { background: var(--idle); } .pgk--own { background: var(--attention); }
.pgb__none { fill: var(--surface); stroke: var(--line-strong); stroke-dasharray: 3 3; }
.pgk--none { box-shadow: inset 0 0 0 1px var(--line-strong); }
.pg-lb { display: grid; gap: 6px; margin: 0 0 12px; padding: 0; list-style: none; }
.pg-lb li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
#p-wpg-parts td { white-space: normal; }
#p-wpg-parts td small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.pgw { display: grid; grid-template-columns: minmax(0, 340px) minmax(0, 1fr); gap: 24px; align-items: start; }
.pgw .pg-say { margin: 0 0 12px; }
@media (max-width: 760px) { .pgp { grid-template-columns: repeat(2, minmax(0, 1fr)); } .pgp .pg-f:nth-child(1) { display: none; } .pgw { grid-template-columns: minmax(0, 1fr); } }
"""

README23 = {
    "WorkProgress": rd("Projects > a project > Progress: what works week by week, how it looked, where the work went and how often it asked you.",
                       "- **Where it stands** leads: the newest picture, one sentence, and three numbers: how many parts work, last week's tasks, how often it asked.\n"
                       "- **Week by week** puts everything on the same weeks. How it looked is a picture each week. What works is one line for each part, with a block for each state, as long as it lasted. A block can go back to Broke.\n"
                       "- **What it took** stands under it: finished tasks as new, repair, upkeep and the pipeline itself, and how often a person was asked.\n"
                       "- **A week opens** by its date: its picture, its sentence, what broke or was fixed, what went on and what a person decided.\n"
                       "- **The parts** are a person's: up to 10, each with how a task belongs to it: a label, files, or both, where either is enough. **Change** opens its form, with Mark as working and Take out. pi may propose them, and a person confirms.\n"
                       "- **When a part moves** is on the page. A merge alone moves nothing to Works, and pi never calls its own work proven.\n"
                       "- **In short elsewhere**: the project's Overview has its lines and the newest picture (WorkProjectCalm), each card on Projects one mark for each part (WorkProjectsCalm), and Home one line for each project (WorkHomeCalm).\n"
                       "- **Every state**: no parts yet, pi proposes parts, the weeks before, no test of main, the test says nothing about a part, a week that could not be read, no picture, broke and works again in one week, files alone, a year, a quiet week, as a viewer, a read-only console, on a phone.",
                       ["p-wpg-now", "p-wpg-weeks", "p-wpg-week", "p-wpg-parts", "p-wpg-pic", "p-wpg-when", "p-wpg-states"],
                       "The project's parts and how a task belongs to each; each part's state for every week, from the roadmap, the runs and the test of main (#1581); the week's tasks by kind (#1572), with repair apart; how often a person was asked (Zero touch); the week's newest kept picture (#1668).",
                       "A count of finished tasks goes up in a week that only repaired. What works can go down, so it says whether the project got better.\n\n"
                       "**The states keep the console's colours**: blue is work now, green is good, red is broken. Works is light and Proven is full, and each block has its mark and, where it fits, its word.\n\n"
                       "**A week is a link** (`?week=`), so the page needs no script. 10 weeks stand on it, and a year behind A year.", PPRG),
}

CARDS23 = [("WorkProgress", 2700, 1440, "Progress: what works week by week, how it looked, where the work went and how often it asked you", "web, Progress", progress_page)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS23:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + PROGRESS_CSS + CSS23)
        readme(name, README23[name])
    print("work first, progress through time, written")
