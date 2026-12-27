"""Work first (#1352): the pages of every day, calm (#1675), 27 Dec: Tasks, a task, Automations, one automation and a run.

Each is one question: what needs me and how far is the rest; what do I answer; what starts pi, and does it work; does this one do its
job; what came out of this run. What left each page has one place, named in its README and in #1675."""
from gen_work24 import *

GOAL_OF = {"api#163": "Exports are stable", "web#520": "Billing launch", "billing#261": "Invoices are right", "api#165": "Exports are stable", "2 parts": "Exports are stable", "web#516": "Billing launch"}
SAYS = {"api#163": "for a free machine", "web#433": "after another task", "local:site": "at 03:00", "web#520": "", "billing#261": "", "api#165": "", "api#158": "review pending", "web#521": "checks running", "2 parts": "2 parts, 1 approved",
        "web#516": "checks passed", "api#157": "", "web#512": ""}


def goal_tag(name):
    return f'<span class="gt">{ic("flag", "ic ic--sm")}{name}</span>' if name else ""


def tcard(t, lane):
    st = ""
    if "step" in t and lane == "work":
        a, b = t["step"]
        st = f'<svg class="tcp" height="5" role="img" aria-label="step {a} of {b}"><rect class="tcp__b" width="100%" height="5" rx="2.5"/><rect class="tcp__f" width="{a / b * 100:.0f}%" height="5" rx="2.5"/></svg>'
    says = f'<small>{SAYS[t["ref"]]}</small>' if SAYS.get(t["ref"]) else ""
    title = t["title"].split(", in the API")[0]
    now = f'<small class="tc__n">{t["say"].split(" on PR")[0]}</small>' if lane == "work" else ""
    end = f'<div class="tc__a">{btn("Merge", "answer", "pr") if lane == "merge" else btn("Start now", "", "play")}</div>' if lane == "merge" or t.get("act") == "Start now" else ""
    return f'<li><a href="#" title="{t["ref"]}"><span class="tc__t">{ptag(t["p"])}{says}</span><b>{title}</b>{now}{goal_tag(GOAL_OF.get(t["ref"]))}{st}</a>{end}</li>'


def lanes_calm():
    """The lanes beside Needs you. Done lies flat under them: it is read, not worked on. On a phone a lane folds, and Working is open."""
    out, done = [], ""
    for k, name, tone, glyph, _ in LANES:
        if k == "you":
            continue
        n = DONE_TODAY if k == "done" else len(T[k])
        more = f'<a class="cl-more" href="#">{n - len(T[k])} more</a>' if n > len(T[k]) else ""
        lane = f'<div class="tln{" tln--open" if k == "work" else ""}{" tln--flat" if k == "done" else ""}"><p class="tln__h tone-{tone}">{sm(glyph)}{name}<b>{n}</b>{ic("chev", "ic ic--sm tln__c")}</p><ul>{"".join(tcard(t, k) for t in T[k])}</ul>{more}</div>'
        if k == "done":
            done = lane
        else:
            out.append(lane)
    return f'<div class="lns">{"".join(out)}</div>{done}'


def ask_card(k):
    """A request in the lane Needs you: who asks and how long ago, the question, what it is about, what pi suggests and why, the answers."""
    m, p, since, q, say, why, _ = ASKS[k]
    held = '<p class="ak__g">' + ic("flag", "ic ic--sm") + "Holds up Billing launch and Customers help themselves</p>" if k == "export" else ""
    return f'<li class="ak"><p class="ak__h">{mark(m)}{ptag(p) if p else ""}<span>{since}</span></p><a class="ak__q" href="#">{q}</a><p>{say}</p>{f"<p>{why}</p>" if why else ""}{held}{ask_btns(k, more=False)}</li>'


def you_lane(keys, n):
    return (f'<section class="youl" id="p-wtc-you" data-panel data-ask aria-labelledby="youl-h"><p class="tln__h tone-parked" id="youl-h">{sm("comment")}Needs you<b>{n}</b></p>'
            f'<ul>{"".join(ask_card(k) for k in keys)}</ul><a class="cl-more" href="#">{n - len(keys)} more</a></section>')


def stack(rows):
    """Tasks of each goal, one bar for each, split by lane in the lanes' own colours."""
    tones = {"line": "idle", "work": "running", "you": "parked", "review": "attention", "merge": "ok"}
    most = max(sum(n for _, n in parts) for _, parts in rows)
    out = []
    for name, parts in rows:
        x, rects = 0, ""
        for k, n in parts:
            w = n / most * 100
            rects += f'<rect class="st tone-{tones[k]}" x="{x:.1f}%" width="{w - .6:.1f}%" height="14" rx="4"><title>{next(l[1] for l in LANES if l[0] == k)}: {n}</title></rect>'
            x += w
        lab = ", ".join(f"{n} {next(l[1] for l in LANES if l[0] == k).lower()}" for k, n in parts)
        out.append(f'<li><span>{name}</span><svg height="14" role="img" aria-label="{name}: {lab}">{rects}</svg><b>{sum(n for _, n in parts)}</b></li>')
    return f'<ul class="hb hb--wide">{"".join(out)}</ul>'


def chips_(names, on=0):
    return '<div class="gl-pick" role="group" aria-label="Show">' + "".join(f'<button type="button" class="chip{" chip--on" if i == on else ""}" aria-pressed="{"true" if i == on else "false"}">{n}</button>' for i, n in enumerate(names)) + "</div>"


def lines_act(rows):
    """Lines that each have one button beside them."""
    return '<ul class="cl cl--act cl--say" data-ask>' + "".join(f'<li><a href="#">{m}<span>{t}</span></a>{b}</li>' for m, t, b in rows) + "</ul>"


def ask_rows(keys):
    """The tab Needs you: each request as a line with its answers beside it, so a person decides there. A question with choices of
    its own words opens; the first two answers stand on the line."""
    return '<ul class="cl cl--act cl--say cl--ask" data-ask>' + "".join(f'<li><a href="#">{mark(ASKS[k][0])}<span>{ASKS[k][3]}<small>{ASKS[k][4]}</small></span><small>{ptag(ASKS[k][1]) if ASKS[k][1] else ""}{ASKS[k][2]}</small></a><span class="ak-b">{"".join(btn(t, "", i) for t, i in ASKS[k][6][:2])}</span></li>' for k in keys) + "</ul>"


