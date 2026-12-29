"""Eight pages that were counted and never drawn, calm (#1675), 28 Dec: New automation, a project's Skills, one of its own views, the
Timeline and the Lists of all projects, one item of a roadmap, an update of a roadmap, and Capacity.

The owner on 28 Dec: did you check all the pages now? Each of these had been measured by its words, and left as it was when it fitted.
Next to the design rules they did not fit: files and field names in sight, task numbers without a title, and tables where a person
looks for one answer."""
from gen_work38 import *

A_ = "WorkAutomationEdit"


# ---------------------------------------------------------------- Automations > New automation
def newauto_calm():
    say_ = wcard("What should start pi, and what should it do?", '<textarea class="textarea anw-t" rows="4" aria-label="In a sentence">When an issue gets the label pi:fix-refund, fix it with billing&#39;s fix skill and open a pull request. Have the change reviewed.</textarea>' +
                 acts(btn("Fill in the rest again", "", "edit")) + note("pi filled in the rest from this, for $0.01. Change either one, and the other follows."), id_="p-wanc-say", end='<a class="link" href="#">Start from a template</a>')
    does = wcard("What it will do", steps_([("issue", "An issue gets a label", "pi:fix-refund, in any repository"), ("edit", "pi fixes it", "with the skill fix"), ("shield", "A review", "after the checks"), ("pr", "You merge", "")]), id_="p-wanc-does")
    line = lambda n, v, own: (n, v, own)
    settings = wcard("Its settings", sets([line("Called", "Fix refund issues", 1), line("Starts in", "every repository", 0), line("Models", "a pool of 4", 1), line("A run, paid", "$3.00 at most", 1), line("A run, on a plan", "$30.00 list price", 1), line("Turns", "60", 1),
                                           line("When it asks", "billing&#39;s council, then you", 1), line("Its jobs get", "billing&#39;s 3 keys", 1), line("Runs in", "podman, on build3", 1)]), id_="p-wanc-set", end='<a class="link" href="#">All 44</a>')
    step = lambda k, t, s: f'<li><i class="st-i">{ic(k, "ic ic--sm")}</i><span><b>{t}</b><small>{s}</small></span></li>'
    save = wcard("When you save it", '<ol class="nt-s">' + step("bolt", "It is on at once", "Undo takes it out again") + step("git", "A label starts it in every repository", "use this label in billing alone to keep it there") + step("spend", "A run may pay $3.00", "and $0.30 for its review") + step("key", "Its jobs hold 3 keys", "they only read") + "</ol>" +
                 acts(btn("Save automation", "primary", "done", sm=False), btn("Cancel", "ghost", sm=False)), id_="p-wanc-save", end='<a class="link" href="#">Its lines in the file</a>')
    kinds = ways("p-wanc-kinds", [("clock", "On a schedule", "every night, every Monday"), ("comment", "Someone writes a phrase", "@pi in a comment"), ("rerun", "Always on", "it stays and reacts"), ("eye", "Watch something", "an error, a page, a number"), ("info", "Learning", "it tries, and keeps what works"), ("folder", "Paste it as JSON", "")], "Or start it another way")
    return calm("Automations", "New automation", "", f'<div class="nt"><div class="nt-l">{say_}{does}{settings}</div><div class="nt-l">{save}</div></div>' + kinds, crumbs=("Automations",),
                below=below(A_, "p-wae-", [("parts", "parts", "Each line opens its fields"), ("change", "lines", "Its lines in the file opens this"), ("kinds", "all", "Each kind, with its own fields"), ("watch", "watch", "Watch something opens this"), ("learn", "learn", "Learning opens this"), ("reach", "reach"), ("labels", "labels"),
                                           ("refuse", "refuse"), ("done", "done"), ("sentence-off", "off"), ("paste", "paste", "Paste it as JSON opens this"), ("who", "who"), ("states", "states")], "p-wanc-x"))


# ---------------------------------------------------------------- a project > Skills
def skills_calm():
    ticks = lambda n: f'<span class="skt" role="img" aria-label="{n} steps">' + "<i></i>" * n + "</span>" if n else '<small>no steps</small>'
    row = lambda n, what, steps, by, on=False: f'<li><a class="skl{" skl--on" if on else ""}" href="#"{" aria-current=true" if on else ""}><span><b>{n}</b><small>{what}</small></span>{ticks(steps)}<span class="skl-b">{by}</span></a></li>'
    look = wcard("Needs a look", lines_act([(mark("fix"), "triage names its steps wrong<small>Line 9: a step has a name and no id. It still runs, and shows no steps.</small>", btn("Open line 9", "")), (mark("fix"), "pi skips changelog<small>Its first lines can&#39;t be read, or say nothing about what it does.</small>", btn("Open it", ""))]), id_="p-wskc-look")
    all_ = wcard("What pi can do in web", '<ul class="skls">' + row("frontend-fix", "Fix a frontend bug and open a pull request", 5, "Fix frontend issues", True) + row("playwright-check", "Run the browser tests", 3, "a step of frontend-fix") + row("screenshot-diff", "Compare two pictures of a page", 0, "a step of frontend-fix") +
                 row("release-notes", "Write the release notes", 4, "nothing yet") + row("lint-fix", "Repair what the linter finds", 0, "Nightly lint") + row("house-review", "Check the rules of the house", 2, "Weekly house audit") + "</ul>", id_="p-wskc-list")
    st = lambda k, t, w="": f'<li><i class="st-i">{ic(k, "ic ic--sm")}</i><span><b>{t}</b>{f"<small>{w}</small>" if w else ""}</span></li>'
    one = wcard("frontend-fix", '<ol class="nt-s">' + st("eye", "Read the issue and the code") + st("rerun", "Reproduce it in a browser") + st("edit", "Change the code") + st("done", "Run the browser tests", "with playwright-check") + st("pr", "Open the pull request", "with screenshot-diff") + "</ol>" +
                sets([("Started by", "Fix frontend issues", 1), ("pi may start it itself", "yes", 0), ("Changed", "Sunday, by sam", 0)]), id_="p-wskc-one", end='<a class="link" href="#">Its file</a>')
    rest = ways("p-wskc-rest", [("folder", "Where each one lives", "web, the machines, a package"), ("eye", "Where its steps show", "a task, a run, the map"), ("info", "What steps cannot do", "")])
    return calm("web", "Skills of web", "", look + f'<div class="nt"><div class="nt-l">{all_}</div><div class="nt-l">{one}</div></div>' + rest, crumbs=("Projects", "web"), here="Skills", tabs=views(PROJECT_TABS, "Skills", "Project views"),
                below=below("WorkSkills", "p-wsk-", [("skill", "file", "Its file opens this"), ("list", "lives", "Where each one lives, opened"), ("bad", "bad"), ("where", "steps", "Where its steps show, opened")], "p-wskc-"))


