"""What someone sees who may look and not change anything (#1734), 28 Dec.

The fifth of the harder routes. A viewer's page was a tile with a sentence on every calm card, and no picture of it anywhere, so nobody
could see that Home greeted a viewer with an empty Needs you and a sidebar with buttons they do not have. This draws it: the first screen
behind the invitation, Home, Tasks and a task, with what REQ-CONSOLE-SECURITY (l) lets a viewer read: references, projects, states, days,
times and amounts. No title, no question, nothing that pi wrote, and no button that changes something. `held()` fails the build when a
title, a goal's name or a word of a request gets in."""
from gen_work41 import *
import gen_work as gw
import gen_work25 as g25

VWN = "**Built (#1734).** Home has its own order for a viewer, and every page of the console the same rule. As built, Sign out stands with their name in the sidebar, the page after an access was ended does not say who ended it, since no record does, and Pinned stays on Home. The line of reviews on Today comes with #1884."
KIND42 = {"ask": ("comment", "a question"), "decide": ("flag", "an approval"), "todo": ("done", "a To do")}


def ref_line(t, kind, since):
    """A task by its number: what a viewer reads of it."""
    i, w = KIND42[kind]
    return (sm(i), f'{ptag(t["p"])} {t["ref"]}', f"{w}, {since}", "")


def quiet_chart():
    """Today, with each run's id and no words: a bar says when it ran and how it ended."""
    s = run_summary(reviews=HOME_REVIEWS).split('<p class="rsum__sum">')[0]
    return re.sub(r"(<title>|aria-label=\")([\w-]+)(, in line)?: [^<\"]*", r"\1\2\3", s)


def quiet_goal(g):
    gid, _, day, slack = g
    s = goal_row((gid, f"A goal by {day}", "", slack))
    return re.sub(r"<title>.*?</title>", "", s)


def quiet_card(t, lane):
    st = ""
    if "step" in t and lane == "work":
        a, b = t["step"]
        st = f'<svg class="tcp" height="5" role="img" aria-label="step {a} of {b}"><rect class="tcp__b" width="100%" height="5" rx="2.5"/><rect class="tcp__f" width="{a / b * 100:.0f}%" height="5" rx="2.5"/></svg>'
    ref = t["ref"] if "#" in t["ref"] else " and ".join(r for r, _ in t["set"]) if t.get("set") else "a folder"
    return f'<li><a href="#"><span class="tc__t">{ptag(t["p"])}</span><b>{ref}</b><small class="tc__n">{(t.get("since") or t["meta"][0]).replace("in line", "").strip()}</small>{st}</a></li>'


def quiet_lanes():
    names = {"you": "Waits for a person"}
    return '<div class="lns vw-l">' + "".join(f'<div class="tln tln--open"><p class="tln__h">{sm(glyph if k != "you" else "clock")}{names.get(k, name)}<b>{NEEDS if k == "you" else len(g25.T[k])}</b></p><ul>{"".join(quiet_card(t, k) for t in g25.T[k][:3])}</ul>{f"<small class=vw-m>{NEEDS - 3} more</small>" if k == "you" else ""}</div>' for k, name, _, glyph, _ in LANES if k != "done") + "</div>"


def held(html):
    """Nothing in it that a viewer may not read: no title, no goal's name, no word of a request."""
    words = [t["title"] for l in g25.T.values() for t in l] + [t["ask"] for t in g25.T["you"]] + [a[3] for a in ASKS.values()] + [g[1] for g in TOP]
    for w in words:
        assert w not in html, f"a viewer would read: {w}"
    return html