def table_pic(sorted_, cap):
    """The exports page as the run's two pictures show it: the days in no order, then the newest first."""
    days = [9, 8, 6, 3, 1] if sorted_ else [3, 9, 1, 8, 6]
    r = lambda x, y, w, h=5, c="pg-i2": f'<rect class="{c}" x="{x}" y="{y}" width="{w}" height="{h}" rx="2.5"/>'
    body = r(10, 10, 46, 7, "pg-i3") + "".join(r(10, 29 + i * 13, 64 + (d * 7) % 30) + f'<text class="tp-d{" tp-d--on" if sorted_ else ""}" x="150" y="{34 + i * 13}" text-anchor="end">{d} Dec</text>' for i, d in enumerate(days))
    return f'<figure class="pg-f"><svg class="pg-pic" viewBox="0 0 160 100" role="img" aria-label="{cap}: the exports, {"the newest first" if sorted_ else "in no order"}"><rect class="pg-i0" x=".5" y=".5" width="159" height="99" rx="8"/>{body}</svg><figcaption>{cap}</figcaption></figure>'


def steps_(rows):
    """A line of steps, left to right: done, now, to come, or set (a step of an automation, which is not done or to come). On a phone it runs down."""
    return '<ol class="sp">' + "".join(f'<li class="sp__s sp__s--{st if st in ("done", "you", "now", "to") else "set"}"><i>{ic({"done": "done", "you": "comment", "now": "running", "to": "clock"}.get(st, st), "ic ic--sm")}</i><b>{n}</b><small>{s}</small></li>' for st, n, s in rows) + "</ol>"


# ---------------------------------------------------------------- Tasks
def filters():
    """What the board and Needs you show: one project or all, one goal or all."""
    projs = '<div class="seg" role="group" aria-label="Project"><button aria-pressed="true">All projects</button>' + "".join(f'<button aria-pressed="false">{p}</button>' for p, _ in SIDEBAR_PROJECTS) + "</div>"
    return f'<div class="flt">{projs}{chips_(["All goals", "Billing launch", "Customers help themselves", "No goal"])}<div class="seg" role="group" aria-label="Who works on it"><button aria-pressed="true">Everyone</button><button aria-pressed="false">pi</button><button aria-pressed="false">People</button></div></div>'


def tasks_calm():
    you = you_lane(["export", "raise", "ups", "site"], 10)
    board_ = wcard("The board", lanes_calm(), id_="p-wtc-board")
    by = wcard("On the board, by goal", stack([("Exports are stable", [("you", 1), ("line", 1), ("work", 1), ("review", 1)]), ("Billing launch", [("work", 1), ("merge", 1)]), ("Invoices are right", [("work", 1)]), ("No goal", [("you", 4), ("line", 2), ("review", 2)])]), id_="p-wtc-goals", end='<a class="link" href="#">Goals</a>')
    allyou = wcard("The tab Needs you", '<h3 class="wf-h3 pg-h">Decide</h3>' + ask_rows(["export", "raise", "refund", "label", "site"]) + '<h3 class="wf-h3">Do</h3>' + ask_rows(["ups", "cache", "ops", "proxy", "claude"]) + '<h3 class="wf-h3">With the council</h3>' + lines_act([(sm("shield"), "Date format for exports<small>Round 1: 2 of 3 voted, 40s of 5m.</small>", btn("Decide now")), (sm("done"), "Settled by the council, 4 today<small>Each with its votes and its run. A choice can be taken back.</small>", btn("Its settings", ""))]), id_="p-wtc-all")
    one = wcard("A task opened beside the board", f'<p class="ask1__w">{ptag("web")}Billing launch</p><p class="pg-say">Date format for exports</p>' + steps_([("done", "Read", ""), ("done", "Reproduce", ""), ("now", "Change", "14m"), ("to", "Test", ""), ("to", "Open", "")]) + acts(btn("Message pi", "", "comment"), btn("Open the task", "ghost", "chev-r"), btn("Cancel", "ghost", "cancel")), id_="p-wtc-one")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs you", "The lane stays, narrow, and says so. The other lanes take its room.", ""),
        state_tile(None, "One answered", "The next request takes its place. Undo stands there until pi goes on.", btn("Undo", "", "rerun")),
        state_tile(None, "With the council", "Not in your count. A line under the list says how many the council looks at.", ""),
        state_tile(None, "A full lane", "The first 4 tasks, the ones of the goal that ends first on top, and how many more.", ""),
        state_tile("fix", "One fault holds several", "One line for all of them, such as Start build3&#39;s proxy.", ""),
        state_tile(None, "Tests that wait", "Not in your count: pi runs those itself.", ""),
        state_tile("fix", "A lane could not be read", "It says so. It never shows 0.", ""),
        state_tile(None, "As a viewer", "The lanes with their counts and projects. No title, no question.", "")), id_="p-wtc-states")
    return calm("Tasks", "Tasks", "", filters() + f'<div class="bd">{you}<div class="bd__r">{board_}{by}</div></div>', tabs=views(["Board", "Needs you", "List", "Timeline"], "Board", "Task views"), search="Search tasks, by number or title", below=allyou + one + states)