# ---------------------------------------------------------------- Projects > Timeline
T0, T1, NOW9 = 0, 56, 9.65  # days from 30 Nov
WEEKS9 = ["30 Nov", "7 Dec", "14 Dec", "21 Dec", "28 Dec", "4 Jan", "11 Jan", "18 Jan"]
#      project, [(title, from, now or None, until, kind, what stands behind it, on the way to a goal)], more
TL = [("api", [("Export limit", 0, 1, 12, "you", "needs you", 1), ("Rate limit docs page", 12, 0, 17, "hold", "after Export limit", 1), ("Clear error for expired keys", 7.5, 1, 10.6, "work", "", 0), ("Export filters", 4, 1, 11, "work", "in review", 0)], 3),
      ("web", [("Finish the browser tests", 1, 1, 11.5, "you", "needs you", 0), ("New checkout tests", 11.5, 0, 16, "hold", "after the browser tests", 0)], 3),
      ("billing", [("Usage metering", 3, 1, 12, "work", "", 1), ("Exports page for the launch", 21, 0, 40, "plan", "after the docs page", 1)], 4),
      ("docs", [("Move the changelog", 5, 1, 11, "you", "needs you", 0), ("Document export filters", 14, 0, 17.5, "plan", "", 0)], 1)]


# the goal of each task on the Timeline. What is not here has none (#1723)
FOR = {"Export limit": "exports", "Rate limit docs page": "exports", "Clear error for expired keys": "exports", "Export filters": "exports", "Usage metering": "invoices", "Exports page for the launch": "launch", "Document export filters": "answers"}


def goal_says(t):
    """What stands behind a task's bar with the mouse on it: its goal and the goal's day."""
    g = FOR.get(t)
    return f"{NAME[g]}, {ENDS[g][1]}" if g else "no goal"


def timeline_calm():
    pc = lambda d: (d - T0) / (T1 - T0) * 100
    def bar(a, now, b, k, w, goal, says):
        g = " tl9-b--g" if goal else ""
        done = f'<rect class="tl9-b tl9-b--{k}{g}" x="{pc(a):.2f}%" y="5" width="{pc(NOW9) - pc(a):.2f}%" height="16" rx="5"/>' if now else ""
        rest_ = f'<rect class="tl9-b tl9-b--to tl9-b--{k}t{g}" x="{pc(NOW9 if now else a):.2f}%" y="5" width="{pc(b) - pc(NOW9 if now else a):.2f}%" height="16" rx="5"/>'
        late = pc(b) > 60  # no room behind it on a phone, so its words stand before it
        text = lambda c, t: f'<text class="tl9-t{c}" x="{pc(a if late else b):.2f}%" dx="{-9 if late else 9}" y="17"{" text-anchor=end" if late else ""}>{t}</text>'
        return done + rest_ + (text(" tl9-w" + (" tl9-t--you" if k == "you" else ""), w) if w else "") + text(" tl9-f", says)
    grid = "".join(f'<line x1="{i * 12.5}%" x2="{i * 12.5}%" y1="0" y2="100%"/>' for i in range(8)) + f'<line class="tl9-now" x1="{pc(NOW9):.2f}%" x2="{pc(NOW9):.2f}%" y1="0" y2="100%"/>'
    def chart(on=""):
        row = lambda t, a, now, b, k, w, g: f'<li class="{stays(FOR.get(t), True)}{" is-on" if on == t else ""}"><a class="{of_goal(FOR.get(t))}" href="#"><span>{t}</span><svg height="26" width="100%" role="img" aria-label="{t}: {w or "planned"}, for {goal_says(t)}">{bar(a, now, b, k, w, g, goal_says(t))}</svg></a></li>'
        goal = lambda n, d, w, g: f'<li class="tl9-goal {stays(g)}"><a class="{of_goal(g)}" href="#"><span>{n}</span><svg height="26" width="100%" role="img" aria-label="{n}: {w}"><svg x="{pc(d):.2f}%" overflow="visible"><path d="M0 5l8 8-8 8-8-8z"/></svg><text class="tl9-t" x="{pc(d):.2f}%" dx="14" y="17">{w}</text></svg></a></li>'
        ended_ = lambda n, d, w, g: f'<li class="tl9-goal {stays(g)}"><a class="{of_goal(g)}" href="#"><span>{n}</span><svg height="26" width="100%" role="img" aria-label="{n}: {w}"><svg x="{pc(d):.2f}%" overflow="visible"><circle class="tl9-ok" cy="13" r="8"/><path class="tl9-okp" d="M-3.6 13.2l2.4 2.5 4.8-5.2"/></svg><text class="tl9-t" x="{pc(d):.2f}%" dx="14" y="17">{w}</text></svg></a></li>'
        groups = "".join(f'<section class="tl9-p"><h3>{ptag(p)}<a class="cl-more" href="#">{more} more</a></h3><ul>{"".join(row(*r) for r in rows)}</ul></section>' for p, rows, more in TL)
        return (f'<div class="tl9 gof{f" gof--{NO.get(FOR.get(on), 0)}" if on else ""}"><p class="tl9-x"><span></span><span>{"".join(f"<i>{w}</i>" for w in WEEKS9)}</span></p><div class="tl9-in"><svg class="tl9-grid" aria-hidden="true">{grid}</svg><section class="tl9-p"><h3>Goals</h3><ul>{goal("Exports are stable", 39, "8 Jan", "exports")}{goal("Billing launch", 46, "15 Jan", "launch")}{ended_("The API is safe to build on", 7, "completed, proven from 14 Dec", "safe")}</ul></section>{groups}</div></div>'
                '<p class="sl-k"><span><i class="tl9-k tl9-k--you"></i>needs you</span><span><i class="tl9-k tl9-k--work"></i>at work</span><span><i class="tl9-k tl9-k--hold"></i>waits for another</span><span><i class="tl9-k tl9-k--plan"></i>planned</span><span><i class="tl9-k tl9-k--g"></i>on the way to a goal</span></p>')
    over = wcard("With the mouse on a task, its goal stands beside its bar", chart("Usage metering"), id_="p-wtlc-over", sub="the goals it counts toward stay, the rest steps back")
    ch = wcard("Every project", chart(), id_="p-wtlc-chart", end=seg_(["2 weeks", "To the last goal"], 1, "How far"))
    held = wcard("Your answer moves these", '<ul class="cl cl--say" data-ask>' + "".join(f'<li><a href="#">{mark(ASKS[k][0])}<span>{ASKS[k][3]}<small>{w}</small></span>{ptag(ASKS[k][1])}</a></li>' for k, w in [("export", "holds up 2 tasks and Billing launch"), ("raise", "holds up New checkout tests"), ("site", "holds up nothing else")]) + "</ul>", id_="p-wtlc-you")
    slack = wcard("Will the goals make it?", lines([(sm("flag"), "Exports are stable", "2 days to spare", ""), (sm("flag"), "Billing launch", "7 days to spare", ""), (gmark("done"), "The API is safe to build on", "completed 7 Dec", "")]) + note("Each day that Export limit waits takes one from the first two."), id_="p-wtlc-goals")
    rest = ways("p-wtlc-rest", [("chain", "Every link between tasks", "from the issues, and from the roadmaps"), ("layers", "The list Launch, in time", "2 tasks"), ("done", "Done in 14 days", "2"), ("folder", "One project alone", "api, web, billing, docs, ops")])
    return calm("Projects", "Timeline", "", ch + f'<div class="nt nt--even"><div class="nt-l">{held}</div><div class="nt-l">{slack}</div></div>' + rest, crumbs=("Projects",), tabs=views(["Projects", "Timeline", "Lists"], "Timeline", "Projects views"),
                below=over + below("WorkTimeline", "p-wtl-", [("chart", "links", "Every link between tasks, opened"), ("path", "path"), ("parked", "with"), ("blocked", "blocked")], "p-wtlc-"))