def viewer_calm():
    you = {t["ref"]: t for t in g25.T["you"]}
    waits = wcard("Waits for ops or sam", lines([ref_line(you["api#131"], "ask", "26m"), ref_line(you["web#415"], "decide", "12m"), ref_line(you["docs#93"], "todo", "1h 7m"), ref_line(you["docs#88"], "ask", "19m")]) +
                  '<a class="cl-more" href="#">All 10</a>', id_="p-wvwc-waits", sub="you have nothing to do")
    goals = wcard("Goals", f'<ul class="gl-rows">{"".join(quiet_goal(g) for g in TOP)}</ul>', id_="p-wvwc-goals", end='<a class="link" href="#">All</a>')
    lanes = strip("p-wvwc-work").replace(" fl__s--you", "").replace("Needs you", "Waits").replace("tone-parked", "tone-idle")
    today = wcard("Today", quiet_chart(), id_="p-wvwc-today", end=seg_hours() + '<a class="link" href="#">Timeline</a>')
    week = wcard("Last 7 days", f'<p class="wk__tot"><span><b>{sum(m for _, _, m in gw.DAYS)}</b> merged</span><span><b>${sum(v for _, v, _ in gw.DAYS):.2f}</b> paid</span></p>{gw.week_svg(gw.DAYS)}', id_="p-wvwc-week")
    may = wcard("You look along", plain([("eye", "You see where work is", "its state, its time and what it cost"), ("info", "You do not see what it says", "a title, a question, or what pi wrote"), ("comment", "To do more, ask ops or sam", "ops invited you on Tue 8 Dec")]), id_="p-wvwc-may", end=btn("Sign out", "ghost", "logout"))
    # under the line: the first screen, Tasks, a task, and a page that is not for a viewer
    door = wcard("The link opens this, once", '<div class="vw-d"><span class="brandpill__m">pi</span><h3>ops invites you to look along</h3><p>You will see what pi works on for acme. You cannot change or break anything.</p>' + btn("Come in as lee", "primary", "chev-r", sm=False) + "</div>", id_="p-wvwc-door")
    late = wcard("The link no longer works", '<div class="vw-d"><span class="brandpill__m">pi</span><h3>This link was used, or is too old</h3><p>Ask ops for a new one. That takes a minute.</p></div>', id_="p-wvwc-late")
    tasks = wcard("Tasks, as lee sees it", quiet_lanes(), id_="p-wvwc-tasks", sub="the same lanes and counts, by number")
    task = wcard("A task, as lee sees it", f'<p class="ask1__w">{ptag("api")}api#131</p><p class="pg-say">It waits for a person since 15:13</p>' + chain([("now", "waits: a question"), ("later", ""), ("later", ""), ("later", ""), ("later", "")]) +
                 '<div class="st-2"><div>' + say_l([("clock", "Waits for ops or sam", "26 minutes. Holds up api#140 and billing#270"), ("flag", "Counts for a goal by 15 Jan", "7 days of slack")]) + "</div><div class=\"st-f\"><p>Runs<b>1</b></p><p>Paid<b>$0.00</b></p><p>Done means<b>0 of 3 true</b></p></div></div>" + note("What pi asks, only ops and sam can read."), id_="p-wvwc-task")
    shut = wcard("A page that is not for lee", '<p class="pg-say">This page is for ops and sam</p><p class="ask1__t">You opened a link to the audit log. It holds what people did and wrote. You were not signed out.</p>' + acts(btn("Go to Home", "", "home")), id_="p-wvwc-shut")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing waits", "That panel is not there, and Goals leads.", ""),
        state_tile(None, "No goals", "That panel is not there. There is no button to make one.", ""),
        state_tile("fix", "A machine does not answer", "build3 is away since 14:20. What to do is for ops and sam.", ""),
        state_tile(None, "The access was ended", "The next click shows the sign-in page, and says that ops ended it.", ""),
        state_tile(None, "On a phone", "Projects takes the place of Ask pi in the bar.", "")), id_="p-wvwc-states")
    page = calm("Home", "Good afternoon, lee", "pi works on 3 tasks, and both goals are on time.", lanes + cols2_(goals, waits) + today + cols2_(week, may), shell="viewer", below=cols2_(door, late) + tasks + cols2_(task, shut) + states)
    return held(page)


CSS42 = """
#p-wvwc-work { max-width: none; } .gl-m--you.gl-m--you { background: var(--ink-muted); color: var(--surface); } .tp--parked.tp--parked { fill: var(--ink-muted); } .tail.tail { stroke: var(--ink-muted); }
.vw-d { display: grid; justify-items: center; gap: 10px; padding: 26px 18px 22px; text-align: center; } .vw-d h3 { margin: 6px 0 0; font-size: 22px; line-height: 28px; font-weight: 800; text-wrap: balance; } .vw-d p { margin: 0 0 8px; max-width: 40ch; color: var(--ink-muted); font-size: 14.5px; line-height: 21px; }
.vw-l.vw-l { grid-template-columns: repeat(5, minmax(0, 1fr)); } .vw-l .tc__n { color: var(--ink-muted); } .vw-m { display: block; padding: 8px 4px 0; color: var(--ink-muted); font-size: 13px; }
@media (max-width: 760px) { .vw-l.vw-l { grid-template-columns: minmax(0, 1fr); } }
"""
CARDS42 = [("WorkViewerCalm", 4200, 1440, "Home, Tasks and a task for someone who may look and not change anything, and the link they come in by", "What someone who looks along sees, calm", viewer_calm)]
README42 = {
    "WorkViewerCalm": rd("What someone who looks along sees, calm: where is the work, and who do I ask?",
                         "- **Where the work is** leads, as six numbers. The lane is called Waits and has no purple: nothing here needs the person who looks.\n"
                         "- **Goals** are named by their day, with their marks, their slack and their counts.\n"
                         "- **Waits for ops or sam** names the people who can answer. Each line is a number, a kind and a time.\n"
                         "- **Today** draws the same bars, each with its run's id and no words. **Last 7 days** is the same as for everyone.\n"
                         "- **You look along** says what they see, what they do not see, and whom to ask for more.\n"
                         "- **The sidebar** has the same pages, without New task and Ask pi.\n"
                         "- **The link** opens one screen with one button. Opening it does nothing yet, so a chat app that looks at the link does not use it up.\n"
                         "- **A page that is not for them** says for whom it is, and never shows an empty page or an error.",
                         ["p-wvwc-work", "p-wvwc-goals", "p-wvwc-waits", "p-wvwc-today", "p-wvwc-week", "p-wvwc-may", "p-wvwc-door", "p-wvwc-late", "p-wvwc-tasks", "p-wvwc-task", "p-wvwc-shut", "p-wvwc-states"],
                         "What a viewer reads today (`REQ-CONSOLE-SECURITY` (l)). New are the names of the people who can answer, who invited them, and a link that works for a day (#1734).",
                         "Every calm card said in one tile what a viewer does not see, and none showed what is left. The build stops when a title, a goal's name or a word of a request is on this card.\n\n" + BOUND, VWN),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS42:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + ENDS_CSS + PLN_CSS + CSS42 + RSUM_CSS)
    for name, text in README42.items():
        readme(name, text)
    print("work first, what a viewer sees, calm, written")