# ---------------------------------------------------------------- a task
def task_calm():
    opt = lambda on, t, w, tag="": f'<li><label class="op{" op--on" if on else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{t}</b>{tag}<small>{w}</small></span></label></li>'
    ask = wcard("Your answer", f'<div class="ask1" data-ask><p class="ask1__t">{NEED_MORE["api#131"]["short"]}</p>' + '<ul class="ops">' + opt(1, "Per API key", "Each key gets its own limit. It matches how keys are billed.", '<span class="chip">pi suggests</span>') + opt(0, "Per account", "All keys of an account share one limit. Simpler, and stricter for teams.") + opt(0, "Something else", "Your words go to pi as the answer.") + "</ul>" +
                '<label class="field__check ak-keep"><input type="checkbox">Keep this answer for next time</label>' + acts(btn("Send", "answer", "comment", sm=False)) + "</div>", id_="p-wkc-ask")
    holds = wcard("It holds up", lines([(gmark("line"), "Rate limit docs page", ptag("api"), ""), (gmark("line"), "Exports page for the launch", ptag("billing"), "")]) + f'<ul class="gl-rows">{"".join(goal_row(g) for g in TOP)}</ul>', id_="p-wkc-holds")
    way_ = wcard("How far it is", steps_([("done", "Opened", "30 Nov"), ("done", "pi read the code", "15:09"), ("done", "Council split", "2 to 1"), ("you", "You answer", "26 minutes"), ("to", "pi changes the code", ""), ("to", "Review", ""), ("to", "Merge", "yours")]), id_="p-wkc-way")
    vote = lambda r, v, w: f'<li><i class="gl-m gl-m--{"you" if v == "Per API key" else "no"} tone-{"parked" if v == "Per API key" else "idle"}">{ic("done" if v == "Per API key" else "minus", "ic ic--sm")}</i><span><b>{r}: {v}</b><small>{w}</small></span></li>'
    why = wcard("Why pi suggests Per API key", '<div class="ask1" data-ask><p class="ask1__t">The issue&#39;s example counts requests per key, and billing meters per key. pi would change its mind if one account&#39;s keys should share a quota.</p>' +
                '<ul class="vt">' + "".join(vote(m[0], m[3], m[7]) for m in COUNCIL["api#131"]["members"]) + "</ul></div>", id_="p-wkc-why", sub="the council voted 2 to 1")
    para = lambda t: "".join(f"<p>{x}</p>" for x in t.replace("\n\n", "\n").split("\n"))
    d = NEED_MORE["api#131"]["details"]
    said = wcard("More about it", '<div class="abt" data-ask>' + fold(d[0][0], shot_svg("issue") + "<p>lee asks it, and sam replies: per account, because their team shares keys.</p>", open_=True) + fold(d[1][0], para(d[1][1]) + shot_svg("code")) + fold(d[2][0], para(d[2][1])) +
                 fold("Links", lines([(sm("globe"), t, h, "") for t, h in NEED_MORE["api#131"]["links"]]), sub="3") + "</div>", id_="p-wkc-said", end='<a class="link" href="#">On GitHub</a>')
    rest = ways("p-wkc-rest", [("bolt", "Its automation", "Triage new api issues"), ("runs", "Runs of this task", "1"), ("clock", "Everything that happened", "7 lines"), ("shield", "What was checked", "no secrets, 3 links"), ("config", "Cost, model and machine", "$0.12 at list price"),
                               ("edit", "Answers pi may draft", "its rules"), ("terminal", "Answer from your own pi", ""), ("flag", "Pass it to someone", "")])
    stop = wcard("Stop this task opens this", say("<b>It waits for you now, and nothing runs.</b> What should happen to it?") + acts(btn("Withdraw the question", ""), btn("Close this task", "", "cancel")) + note("While pi is at work it offers Cancel the attempt, which keeps the task open, or Close this task. Each has an Undo until pi goes on."), id_="p-wkc-stop")
    after = wcard("After you send it", steps_([("done", "Council split", ""), ("done", "Per API key", "by ops, 15:41"), ("now", "pi goes on", "in line"), ("to", "Review", ""), ("to", "Merge", "yours")]) + acts(btn("Undo", "", "rerun")) + note("Undo works until pi goes on."), id_="p-wkc-after")
    states = wcard("In every state", tile_row(
        state_tile("run", "pi is at work", "Your answer makes place for what pi does now, step by step, and Message pi.", ""),
        state_tile("decide", "An approval", "The choices are Approve $8.00 and Decline, with what each run may cost under them.", ""),
        state_tile("todo", "Something to do", "The steps to tick off, what it costs, and Done. A photo can go with it.", btn("Done…", "", "done") + btn("Remind me on another day", "ghost", "clock")),
        state_tile("fix", "It failed", "One sentence why, and the one button that helps.", btn("Try again", "", "rerun")),
        state_tile("ready", "It waits for a merge", "The pull request leads, with its checks and its review.", btn("Merge on GitHub", "", "pr")),
        state_tile("ready", "Done", "What changed, when it was merged, what it cost.", ""),
        state_tile(None, "Several questions", "One after the other, with 1 of 3 above the choices.", ""),
        state_tile("ask", "pi drafted an answer", "The draft leads, with the sources it cites and why pi may draft it.", btn("Open the draft", "") + btn("Answer myself", "ghost") + btn("Drop it", "ghost")),
        state_tile("decide", "Its rounds are used up", "Three rounds did not end it. You say how it ends: once more, as it is, or not at all.", btn("Choose how it ends", "")),
        state_tile(None, "The council still has it", "Its votes so far, and a button that asks you now.", btn("Decide now", "")),
        state_tile(None, "No goal", "The goals leave It holds up, and one line offers to pick a goal.", btn("Pick a goal", "", "flag")),
        state_tile(None, "As a viewer", "Its state, how long and its project. No question and no answer.", "")), id_="p-wkc-states")
    return calm("Tasks", "Export limit: per API key or per account?", f'{ptag("api")} Exports are stable', cols2_(ask, holds) + way_ + cols2_(why, said) + rest, crumbs=("Tasks",), end=btn("Message pi", "", "comment", sm=False) + btn("Stop this task", "", "cancel", sm=False), below=cols2_(after, stop) + states)


# ---------------------------------------------------------------- Automations
def dots(s):
    """The last 7 runs, oldest first: o went well, y waits for a person, x failed or was refused, . did not run."""
    word = {"o": "went well", "y": "waits for you", "x": "failed or refused", ".": "no run"}
    return f'<span class="dt" role="img" aria-label="Last 7 runs: {", ".join(word[c] for c in s)}">' + "".join(f'<i class="dt--{ {"o": "ok", "y": "you", "x": "bad", ".": "no"}[c] }"></i>' for c in s) + "</span>"


def auto_rows(rows):
    return '<ul class="au">' + "".join(f'<li><button class="wf-swb" type="button" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{n}"><span class="wf-sw{" wf-sw--on" if on else ""}" aria-hidden="true"></span></button><a href="#"><b>{n}</b><small>{w}</small></a>{ptag(p) if p else "<span></span>"}{dots(d)}</li>' for on, n, w, p, d in rows) + "</ul>"


def plan_week(rows):
    days = ["Wed", "Thu", "Fri", "Sat", "Sun", "Mon", "Tue"]
    word = {"r": "ran", "w": "will start", "x": "will be refused", ".": "nothing"}
    head_ = "<li class=\"pw__h\"><span></span>" + "".join(f"<small>{d}</small>" for d in days) + "</li>"
    return '<ul class="pw">' + head_ + "".join(f'<li><span>{n}</span>' + "".join(f'<i class="pw--{c if c != "." else "n"}" role="img" aria-label="{d}: {word[c]}">{ic("failed", "ic ic--sm") if c == "x" else ""}</i>' for d, c in zip(days, s)) + "</li>" for n, s in rows) + "</ul>"


def says_(rows):
    return '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm(i)}<span>{t}<small>{w}</small></span></a></li>' for i, t, w in rows) + "</ul>"