# ---------------------------------------------------------------- Projects > Lists
def lists_calm():
    card = lambda t, p, m="": f'<li><a href="#"><b>{t}</b><span>{ptag(p)}{m}</span></a><button class="roundbtn" type="button" aria-label="Move {t}">{ic("more", "ic ic--sm")}</button></li>'
    lane = lambda n, c, rows: f'<section class="ll-c"><h3>{n}<small>{c}</small></h3><ul>{"".join(card(*r) for r in rows)}</ul></section>'
    board_ = wcard("Launch", '<div class="ll">' + lane("Now", "3 of 4", [("Export limit", "api", mark("ask")), ("Filter controls for exports", "web"), ("Usage metering", "billing")]) + lane("Next", "2", [("Refund events in exports", "api"), ("Empty state for a new account", "web")]) + lane("Later", "1", [("Exports page for the launch", "billing")]) +
                   lane("Not planned", "1", [("Pages of the old API", "docs")]) + "</div>", id_="p-wlc-board", end=seg_(["Launch", "Q1 reliability"], 0, "Which list"))
    back = btn("Undo", "ghost", "rerun")
    changed = wcard("What changed", lines_act([(sm("flag"), "Usage metering, into Now<small>by billing&#39;s roadmap, 08:10</small>", back), (sm("flag"), "Empty state for a new account, into Next<small>by sam, yesterday</small>", back)]), id_="p-wlc-changed")
    who = wcard("Who may move its tasks", '<ul class="setl">' + swrow("The projects&#39; own automations", "what you moved stays for 7 days") + "</ul>" + sets([("In Now at once", "4", 1), ("Projects", "api, web, billing", 1)]), id_="p-wlc-who", end='<a class="link" href="#">Change</a>')
    rest = ways("p-wlc-rest", [("plus", "Not on the list", "9 tasks of these projects"), ("info", "About this list", "its file, and Delete")])
    return calm("Projects", "Lists", "One plan over several projects.", board_ + f'<div class="nt nt--even"><div class="nt-l">{changed}</div><div class="nt-l">{who}</div></div>' + rest, crumbs=("Projects",), tabs=views(["Projects", "Timeline", "Lists"], "Lists", "Projects views"), end=btn("Add a list", "", "plus", sm=False),
                below=below("WorkLists", "p-wl-", [("lists", "all", "Every list"), ("who", "whoall", "Change opens this")], "p-wlc-"))


# ---------------------------------------------------------------- a project > Roadmap > one item
def item_calm():
    boxes = lambda n, on=-1: "".join(f'<i class="{"rli-on" if i == on else ""}"></i>' for i in range(n))
    lane = lambda n, w, k, on=-1: f'<li{" class=rli-me" if on >= 0 else ""}><b>{n}</b><span>{boxes(k, on)}</span><small>{w}</small></li>'
    where = wcard("Where it stands", '<ol class="rli">' + lane("Now", "5 of 5, full", 5) + lane("Next", "second of 6", 6, 1) + lane("Later", "2", 2) + "</ol>" + '<p class="kn-w"><b>Why there:</b> a run failed on a 429, and the launch needs exports.</p>' + acts(btn("Move", "", "steer"), btn("Pin here", "", "flag"), btn("Start it", "", "play")), id_="p-wric-where")
    n = lambda t, w, me=False: f'<li{" class=chn-me" if me else ""}><a href="#"><b>{t}</b><small>{w}</small></a></li>'
    chain_ = wcard("What it waits for, and what waits for it", '<ol class="chn">' + n("Cursor pagination", "not started") + n("Retry exports on HTTP 429", "this one", True) + n("Exports page for the launch", "in billing") + "</ol>", id_="p-wric-chain", end='<a class="link" href="#">Timeline</a>')
    cost = wcard("What it may take", '<p class="sp-n"><span><b>2 days</b> of work</span><span><b>$0.60 to $1.50</b></span></p>' + note("As 11 tasks like it, closed in 90 days. It starts by itself when Now has room."), id_="p-wric-cost")
    parts = wcard("A part of Exports for the launch", '<p class="ptd" role="img" aria-label="4 of 7 parts done">' + "".join(f'<i class="{"on" if i < 4 else ""}"></i>' for i in range(7)) + "<b>4 of 7 done</b></p>" + lines([(OKM, "Back off in the exporter", "merged 3 Dec", ""), (gmark("line"), "Handle 429 in the JS client", "not on this roadmap", "")]), id_="p-wric-parts")
    way_ = wcard("What happened", story_([("06:12", "flag", "From Later to Next", "By api&#39;s roadmap, after a run failed on a 429."), ("1 Dec", "minus", "Into Now, and it did not fit", "Now was full."), ("28 Nov", "plus", "ops put it in Later", "")]), id_="p-wric-way")
    rest = ways("p-wric-rest", [("plus", "Not on the roadmap", "2 tasks of api"), ("rerun", "The update that moved it", "today 06:00"), ("info", "Where its parts are read", "the issues on GitHub")])
    return calm("api", "Retry exports on HTTP 429", f'{ptag("api")} on the roadmap', where + chain_ + f'<div class="nt nt--even"><div class="nt-l">{cost}{parts}</div><div class="nt-l">{way_}</div></div>' + rest, crumbs=("Projects", "api", "Roadmap"), end=btn("Open the task", "", "chev-r", sm=False), tabs=views(PROJECT_TABS, "Roadmap", "Project views"),
                below=below("WorkRoadmapItem", "p-wri-", [("off", "off", "Not on the roadmap, opened"), ("parts", "read", "Where its parts are read, opened"), ("item", "asis", "Where it stands, in words")], "p-wric-"))