def automations_calm():
    look = wcard("Needs a look", lines_act([(mark("fix"), "Docs nightly is refused every night<small>Its job cap, $4.00, is above docs&#39;s day cap, $3.00. So it never starts.</small>", btn("Lower its cap")), (mark("fix"), f"ops-desk is in a crash loop<small>{ASKS['ops'][4]}</small>", btn("Resume")), (mark("decide"), f"Fix frontend issues asks for $8.00<small>{ASKS['raise'][4]}</small>", btn("Answer"))]), id_="p-wac-look")
    rows = [(1, "Fix frontend issues", "When an issue is labelled pi:frontend, pi fixes it in a pull request", "web", "ooooooy"), (1, "Fix api issues", "When an issue is labelled pi:fix, pi fixes it in a pull request", "api", "oooooxo"), (1, "Triage new api issues", "When an issue is labelled pi:triage, pi sorts it, and asks when unsure", "api", "ooooooo"), (1, "Answer @pi in comments", "When someone writes @pi in a comment, pi does what it asks", "web", "ooooooo"),
            (1, "Tidy the site folder", "Every night at 03:00, pi tidies the folder site on mini1", "ops", "ooooooo"), (1, "triage", "Always on: sorts new issues in api and web, and asks when unsure", "api", "ooooooy"), (0, "Review merge requests", "When a merge request opens or changes, pi reviews it", "billing", "ooo....")]
    all_ = wcard("What starts pi", f'<div class="flt flt--in">{chips_(["All 25", "Needs you 6", "On the forge 7", "On a schedule 4", "Always on 7", "Watching 2", "Learning 5"])}<select class="wf-box wf-box--sm" aria-label="Project"><option>Every project</option></select></div>' + auto_rows(rows) + '<a class="cl-more" href="#">18 more</a>', id_="p-wac-list")
    week = wcard("The next 7 days", plan_week([("Tidy the site folder", "rwwwwww"), ("Docs nightly", "xxxxxxx"), ("api roadmap", "rwwwwww"), ("Weekly report", ".....w.")]), id_="p-wac-week")
    new = wcard("Say what you want", '<div class="sayit"><input type="text" value="Every Monday, update the dependencies in billing" aria-label="What should start pi, and what should it do?">' + btn("Draft it", "primary") + "</div>" + chips_(["Docs that stay true", "Maintenance", "Support answers", "All 9"], on=-1), id_="p-wac-new")
    rest = ways("p-wac-rest", [("flows", "Map", "what starts what"), ("eye", "Check an event", "which one would it start?"), ("box", "Starters", "1 has an upgrade"), ("chain", "Workflows and dispatchers", "5"), ("clock", "Quiet hours", "20:00 to 04:00"), ("folder", "The files", "as each file holds it")])
    fills = wcard("New automation opens this", says_([("comment", "Say what you want", "the Assistant drafts it, once it is set up"), ("box", "Start from a template", "9, from docs to support"), ("edit", "Fill in the form", "every field yourself"), ("folder", "Check a whole file", "paste one, and see what it would do")]), id_="p-wac-new-opened")
    alive = wcard("A row that is always on, opened", '<p class="pg-say">triage</p>' + props([("Now", "sorting new api and web issues, on mini2"), ("Waits for you", "1 question"), ("Up", "for 6 days")]) + acts(btn("Open its page", "", "chev-r"), btn("Message it", "", "comment"), btn("Pause", "ghost", "pause")), id_="p-wac-alive")
    row = wcard("A row opened", '<p class="pg-say">Tidy the site folder</p>' + props([("Starts", "every day at 03:00"), ("Does", "the skill tidy, in the folder site"), ("May cost", "$0.50 a run"), ("Last run", "today, went well")]) + acts(btn("Open", "", "chev-r"), btn("Edit", "", "edit"), btn("Start now", "ghost", "play")), id_="p-wac-row")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs a look", "The first panel is gone.", ""), state_tile(None, "No automations yet", "Say what you want leads, with the templates.", ""),
        state_tile(None, "Switched off", "Its row stays, in grey, and starts nothing. What runs goes on.", btn("Undo", "", "rerun")), state_tile(None, "One time only", "It says when it ran, and has no switch any more.", btn("Arm again", "", "rerun")),
        state_tile(None, "An event to check", "Which automation would this start? Check an event says it, and starts nothing.", ""), state_tile("decide", "pi proposes one", "It stands in Needs a look, with what it would start and cost.", btn("Open the preview", "") + btn("Not now", "ghost")), state_tile("fix", "No machine can run it", "Its row says what it asks for, and which machine is nearest.", btn("Open build3", "")), state_tile(None, "A read-only console", "The same page. The switches can&#39;t be pressed.", "")), id_="p-wac-states")
    return calm("Automations", "Automations", "", look + all_ + cols2_(week, new) + rest, end=btn("New automation", "", "plus", sm=False), below=cols2_(row, alive) + fills + states)


# ---------------------------------------------------------------- one automation
def automation_calm():
    ask = wcard("Needs you", ask_first(project=False, k="raise"), id_="p-wa1c-you")
    weeks = '<svg class="wkb" viewBox="0 0 220 96" role="img" aria-label="Merged each week: 3, 5, 4, 6">' + "".join(f'<rect x="{8 + i * 54}" y="{74 - n * 10}" width="34" height="{n * 10}" rx="4"/><text x="{25 + i * 54}" y="{68 - n * 10}" text-anchor="middle">{n}</text><text class="d" x="{25 + i * 54}" y="90" text-anchor="middle">{d}</text>' for i, (n, d) in enumerate([(3, "16 Nov"), (5, "23 Nov"), (4, "30 Nov"), (6, "now")])) + "</svg>"
    did = wcard("Last 30 days", f'<p class="wk__tot"><span><b>18</b> merged</span><span><b>78%</b> first time right</span><span><b>$1.16</b> each</span></p>{weeks}', id_="p-wa1c-did", end='<a class="link" href="#">History</a>')
    chain = wcard("Its steps", steps_([("edit", "Fix it", "in 5 steps"), ("shield", "Checks", "the repository&#39;s"), ("eye", "Review", "by a second agent"), ("rerun", "Repair", "3 times at most"), ("you", "Merge", "yours for now")]), id_="p-wa1c-steps", help_="Its chain")
    tasks = wcard("Latest tasks", lines([(mark("decide"), "Finish the browser tests", "needs you", ""), (gmark("work"), "Date format for exports", "working", ""), (gmark("work"), "Empty state when an export is empty", "in review", ""), (gmark("reached"), "Sort exports by date", "yours to merge", ""), (gmark("reached"), "Fix the date picker", "done", "")]), id_="p-wa1c-tasks", end='<a class="link" href="#">All 41</a>')
    limits = wcard("Its limits", meterrow("Merging by itself", "9 of 10 have to agree with you", .8, "8", "10", tone="ok", hold=90) + lines([(sm("spend"), "One run", "$5.00", ""), (sm("rerun"), "Repairs of one task", "$6.00", ""), (sm("clock"), "Turns in a run", "60", "")]), id_="p-wa1c-limits", end='<a class="link" href="#">Edit</a>')
    rest = ways("p-wa1c-rest", [("rerun", "Follow-ups", "on, 3 rounds at most"), ("flag", "Plan a goal", "it plans the tasks first"), ("info", "What applies to its jobs", "nothing holds one now"), ("key", "What its jobs hold", "2 secrets"), ("config", "Model, skill and machine", "drawn from strong"), ("pr", "Merging by itself", "yours for now")])
    follow = wcard("Follow-ups, opened", '<p class="ask1__t">pi goes back to a pull request it opened when a check fails or it stops merging.</p>' + props([("At most", "3 rounds a task, $6.00 in all"), ("Last 30 days", "7 started, 5 went green")]) + acts(btn("Change", "", "edit"), btn("Put in shadow", ""), btn("Turn off", "ghost")) +
                   says_([("comment", "When it stops and comes to you", "4 reasons: its rounds or its money are used up, the reviewer rejects it, or the same check fails twice")]), id_="p-wa1c-follow")
    applies = wcard("What applies to its jobs, opened", '<p class="ask1__t">Nothing holds a job now. 23 limits apply, in the order pi-dispatch checks them.</p>' + lines([(sm("clock"), "Quiet hours", "open now", ""), (sm("runs"), "Slots", "2 free", ""), (sm("spend"), "Money", "$3.90 left today", "")]) + '<a class="cl-more" href="#">The other 20</a>', id_="p-wa1c-applies")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs you", "The numbers lead, and Latest tasks stands beside them.", ""), state_tile("fix", "It can&#39;t start anything", "One line on top says why, with the one button that helps.", btn("Lower its cap", "")),
        state_tile(None, "Switched off", "One line on top: off since 8 Dec, by sam.", btn("Switch it on", "")), state_tile(None, "Never ran", "The numbers make place for Start it once.", btn("Start it once", "", "play")),
        state_tile(None, "On a schedule", "Its next 7 days stand where the steps are, with the steps under them.", ""), state_tile(None, "Always on", "What it does now, its page and its messages lead (WorkResident).", "")), id_="p-wa1c-states")
    return calm("Automations", "Fix frontend issues", f'{ptag("web")} When an issue is labelled pi:frontend, pi fixes it in a pull request.', cols2_(ask, did) + chain + cols2_(tasks, limits) + rest, crumbs=("Automations",), end=onoff("Fix frontend issues") + btn("Edit", "", "edit", sm=False),
                tabs=views(["Overview", "Tasks", "Edit", "Merging", "History"], "Overview", "Automation views"), below=cols2_(follow, applies) + states)


# ---------------------------------------------------------------- a run
def run_calm():
    res = wcard("What came out", '<p class="pg-say">Its pull request waits for your merge</p><p class="ask1__t">The exports page now shows the newest export first. Before, they came in the order they were made.</p>' + lines([(gmark("reached"), "Checks", "9 of 9", ""), (gmark("reached"), "Review", "approved", ""), (gmark("reached"), "Merges cleanly", "", "")]) + acts(btn("Merge #523 on GitHub", "primary", "pr")), id_="p-wrnc-out")
    pic = f'<div class="ba">{table_pic(0, "Before")}{table_pic(1, "After")}</div>'
    look = wcard("How it looks", pic, id_="p-wrnc-look", end='<a class="link" href="#">3 files</a>')
    took = [("Read the issue and the code", 2, "the exports table and its query"), ("Reproduce it in a browser", 4, "exports came back in the order they were made"), ("Change the code", 5, "sorted by day, the newest first"), ("Run the browser tests", 5, "214 passed"), ("Open the pull request", 2, "with 2 screenshots")]
    at, bars = 0, []
    for n, m, s in took:
        bars.append(f'<li><a href="#"><i class="gl-m gl-m--reached tone-ok">{ic("done", "ic ic--sm")}</i><span><b>{n}</b><small>{s}</small></span></a><svg height="40" aria-hidden="true"><rect class="way-b" x="{at / 18 * 100:.1f}%" y="14" width="{m / 18 * 100:.1f}%" height="12" rx="6"/></svg><b class="mn">{m}m</b></li>')
        at += m
    did = wcard("What pi did", f'<ul class="way way--run">{"".join(bars)}</ul>', id_="p-wrnc-did", sub="18 minutes", end='<a class="link" href="#">Transcript</a>')
    found = wcard("What the review found", lines([(sm("info"), "Two exports of the same second can swap places<small>Small. It asks to sort by number as well.</small>", "", ""), (sm("info"), "A screen reader does not hear the order<small>The table needs aria-sort on its date.</small>", "", "")]).replace('class="cl"', 'class="cl cl--say"'), id_="p-wrnc-review", sub="2 notes")
    cost = wcard("What it took", '<p class="wk__tot"><span><b>$0.00</b> paid</span><span><b>$0.71</b> at list price</span></p>' + meterrow("Turns", "", 23 / 60, "23", "60") + meterrow("Claude Max, 5 hours", "", .02, "2%", "100%"), id_="p-wrnc-cost")
    rest = ways("p-wrnc-rest", [("bolt", "Its automation", "Fix frontend issues"), ("terminal", "Tool calls", "19, 1 failed"), ("runs", "Related runs", "2"), ("key", "What the agent could read", ""), ("skill", "What it loaded", ""), ("config", "Limits it ran under", "turns, dollars, time"),
                                ("fleet", "Model, machine and memory", "mini1, 1.3 of 4 GiB"), ("box", "Its sandbox", "local"), ("terminal", "Go on in your own terminal", "")])
    states = wcard("In every state", tile_row(
        state_tile("run", "At work", "What pi does now leads, live, with Message pi and Cancel (WorkRunLive).", ""), state_tile("ask", "It asks you", "The question leads, with its answers, as on its task.", ""),
        state_tile("fix", "It failed", "One sentence why, what it had done, and the one button that helps.", btn("Try again", "", "rerun")), state_tile("fix", "It was refused", "Nothing was spent. The limit that stopped it, and its link.", ""),
        state_tile(None, "It changed nothing", "pi says why no change was needed.", ""), state_tile(None, "No pictures", "The panel lists the kept files, or is not there.", ""),
        state_tile(None, "It declares no steps", "The phases that pi names, with their time.", ""), state_tile("fix", "The review rejected it", "Its rounds are used up. You say how it ends.", btn("Choose how it ends", "")), state_tile(None, "No review", "Nobody read the change. The line offers one.", btn("Add one on the automation", "")), state_tile(None, "As a viewer", "Its state, time and cost. No text and no file.", "")), id_="p-wrnc-states")
    return calm("Tasks", "Sort exports by date", f'{ptag("web")} Billing launch', cols2_(res, look) + did + cols2_(found, cost) + rest, crumbs=("Tasks", "Sort exports by date"), here="First run", end=btn("Open the task", "", "chev-r", sm=False) + btn("Run again", "", "rerun", sm=False), below=states)