# ---------------------------------------------------------------- a project > Roadmap > an update
def update_calm():
    you = wcard("Needs you", ask_first(k="refund"), id_="p-wruc-you")
    mv = lambda ok, t, a, b, why: f'<li class="mv--{"ok" if ok else "no"}"><a href="#">{OKM if ok else sm("minus")}<span class="mv-t"><b>{t}</b><small>{why}</small></span><span class="mv-w"><i>{a}</i>{ic("chev-r", "ic ic--sm")}<i class="mv-to">{b}</i></span></a></li>'
    did = wcard("What it changed", '<ul class="mvs">' + mv(1, "Retry exports on HTTP 429", "Later", "Next", "a run failed on a 429, and the launch needs exports") + mv(1, "Refund events in exports", "Later", "Next", "billing&#39;s metering needs them") + mv(0, "The SOAP adapter", "Later", "out", "not done: it would be the fourth move, and 3 is the most") + "</ul>", id_="p-wruc-did", sub="2 of 3 done")
    ck = lambda t, w: f'<li class="ck--ok"><i>{ic("done", "ic ic--sm")}</i><span><b>{t}</b><small>{w}</small></span></li>'
    checked = wcard("Checked before it moved anything", '<ul class="ck">' + ck("Each task exists and is open", "") + ck("Inside its limits", "3 moves, and $0.31 of $0.40") + ck("Nothing into Now without a person", "") + "</ul>", id_="p-wruc-ck", sub="by pi-dispatch, not by a model")
    read = wcard("What it read", say_l([("flag", "The goals and the roadmap", "9 tasks and 1 goal"), ("issue", "14 tasks and where they stand", ""), ("chain", "What waits for what", "2 links on GitHub")]), id_="p-wruc-read")
    rest = ways("p-wruc-rest", [("rerun", "Update now", "$0.40 at most"), ("config", "What it may change alone", "Next and Later, 3 moves"), ("issue", "The issue it writes the plan in", "written at 06:02")])
    return calm("api", "What the update of 06:00 did", f'{ptag("api")} It paid $0.31.', you + did + f'<div class="nt nt--even"><div class="nt-l">{checked}</div><div class="nt-l">{read}</div></div>' + rest, crumbs=("Projects", "api", "Roadmap"), here="06:00", end=btn("Open the roadmap", "", "flag", sm=False),
                below=below("WorkRoadmapRun", "p-wru-", [("states", "states", "The roadmap in its other states")], "p-wruc-"))


# ---------------------------------------------------------------- a project > one of its views
def view_calm():
    li = lambda m, t, p, w, c, a: f'<li><a href="#">{m}<span class="rn-t"><b>{t}</b><small>{w}</small></span><span class="rn-c">{ptag(p)}</span><span class="vwx-c">{c}</span><span class="rn-a">{a}</span></a></li>'
    rows = (li(gmark("you"), "Filter controls for exports", "web", "needs you", "9 of 9 checks", "3h") + li(gmark("work"), "Export filters", "api", "in review", "3 of 3 checks", "1h") + li(gmark("work"), "Date format for exports", "web", "at work", "", "14m") +
            li(gmark("work"), "Usage metering", "billing", "at work", "", "9m") + li(gmark("line"), "Document export filters", "docs", "in line", "", "2m"))
    main_ = wcard("Exports migration", f'<ul class="rn vwx">{rows}</ul><a class="cl-more" href="#">All of them, on Tasks: 18 more</a>', id_="p-wvc-view", sub="the tasks of one automation, the oldest first", end=btn("Change", "", "edit"))
    sk = {"table": '<rect x="8" y="10" width="104" height="8"/><rect x="8" y="24" width="104" height="4"/><rect x="8" y="34" width="104" height="4"/><rect x="8" y="44" width="104" height="4"/>',
          "board": "".join(f'<rect x="{8 + i * 27}" y="10" width="22" height="{[40, 26, 34, 14][i]}"/>' for i in range(4)), "matrix": "".join(f'<rect x="{8 + c * 21}" y="{10 + r * 14}" width="17" height="10"/>' for r in range(3) for c in range(5)),
          "time": '<rect x="8" y="12" width="46" height="7"/><rect x="34" y="26" width="52" height="7"/><rect x="66" y="40" width="46" height="7"/>', "page": '<rect x="8" y="10" width="50" height="38"/><rect x="66" y="10" width="46" height="16"/><rect x="66" y="32" width="46" height="16"/>'}
    v = lambda k, n, by, on=False: f'<li><a class="vws{" vws--on" if on else ""}" href="#"{" aria-current=true" if on else ""}><svg viewBox="0 0 120 58" aria-hidden="true">{sk[k]}</svg><b>{n}</b><small>{by}</small></a></li>'
    all_ = wcard("Views of api", '<ul class="vwl">' + v("board", "The board", "built in") + v("table", "Exports migration", "by sam", True) + v("matrix", "Which part lags", "drawn by pi") + v("page", "Dependency upgrade", "a page of upgrader") + v("time", "The way to the launch", "drawn by pi") + "</ul>", id_="p-wvc-all", end='<a class="link" href="#">All 7</a>')
    ask_ = wcard("pi proposes 3 views", lines_act([(sm("layers"), "What billing still needs<small>a table of tasks by repository, 2h ago</small>", btn("Look at it", "")), (sm("layers"), "Which part lags<small>it would replace the one you have</small>", btn("Look at it", "")), (sm("layers"), "Dependency upgrade<small>a page of its own, with numbers of tasks</small>", btn("Look at it", ""))]), id_="p-wvc-new", sub="they show nothing until you take one")
    rest = ways("p-wvc-rest", [("flag", "Open the project with it", "now it opens with the Overview"), ("git", "Views from the repository", "1, and 1 that can&#39;t be read"), ("bolt", "Support desk", "a page triage writes"), ("cancel", "Delete this view", "with Undo")])
    return calm("api", "Exports migration", f'{ptag("api")} a view by sam', main_ + all_ + ask_ + rest, crumbs=("Projects", "api"), tabs=views(PROJECT_TABS, "Exports migration", "Project views"), end=btn("New view", "", "plus", sm=False),
                below=below("WorkViews", "p-wv-", [("form", "form", "New view opens this"), ("shape", "shape", "Change opens this"), ("proposed", "prop", "Look at it opens this"), ("adopt", "adopt", "Look at it opens this, for a page"), ("custom", "custom"), ("matrix", "matrix"), ("timeline", "time"), ("board", "board"), ("counts", "counts"), ("resident", "desk"), ("all", "list", "All 7 opens this"), ("repository", "repo", "Views from the repository, opened"), ("states", "states")], "p-wvc-"))