CSS25 = """
.ak-b { display: flex; flex: none; flex-wrap: wrap; gap: 6px; justify-content: flex-end; width: 250px; } .cl--ask.cl--act .ak-b a.btn { min-width: 0; } .ak-keep.ak-keep { display: flex; gap: 8px; align-items: center; margin: 12px 0 0; font-size: 14px; } @media (max-width: 760px) { .ak-b { width: auto; justify-content: flex-start; margin-left: 30px; } .cl--ask .ak-b a.btn.btn { margin-left: 0; } }
.flt--in { margin-bottom: 8px; } .flt--in .chip:not(.chip--on) { background: var(--surface-2); }
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; } .flt .chip:not(.chip--on) { background: var(--surface); }
.tln .tc__n { color: var(--running-ink); }
.bd { display: grid; grid-template-columns: 330px minmax(0, 1fr); gap: 18px; align-items: start; } .bd__r { display: grid; gap: 18px; min-width: 0; }
.youl { display: grid; gap: 12px; padding: 20px 14px 14px; border-radius: 28px; background: var(--parked-tint); } .youl > .tln__h { padding: 0 8px; font-size: 16px; } .youl ul { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; } .youl > .cl-more { margin: 0 8px 4px; justify-self: start; }
.ak { display: grid; gap: 8px; padding: 16px; border-radius: 18px; background: var(--surface); font-size: 13.5px; line-height: 19px; } .ak p { margin: 0; color: var(--ink-muted); } .ak p b { color: var(--ink); } .ak .ak__h { display: flex; align-items: center; gap: 8px; font-size: 12.5px; } .ak__h > span:last-child { margin-left: auto; }
.ak .ak__q { color: var(--ink); font-size: 16px; line-height: 21px; font-weight: 700; text-decoration: none; } .ak .ak__g { display: flex; gap: 6px; align-items: flex-start; } .ak__g .ic { flex: none; margin-top: 2px; } .ak .tk__acts { flex-wrap: wrap; margin-top: 2px; }
.tln--flat { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--line); } .tln--flat.tln--flat ul { grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); grid-auto-flow: column; } .tln__h .tln__c { display: none; } .tc__a { padding: 0 12px 12px; } .tln li:has(.tc__a) { border-radius: 14px; background: var(--surface-2); }
.abt { display: grid; gap: 8px; } .calm .abt .ny-img { max-width: 420px; margin-bottom: 10px; } .abt p { margin: 0 0 10px; font-size: 14px; line-height: 21px; }
.cl--act.cl--say li, .cl--act.cl--say a.btn { align-items: center; }
.lns { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; } .tln { display: grid; gap: 8px; align-content: start; min-width: 0; } .tln ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.tln__h { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--tone-ink); font-size: 13.5px; line-height: 20px; font-weight: 700; } .tln__h b { margin-left: auto; color: var(--ink); }
.tln li a:not(.btn) { display: grid; gap: 7px; padding: 12px; border-radius: 14px; background: var(--surface-2); color: var(--ink); text-decoration: none; } .tln li b { font-size: 13.5px; line-height: 19px; font-weight: 650; } .tc__t { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; } .tln small { color: var(--ink-muted); font-size: 12px; line-height: 16px; } .tln .wf-ptag { background: var(--surface); }
.gt { display: inline-flex; align-items: center; gap: 5px; color: var(--ink-muted); font-size: 12px; line-height: 16px; } .gt .ic { flex: none; }
.tcp { display: block; width: 100%; } .tcp__b { fill: var(--surface-3); } .tcp__f { fill: var(--running); }
.hb--wide li { grid-template-columns: 170px minmax(0, 1fr) 24px; } .hb .st { fill: var(--tone); }
.calm #p-wtc-board .wf-card__h { row-gap: 10px; }
.sp { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 4px 0 0; padding: 0; list-style: none; } .sp__s { position: relative; display: grid; gap: 2px; justify-items: center; text-align: center; font-size: 13.5px; line-height: 19px; padding: 0 6px; }
.sp__s i { position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; margin-bottom: 6px; border-radius: 50%; background: var(--ok); color: var(--on-ok); } .sp__s small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.sp__s--to i { background: var(--surface); box-shadow: inset 0 0 0 1.5px var(--line); color: var(--ink-muted); } .sp__s--to b { color: var(--ink-muted); font-weight: 600; } .sp__s--set i { background: var(--surface-3); color: var(--ink); } .sp__s--you i { background: var(--parked); color: var(--on-parked); } .sp__s--now i { background: var(--running); color: var(--on-running); }
.sp__s + .sp__s::before { content: ""; position: absolute; top: 15px; right: calc(50% + 20px); left: calc(-50% + 20px); height: 2px; background: var(--ok); } .sp__s--to + .sp__s::before, .sp__s--you + .sp__s::before, .sp__s--now + .sp__s::before, .sp__s--set + .sp__s::before { background: var(--line); }
.ops { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; } .op { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); font-size: 15px; line-height: 21px; } .op--on { box-shadow: inset 0 0 0 2px var(--parked); background: var(--parked-tint); }
.op__r { flex: none; width: 18px; height: 18px; margin-top: 2px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--ink-faint); } .op--on .op__r { box-shadow: inset 0 0 0 5.5px var(--parked); } .op small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .op .chip { margin-left: 8px; }
.vt { display: grid; gap: 14px; margin: 4px 0 0; padding: 0; list-style: none; } .vt li { display: flex; gap: 12px; align-items: flex-start; font-size: 14px; line-height: 20px; } .vt i { flex: none; } .vt b::first-letter { text-transform: uppercase; } .vt b { display: inline-block; } .vt small { display: block; margin-top: 1px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.calm .ny-img { width: 100%; height: auto; border-radius: 14px; }
.au { display: grid; margin: 0; padding: 0; list-style: none; } .au li { display: grid; grid-template-columns: 44px minmax(0, 1fr) 80px 110px; gap: 14px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); } .au li:first-child { border-top: 0; } .au a { display: grid; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .au small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .au .wf-ptag { justify-self: start; }
.cl--act li { display: flex; align-items: center; gap: 14px; } .cl--act a:first-child { flex: 1; min-width: 0; } .cl--act a.btn { flex: none; justify-content: center; min-width: 112px; padding: 0 12px; font-size: 13px; font-weight: 650; }
button.chip { border: 0; cursor: pointer; font-family: inherit; }
.tp-d.tp-d { font-size: 7px; } .tp-d--on.tp-d--on { fill: var(--ink); font-weight: 700; }
.wf-swb { display: inline-flex; padding: 0; border: 0; background: none; cursor: pointer; }
.dt { display: inline-flex; gap: 5px; justify-content: flex-end; } .dt i { width: 10px; height: 10px; border-radius: 50%; background: var(--ok); } .dt--you.dt--you { background: var(--parked); } .dt--bad.dt--bad { background: var(--failed); border-radius: 2px; } .dt--no.dt--no { background: none; box-shadow: inset 0 0 0 1px var(--line); }
.pw { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; } .pw li { display: grid; grid-template-columns: minmax(0, 1fr) repeat(7, 30px); gap: 6px; align-items: center; justify-items: center; font-size: 14px; line-height: 20px; } .pw li > span { justify-self: start; font-weight: 600; } .pw small { color: var(--ink-muted); font-size: 12px; }
.pw i { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; } .pw--r { background: var(--ok); } .pw--w { box-shadow: inset 0 0 0 2px var(--running); } .pw--x { color: var(--failed-ink); background: var(--failed-tint); } .pw--n { width: 5px !important; height: 5px !important; background: var(--line); }
.sayit { display: grid; gap: 10px; justify-items: start; } .sayit input { box-sizing: border-box; width: 100%; padding: 13px 16px; border: 1.5px solid var(--ink-faint); border-radius: 14px; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 14.5px; }
.wkb { display: block; width: 100%; max-width: 300px; height: auto; } .wkb rect { fill: var(--ok); } .wkb text { font-size: 9px; font-weight: 700; fill: var(--ink); } .wkb .d { font-weight: 500; fill: var(--ink-muted); }
.ba { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; } .ba > figure { margin: 0; }
.way--run li { grid-template-columns: 330px minmax(0, 1fr) 36px; padding: 8px 0; } .way--run li + li:not(#x) { border-top: 1px solid var(--line); } .way--run .mn { text-align: right; font-size: 13px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
@media (max-width: 760px) {
  .cl--act.cl--say li { flex-wrap: wrap; gap: 0; padding-bottom: 12px; } .cl--act.cl--say a:first-child { flex: 1 0 100%; padding-bottom: 8px; } .cl--act.cl--say a.btn { min-width: 0; margin-left: 30px; }
  .flt .seg { width: 100%; box-sizing: border-box; } .flt .seg button { flex: 1 1 auto; padding: 0 6px; font-size: 12.5px; }
  .bd, .lns { grid-template-columns: minmax(0, 1fr); } .bd > * { min-width: 0; } .lns { gap: 14px; } .tln__h .tln__c { display: inline-block; } .tln:not(.tln--open) > ul, .tln:not(.tln--open) > .cl-more { display: none; } .tln--flat { margin-top: 14px; padding-top: 14px; } .hb--wide li { grid-template-columns: 116px minmax(0, 1fr) 20px; }
  .sp { grid-auto-flow: row; gap: 10px; } .sp__s { grid-template-columns: 32px minmax(0, 1fr) auto; gap: 0 12px; align-items: center; justify-items: start; text-align: left; padding: 0; } .sp__s i { margin: 0; } .sp__s + .sp__s::before { top: -12px; left: 15px; right: auto; width: 2px; height: 14px; }
  .au li { grid-template-columns: 44px minmax(0, 1fr) auto; } .au .dt { display: none; } .pw li { grid-template-columns: minmax(0, 1fr) repeat(7, 22px); gap: 4px; }
  .way--run li { grid-template-columns: minmax(0, 1fr) 36px; } .way--run li > svg { grid-column: 1; }
}
"""
PCD = lambda old: PCLM.format(old=old)
README25 = {
    "WorkTasksCalm": rd("Tasks, calm: the lane Needs you with what each request is about, and the board beside it.",
                        "- **The lane Needs you** comes first and is the widest, in purple. Each request says who asks and how long ago, the question, what it is about in one or two sentences, what pi suggests and why, what it holds up, and has its answers. A question always takes your own words too. The four most urgent stand here, the rest is a number.\n"
                        "- **The tab Needs you** has all of them, each with what it is about, under Decide, Do and Approve a change.\n"
                        "- **The other lanes** stand beside it: In line, Working, In review and Ready to merge. A card is its project, what it waits for, its title, its goal and how far it is. One in Working says what pi is doing now, in a few words. Its number is on hover. A task that is ready to merge has its Merge, and one that waits for a time has Start now. **Done** lies flat under them.\n"
                        "- **On a phone** Needs you comes first and whole. Each other lane folds to its name and its number, and Working is open.\n"
                        "- **Search** is the one on top. On this page it narrows the board and Needs you as you type, by number or title. Enter looks everywhere, as on any page.\n"
                        "- **Filters**: one project or all, and one goal with what helps it, all goals or no goal. They narrow the board and Needs you alike. Who works on it, Everyone, pi or People, is on the tab List.\n"
                        "- **On the board, by goal**: one bar for each goal in the colours of the lanes.\n"
                        "- **One row of tabs**: Board, Needs you, List, Timeline. Today there are two rows, and both have a Board.\n"
                        "- **A task opens beside the board** with its steps and its three buttons, and Open the task for the rest.\n"
                        "- **Its other states** stand under the page on this card, never on it.",
                        ["p-wtc-you", "p-wtc-board", "p-wtc-goals", "p-wtc-all", "p-wtc-one", "p-wtc-states"], "What Tasks has today, with each task's goal (#1674).",
                        "The lane Needs you was over four times as high as Working, so most of the page was one lane. Its cards also said the kind twice, the evidence, the run, the cost and what an answer does. The first calm drawing took the lane away and left bare questions. The owner found that too little to decide by: he asked for the lane and for its text. So a request keeps what helps a person decide, and the rest stands on its task.\n\n"
                        "**What left the page**: a request in full stands on its task. What the council looks at or settled is a line in the tab Needs you that opens the council's page. How a request reaches you is behind the ?.\n\n" + BOUND, PCD("WorkBoard and WorkRequests")),
    "WorkTaskCalm": rd("A task, calm: your answer, what it holds up, how far it is, and why pi suggests it.",
                       "- **Message pi** and **Stop this task** stand beside the title. Stop asks what should stop: the question, the attempt that runs, or the task. **Keep this answer** makes it a standing answer, so pi does not ask it again.\n"
                       "- **The title is the question**, once. Its project and its goal stand under it.\n"
                       "- **Your answer** leads: what it is about in pi's own words, then each choice with what it does. Send opens the preview it has today.\n"
                       "- **It holds up**: the tasks that wait for it, and the goals with their day and slack.\n"
                       "- **How far it is**: the steps from opened to merged, and where it is now. When pi is at work the same line shows pi's own steps.\n"
                       "- **Why pi suggests it**: its reason, what would change its mind, and each member of the council with its vote and its reason.\n"
                       "- **More about it** folds: what the issue says, with its picture, how it works today, what each choice takes, and the links. The first is open.\n"
                       "- **The rest of it** is a line each: its automation, its runs, everything that happened, what was checked, its cost with the model and the machine, the answers pi may draft (`/parked/rules`), answering from your own pi, and passing it to someone.\n"
                       "- **Its other states** stand under the page on this card: at work, an approval, something to do, a draft of pi's, how it ends, with the council, failed, waits for a merge, done.",
                       ["p-wkc-ask", "p-wkc-holds", "p-wkc-way", "p-wkc-why", "p-wkc-said", "p-wkc-after", "p-wkc-more", "p-wkc-states"], "What a task's page has today, with its goal and what the goal helps (#1674).",
                       "About 200 words stood before the first choice, and the question came back in most of them. A person needs what it is about, the choices, what waits, why pi suggests one, and what people said. Each stands here once, in full sentences.\n\n" + BOUND, PCD("WorkTask")),
    "WorkAutomationsCalm": rd("Automations, calm: what needs a look, what starts pi, the next 7 days, and say what you want.",
                              "- **Needs a look** leads: what is wrong or waits for you, each with its reason and the one button that helps. It is not there when all is well.\n"
                              "- **What starts pi**: one line for each automation: its switch, its name, what starts it and what pi then does, its project and its last 7 runs as dots. Those used last stand on top.\n"
                              "- **The kinds** are a filter: on the forge, on a schedule, always on, watching, learning.\n"
                              "- **The next 7 days**: ran, will start, will be refused.\n"
                              "- **Say what you want**: a sentence, and the Assistant drafts it. The templates stand under it.\n"
                              "- **New automation** opens the form, to fill in by hand (WorkAutomationEdit). Say what you want is the same with pi's draft in it.\n"
                              "- **The rest of it** is a line each: the map, check an event, the starters with their upgrade and the way back, workflows and dispatchers, quiet hours, and the files. New automation offers a sentence, a template, the form, and a whole file.\n"
                              "- **The switch** of one that is always on pauses and resumes it.\n"
                              "- **Its other states** stand under the page on this card, never on it.",
                              ["p-wac-look", "p-wac-list", "p-wac-week", "p-wac-new", "p-wac-row", "p-wac-more", "p-wac-states"], "What Automations has today, and the outcome of each automation's last 7 runs.",
                              "25 automations in six groups are a list to search, not to read. A person comes here for what is wrong, or to switch or add one.\n\n" + BOUND, PCD("WorkAutomations")),
    "WorkAutomationCalm": rd("One automation, calm: does it do its job, its steps, its latest tasks and its limits.",
                             "- **Its sentence** stands under its name: what starts it and what pi then does. The switch and Edit stand beside it.\n"
                             "- **Needs you**: the first request of its tasks, to answer here with what it is about and why pi suggests an answer.\n"
                             "- **Last 30 days**: merged, first time right, the cost of each, and a bar for each week.\n"
                             "- **Its steps**: from the fix to the merge, on one line. A step that is not set is an outline and opens its field.\n"
                             "- **Latest tasks**: five, with where each is.\n"
                             "- **Its limits**: a run, the repairs of a task, the turns, and how near it is to merging by itself.\n"
                             "- **Its other states** stand under the page on this card, never on it.",
                             ["p-wa1c-you", "p-wa1c-did", "p-wa1c-steps", "p-wa1c-tasks", "p-wa1c-limits", "p-wa1c-more", "p-wa1c-states"], "What an automation's page has today.",
                             "The Overview had seven panels and about 600 words. A person asks one thing of an automation: does it do its job? The tabs Tasks, Edit, Merging and History keep the rest, and a panel under the page names where.\n\n" + BOUND, PCD("WorkAutomation")),
    "WorkRunCalm": rd("A run, calm: what came out, how it looks, what pi did and what it took.",
                      "- **What came out** leads: where it stands, what is different now in one or two sentences, the checks, the review, and the one button that comes next.\n"
                      "- **How it looks**: the pictures the run kept, before and after where it has both. The other files are a link.\n"
                      "- **What pi did**: its steps with what came of each, as bars in time.\n"
                      "- **What the review found**: a line for each note, with what it asks.\n"
                      "- **What it took**: paid, list price, turns, and the plan it drew from. Paid and list price are never one sum.\n"
                      "- **Run again** and **Open the task** stand on top. **The rest of it** is a line each: its automation, tool calls, related runs, what the agent could read, what it loaded, the limits it ran under, the model with the machine and its memory, its sandbox, and going on in a terminal.\n"
                      "- **Its other states** stand under the page on this card: at work, it asks you, failed, refused, changed nothing.",
                      ["p-wrnc-out", "p-wrnc-look", "p-wrnc-did", "p-wrnc-review", "p-wrnc-cost", "p-wrnc-more", "p-wrnc-states"], "What a run's page has today, and the time each step took (#1603).",
                      "Most people want to see what came out. Whoever looks for a fault has all of today's facts a line further.\n\n" + BOUND, PCD("WorkRun")),
}
CARDS25 = [
    ("WorkTasksCalm", 1900, 1440, "Tasks, calm: the lane Needs you with what each request is about, and the board beside it", "Tasks, calm", tasks_calm),
    ("WorkTaskCalm", 1900, 1440, "A task, calm: your answer, what it holds up, how far it is, and why pi suggests it", "Export limit, Tasks", task_calm),
    ("WorkAutomationsCalm", 1700, 1440, "Automations, calm: what needs a look, what starts pi, the next 7 days, and say what you want", "Automations, calm", automations_calm),
    ("WorkAutomationCalm", 1700, 1440, "One automation, calm: does it do its job, its steps, its latest tasks and its limits", "Fix frontend issues, calm", automation_calm),
    ("WorkRunCalm", 1700, 1440, "A run, calm: what came out, how it looks, what pi did and what it took", "Sort exports by date, a run", run_calm),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS25:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25)
        if name in README25:
            readme(name, README25[name])
    print("work first, the pages of every day, calm, written")