# ---------------------------------------------------------------- Spend > Capacity
import random
CAP = [("mini1", 4, .38, 11), ("build3", 3, .52, 21), ("mini2", 2, .33, 6)]


def cap_row(name, slots, busy, full, seed):
    """Seven days in 42 bars of four hours: the jobs at once against its slots. The mean of the bars is the share that is written beside it."""
    r = random.Random(seed)
    day = [.15, .1, .55, .95, .8, .35]
    v = [max(.02, min(1, day[i % 6] * (.55 if i // 6 in (2, 3) else 1.1) + r.uniform(-.1, .1))) for i in range(42)]
    for _ in range(40):
        k = busy / (sum(v) / 42)
        v = [min(1, x * k) for x in v]
    assert abs(sum(v) / 42 - busy) < .005
    gone = range(9, 12) if name == "build3" else ()
    top = sorted((i for i in range(42) if i not in gone), key=lambda i: -v[i])[:round(full / 100 * 42)]  # the hours in which every slot was in use for a part
    bars_ = "".join(f'<rect class="{"cp-no" if i in gone else "cp-b" + (" cp-b--f" if i in top else "")}" x="{i / 42 * 100 + .25:.2f}%" width="{100 / 42 - .5:.2f}%" y="{0 if i in gone else 44 - x * 44:.1f}" height="{44 if i in gone else x * 44:.1f}" rx="2"/>' for i, x in enumerate(v))
    return f'<li><a href="#"><span><b>{name}</b><small>{slots} slots</small></span><svg height="46" width="100%" role="img" aria-label="{name}: {busy:.0%} in use over 7 days"><line x1="0" x2="100%" y1=".75" y2=".75"/>{bars_}</svg><span class="cp-r"><b>{busy:.0%}</b><small>full {full}% of the time</small></span></a></li>'


def capacity_calm():
    assert sum(c[1] for c in CAP) == 9 and round(sum(c[1] * c[2] for c in CAP) / 9, 2) == .42
    top_ = wcard("There is room", '<p class="pg-say">42% of your slots were in use. All 9 were full once, on Tuesday at 14:00.</p><p class="sp-n"><span><b>40s</b> or less to start, for half the jobs</span><span><b>6m</b> or less, for 19 in 20</span><span><b>412</b> runs</span></p>', id_="p-wcpc-top", sub="7 days")
    each = wcard("Each machine", '<ul class="cp">' + "".join(cap_row(*c, i + 3) for i, c in enumerate(CAP)) + '</ul><p class="hx cp-x"><span>7 days ago</span><span>now</span></p><p class="sl-k"><span><i class="cp-k1"></i>jobs at once</span><span><i class="cp-k2"></i>every slot in use, for a part of it</span><span><i class="cp-k3"></i>no data</span></p>', id_="p-wcpc-each", end='<a class="link" href="#">In numbers</a>')
    size = wcard("Jobs keep more than they use", meterrow("CPU kept", "on mini1", 6 / 8, "6", "8 cores", hold=None) + meterrow("CPU used", "", 1.4 / 8, "1.4", "8 cores", hold=None) + meterrow("Memory kept", "", 7 / 16, "7", "16 GiB", hold=None) + note("What one job keeps, no other job can use."), id_="p-wcpc-size", end='<a class="link" href="#">Change what a job gets</a>')
    who = wcard("Who used it", '<ul class="hb">' + "".join(f'<li>{ptag(p)}<svg height="14" aria-hidden="true"><rect width="{n / 58 * 100:.1f}%" height="14" rx="4"/></svg><b>{n}%</b></li>' for p, n in [("api", 58), ("web", 30), ("billing", 12)]) + "</ul>", id_="p-wcpc-who", sub="hours of work")
    rest = ways("p-wcpc-rest", [("info", "What it counts", "412 runs, and 9 that never started"), ("eye", "How to read the chart", ""), ("rerun", "triage keeps 1 GiB", "on mini2, all day")])
    return calm("Spend", "Capacity", "", RANGE() + top_ + each + f'<div class="nt nt--even"><div class="nt-l">{size}</div><div class="nt-l">{who}</div></div>' + rest, crumbs=("System", "Spend"), tabs=views(SPEND_TABS, "Capacity", "Spend views"),
                below=part("WorkSpendCapacity", "p-wsv-capacity", "p-wcpc-sum", "In numbers opens this") + below("WorkSpendCapacity", "p-cap-", [("hosts", "hosts"), ("coverage", "count", "What it counts, opened"), ("key", "key", "How to read the chart, opened"), ("states", "states")], "p-wcpc-"))


OK_CSS = """
.tl9-ok { fill: var(--ok-tint); stroke: var(--ok); stroke-width: 1.6; } .tl9-goal .tl9-okp { fill: none; stroke: var(--ok-ink); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.tl9-f { display: none; } .tl9 li:is(:has(> a:hover), :has(> a:focus-visible), .is-on) .tl9-f { display: inline; fill: var(--ink); font-weight: 650; } .tl9 li:is(:has(> a:hover), :has(> a:focus-visible), .is-on) .tl9-w { display: none; }
"""   # WorkTimelineCalm alone
CSS39 = """
.anw-t.anw-t { width: 100%; font-size: 17px; line-height: 25px; } #p-wanc-save { position: sticky; top: 18px; } #p-wanc-does .sp { margin-top: 4px; }
.skls, .ll ul, .rli, .chn, .mvs, .vwl, .cp, .tl9 ul { margin: 0; padding: 0; list-style: none; } .skl { display: grid; grid-template-columns: minmax(0, 1fr) 84px 156px; gap: 18px; align-items: center; margin: 0 -14px; padding: 12px 14px; border-radius: 14px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .skl:hover { background: var(--surface-2); } .skl--on.skl--on { background: var(--running-tint); } .skl b { font-size: 15px; line-height: 21px; } .skl span > small { display: block; } .skl small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .skl-b { color: var(--ink-muted); text-align: right; } .skt { display: flex; gap: 4px; } .skt i { width: 9px; height: 9px; border-radius: 50%; background: var(--running); }
#p-wskc-one .sets { grid-template-columns: minmax(0, 1fr); margin-top: 8px; } #p-wanc-set .sets { grid-template-columns: minmax(0, 1fr); }
.tl9-x, .tl9 li a { display: grid; grid-template-columns: 212px minmax(0, 1fr); gap: 16px; align-items: center; } .tl9-x { margin: 0 0 8px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .tl9-x span:last-child { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); } .tl9-x i { font-style: normal; white-space: nowrap; }
.tl9-in { position: relative; } .tl9-grid { position: absolute; inset: 0 0 0 228px; width: calc(100% - 228px); height: 100%; } .tl9-grid line { stroke: var(--line); } .tl9-grid .tl9-now { stroke: var(--ink); stroke-width: 1.5; } .tl9-p { position: relative; padding: 8px 0; } .tl9-p + .tl9-p { border-top: 1px solid var(--line); } .tl9-p h3 { display: flex; align-items: center; gap: 12px; margin: 0; font-size: 13.5px; line-height: 24px; } .tl9-p h3 .cl-more { margin: 0; font-size: 13px; font-weight: 450; }
.tl9 li a { padding: 1px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; } .tl9 li a:hover > span { text-decoration: underline; } .tl9 li svg { display: block; overflow: visible; } .tl9-goal { font-weight: 650; } .tl9-goal path { fill: var(--ink); } .tl9-t { fill: var(--ink-muted); font-size: 13px; font-weight: 450; stroke: var(--surface); stroke-width: 4; paint-order: stroke; } .tl9-t--you { fill: var(--parked-ink); font-weight: 650; }
.tl9-b--you { fill: var(--parked); } .tl9-b--work { fill: var(--running); } .tl9-b--to { fill: var(--surface); stroke: var(--line-strong); stroke-dasharray: 4 3; } .tl9-b--yout { fill: var(--parked-tint); stroke: var(--parked); } .tl9-b--workt, .tl9-b--plant { fill: var(--running-tint); stroke: var(--running); } .tl9-b--holdt { fill: var(--attention-tint); stroke: var(--attention); } .tl9-b--g { stroke: var(--ink); stroke-width: 2; stroke-dasharray: none; }
.tl9-k.tl9-k { width: 20px; height: 10px; border-radius: 4px; } .tl9-k--you { background: var(--parked); } .tl9-k--work { background: var(--running); } .tl9-k--hold { background: var(--attention-tint); box-shadow: inset 0 0 0 1px var(--attention); } .tl9-k--plan { background: var(--running-tint); box-shadow: inset 0 0 0 1px var(--running); } .tl9-k--g { box-shadow: inset 0 0 0 2px var(--ink); }
.ll { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; } .ll-c { padding: 12px; border-radius: 18px; background: var(--surface-2); } .ll-c h3 { display: flex; justify-content: space-between; margin: 0 4px 10px; font-size: 14px; line-height: 20px; } .ll-c h3 small { color: var(--ink-muted); font-weight: 450; font-size: 13px; } .ll-c ul { display: grid; gap: 8px; } .ll-c li { display: flex; align-items: flex-start; gap: 4px; padding: 11px 8px 11px 13px; border-radius: 14px; background: var(--surface); } .ll-c a { display: grid; flex: 1; gap: 7px; min-width: 0; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .ll-c a > span { display: flex; align-items: center; gap: 8px; } .ll-c a b { font-weight: 600; }
.rli { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; } .rli li { display: grid; gap: 9px; padding: 14px 16px; border-radius: 16px; background: var(--surface-2); font-size: 14.5px; line-height: 20px; } .rli span { display: flex; gap: 6px; } .rli i { flex: 0 1 34px; height: 14px; border-radius: 5px; background: var(--line-strong); } .rli .rli-on { background: var(--ink); } .rli small { color: var(--ink-muted); font-size: 13px; } .rli .rli-me { box-shadow: inset 0 0 0 2px var(--ink); background: none; } #p-wric-where .kn-w { margin: 16px 0 0; }
.chn { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 44px; } .chn li { position: relative; } .chn a { display: block; height: 100%; padding: 12px 16px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink); text-decoration: none; } .chn b { display: block; font-size: 14.5px; line-height: 20px; } .chn small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .chn .chn-me a { background: var(--ink); color: var(--surface); } .chn .chn-me small { color: inherit; opacity: .8; } .chn li + li::before { content: ""; position: absolute; left: -36px; top: 50%; width: 26px; border-top: 2px solid var(--line-strong); } .chn li + li::after { content: ""; position: absolute; left: -16px; top: calc(50% - 4px); width: 8px; height: 8px; border: solid var(--line-strong); border-width: 2px 2px 0 0; transform: rotate(45deg); }
.ptd { display: flex; align-items: center; gap: 5px; margin: 0 0 10px; font-size: 14px; } .ptd i { width: 26px; height: 10px; border-radius: 4px; background: var(--surface-3); } .ptd .on { background: var(--ok); } .ptd b { margin-left: 8px; font-weight: 600; }
.mvs li + li { border-top: 1px solid var(--line); } .mvs a { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 0; color: var(--ink); text-decoration: none; } .mvs a > .ic { justify-self: center; color: var(--ink-muted); } .mv-t b { display: block; font-size: 14.5px; line-height: 20px; } .mv-t small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .mv-w { display: flex; align-items: center; gap: 8px; color: var(--ink-muted); } .mv-w i { padding: 4px 12px; border-radius: 999px; background: var(--surface-2); font-style: normal; font-size: 13.5px; line-height: 19px; } .mv--ok .mv-to { background: var(--ok-tint); color: var(--ok-ink); font-weight: 650; } .mv--no .mv-w { text-decoration: line-through; }
.vwx a.vwx a, .vwx a { grid-template-columns: 24px minmax(0, 1fr) 84px 110px 44px; } .vwx-c { color: var(--ink-muted); font-size: 13.5px; } .vwl { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; } .vws { display: grid; gap: 1px; height: 100%; padding: 12px; border-radius: 16px; background: var(--surface-2); color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; align-content: start; } .vws svg { display: block; width: 100%; margin-bottom: 9px; border-radius: 10px; background: var(--surface); } .vws rect { fill: var(--line-strong); rx: 2px; } .vws small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .vws--on { box-shadow: inset 0 0 0 2px var(--ink); }
.cp a { display: grid; grid-template-columns: 82px minmax(0, 1fr) 140px; gap: 18px; align-items: center; padding: 9px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .cp small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .cp svg { display: block; } .cp line { stroke: var(--line-strong); stroke-dasharray: 4 4; } .cp-b { fill: var(--running); } .cp-b--f { fill: var(--ink); } .cp-no { fill: var(--surface-3); } .cp-r { text-align: right; } .cp-x.cp-x { margin: 4px 158px 12px 100px; } .cp-k1 { background: var(--running); } .cp-k2 { background: var(--ink); } .cp-k3 { background: var(--surface-3); }
@media (max-width: 760px) { #p-wanc-save { position: static; } .skl { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; } .skl-b { display: none; }
  .tl9-x { grid-template-columns: minmax(0, 1fr); } .tl9-x > span:first-child, .tl9-x i:nth-child(even) { display: none; } .tl9-x span:last-child { grid-template-columns: repeat(4, minmax(0, 1fr)); } .tl9 li a { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 3px 0; } .tl9 li a > span { justify-self: start; padding-right: 8px; background: var(--surface); } .tl9-grid { inset: 0; width: 100%; }
  .ll { grid-template-columns: minmax(0, 1fr); } .rli { gap: 8px; } .rli li { padding: 11px 12px; } .rli span { gap: 3px; } .chn { grid-template-columns: minmax(0, 1fr); gap: 26px; } .chn li + li::before { left: 24px; top: -20px; width: 0; height: 14px; border-top: 0; border-left: 2px solid var(--line-strong); } .chn li + li::after { left: 21px; top: -15px; transform: rotate(135deg); } .ptd i { width: 18px; }
  .mvs a { grid-template-columns: 24px minmax(0, 1fr); } .mv-w { grid-column: 2; } .vwx a { grid-template-columns: 24px minmax(0, 1fr) auto; } .vwx .rn-c, .vwx .vwx-c { display: none; } .vwl { grid-template-columns: repeat(2, minmax(0, 1fr)); } .cp a { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; } .cp svg { grid-column: 1 / -1; grid-row: 2; } .cp-x.cp-x { margin: 4px 0 12px; } }
"""
CSS_ALL39 = CSS_ALL38 + CSS39
CARDS39 = [("WorkAutomationNewCalm", 16000, 1440, "New automation, calm: a sentence, what it will do, and what happens when you save it", "New automation, calm", newauto_calm),
           ("WorkSkillsCalm", 4200, 1440, "A project's Skills, calm: what pi can do there, and one of them step by step", "Skills, calm", skills_calm),
           ("WorkTimelineCalm", 4200, 1440, "Projects > Timeline, calm: every project in time, and what your answer moves", "Timeline, calm", timeline_calm),
           ("WorkListsCalm", 2600, 1440, "Projects > Lists, calm: one plan over several projects", "Lists, calm", lists_calm),
           ("WorkRoadmapItemCalm", 3400, 1440, "One item of a roadmap, calm: where it stands, what it waits for, and what it may take", "A roadmap item, calm", item_calm),
           ("WorkRoadmapRunCalm", 2800, 1440, "An update of a roadmap, calm: what it asks you, what it changed, and what was checked", "A roadmap update, calm", update_calm),
           ("WorkViewsCalm", 12000, 1440, "A view a project made, calm: what it shows, and the other views", "A project's view, calm", view_calm),
           ("WorkSpendCapacityCalm", 4600, 1440, "Spend > Capacity, calm: is there room, and who used it", "Capacity, calm", capacity_calm)]
END9 = "\n- **Its other states** stand under the page on this card, never on it."
NEW_BUILT = ("**Built (#1710), by the rules of #1675**, at `/automation/triggers/new`. It took that half of the card of #1359. "
             "Where the console differs: it has a line for each setting that a new one can have, and a last line says that every other one is on its Edit tab once it is saved; the sentence the Assistant drafted stays as it was when a line is changed; "
             "watching, learning and After a merge are a form of their own on the same address.")

GUIDES39 = lambda: {
    'WorkAutomationNewCalm': rd('New automation, calm: what should start pi, what should it do, and is that what you meant?',
       "- **One sentence** leads. pi fills in the rest from it. Change a line, and the sentence follows.\n- **What it will do** is drawn in four steps, so a person sees in one look whether pi understood.\n- **Its settings**: nine lines with their value, and Change behind each. The other settings are behind All 44, on the same tab that an automation has later.\n- **When you save it** stays in sight at the right: what happens, in four steps, with Save under them. A label starts it in every repository, and that stands there, since people miss it.\n- **Or start it another way**: a schedule, a phrase, always on, watching, learning, or JSON." + END9,
       panels_of('WorkAutomationNewCalm'), "The triggers file, the skills a job can find, and each machine's last doctor run (#1359).",
       'It showed the change as lines of a file, with row 14 and field names, before it said what would happen.' + '\n\n' + BOUND, NEW_BUILT),
    'WorkSkillsCalm': rd("A project's Skills, calm: what can pi do here, and what is broken?",
       "- **Needs a look** leads: a skill that pi skips, and one whose steps can't be read, each with the button that opens the line.\n- **What pi can do in web**: each skill with what it does in words, a dot for each step, and what starts it.\n- **One skill, step by step**, beside the list. The file it comes from is behind Its file.\n- **The rest of it**: where each one lives, where its steps show, and what steps cannot do." + END9,
       panels_of('WorkSkillsCalm'), 'What the page had on 28 December 2026 (#1355).',
       'It was a table of 5 columns with a file beside it, and it did not say what a skill does.' + '\n\n' + BUILT_BOUND, ("**Built (#1708), by the rules of #1675**, at `/projects/<id>/skills`. It took the place of WorkSkills. What a skill does is the first sentence of its own description.")),
    'WorkTimelineCalm': rd('Projects > Timeline, calm: when is what done, and what does it wait for?',
       "- **Every project** has its tasks by title, never by number: at most four, those that need you or stand on the way to a goal first, and how many more. A bar is solid until now and dashed after it.\n- **What a bar waits for** stands behind it in words. The arrows are behind Every link between tasks: with ten tasks they crossed each other.\n- **Which goal it is for** stands behind the bar in the place of those words, with the mouse or the keyboard on the task (#1723). Its goals stay on top, the rest steps back. On a goal its tasks stay. Without a mouse the goal is on the task's own page.\n- **Your answer moves these**: each question with what it holds up.\n- **Will the goals make it?** Each goal with the days it has to spare, and what takes from them.\n- **On a phone** the title stands above its bar." + END9,
       panels_of('WorkTimelineCalm'), 'What WorkTimeline has today (#1363).',
       'It had 21 bars with numbers, 12 signs in its key, and arrows across the words.' + '\n\n' + BOUND, PCD('WorkTimeline')),
    'WorkListsCalm': rd('Projects > Lists, calm: what comes first over several projects?',
       "- **The list** in four lanes, each task by its title with its project. The round button moves one, and dragging does the same.\n- **What changed**, each with Undo.\n- **Who may move its tasks**, how many may stand in Now, and which projects it spans.\n- **The rest of it**: what is not on the list, and its file." + END9,
       panels_of('WorkListsCalm'), "What WorkLists has today (#1363). New are the titles: today a list holds references alone, so the console has to read each title from its task.",
       'It named tasks by number, so a person had to know what api#131 is.' + '\n\n' + BOUND, PCD('WorkLists')),
    'WorkRoadmapItemCalm': rd('One item of a roadmap, calm: when does its turn come, and why is it there?',
       "- **Start it (#1724)** stands beside Move and Pin here. Its preview names the automation and the most it may cost, and says when Now is full.\n- **Where it stands** is drawn: a block for each item of a lane, and this one dark. Why it stands there is one line, with Move and Pin under it.\n- **What it waits for, and what waits for it** is a chain of three.\n- **What it may take**: from tasks like it, never a guess of a model.\n- **A part of**: its parent with how many parts are done.\n- **What happened**: each move with who made it.\n- **The rest of it**: what is not on the roadmap yet, and the update that moved it." + END9,
       panels_of('WorkRoadmapItemCalm'), 'What WorkRoadmapItem has today (#1363).',
       'It had six panels of the same weight, and the lane was one of four facts.' + '\n\n' + BOUND, PCD('WorkRoadmapItem')),
    'WorkRoadmapRunCalm': rd('An update of a roadmap, calm: what did it change, and what does it ask?',
       "- **Needs you** leads: a move into Now, in the words of the same request on Tasks.\n- **What it changed**: each task with the lane it left, the lane it came to, and why. What was not done is struck through, with the reason.\n- **Checked before it moved anything**: three rules that pi-dispatch holds, not a model.\n- **What it read**, and in the rest of it what it may change alone." + END9,
       panels_of('WorkRoadmapRunCalm'), 'What WorkRoadmapRun has today (#1363).',
       'The one change that waited for a person was the third row of a table.' + '\n\n' + BOUND, PCD('WorkRoadmapRun')),
    'WorkViewsCalm': rd('A view that a project made, calm: what does it show, and which others are there?',
       "- **The view** itself leads, each task by its title. What it shows is one line, and Change opens its fields.\n- **Views of api**: each with a small drawing of its shape and who made it.\n- **pi proposes 3 views**: they show nothing until a person takes one. Look at it draws it first.\n- **The rest of it**: open the project with it, the views from the repository, a page an automation writes, and Delete.\n- How full a view is, is for the person who made it. The bounds count for this sample." + END9,
       panels_of('WorkViewsCalm'), 'What WorkViews has today (#1328, #1329).',
       'Its page had the view, its fields, the form for a new one and the proposals open at once.' + '\n\n' + BOUND, PCD('WorkViews')),
    'WorkSpendCapacityCalm': rd('Spend > Capacity, calm: do I have enough machines?',
       "- **The answer** leads in words, with three numbers under it.\n- **Each machine** has a line of seven days: how many jobs at once, dark when every slot was in use, grey where there is no data. The numbers are behind In numbers.\n- **Jobs keep more than they use**: what is promised beside what is used, with the setting that changes it.\n- **Who used it**: the projects.\n- **The rest of it**: what is counted, and what an always-on automation keeps." + END9,
       panels_of('WorkSpendCapacityCalm'), 'As before (#1361): the capacity report over every machine\'s runs. New: what jobs keep and use, as numbers of one machine. mini1 has 4 slots, build3 has 3 and mini2 has 2, as on Fleet.',
       'It had the same eight facts for each machine, and no line said whether that is enough.' + '\n\n' + BOUND, BCD('WorkSpendCapacity', 1716, "The size is of the machine that keeps most of its CPU. All were full is said only where the most at once is every slot there is; how often that was is not counted. A bar joins as many hours as the range needs.")),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS39:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL39 + (OK_CSS + HOVER_CSS if name == "WorkTimelineCalm" else ""))
    for name, text in GUIDES39().items():
        readme(name, text)
    print("work first, eight pages that were counted and never drawn, calm, written")
