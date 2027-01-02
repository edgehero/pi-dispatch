"""Work first (#1352): the pages of every day, calm (#1675), 27 Dec: Tasks, a task, Automations, one automation and a run.

Each is one question: what needs me and how far is the rest; what do I answer; what starts pi, and does it work; does this one do its
job; what came out of this run. What left each page has one place, named in its README and in #1675."""
from needs_full import *
from hours import *
from poolmix import _bar
from gen_work16 import chain, CHAIN_HELP
from gen_work17 import chain6

GOAL_OF = {"api#163": "Exports are stable", "web#520": "Billing launch", "billing#261": "Invoices are right", "api#165": "Exports are stable", "2 parts": "Exports are stable", "web#516": "Billing launch"}
SAYS = {"api#163": "for a free machine", "web#433": "after another task", "local:site": "at 03:00", "web#520": "done in 1h", "billing#261": "done in 20m", "api#165": "later than usual", "api#158": "review pending", "web#521": "checks running", "2 parts": "2 parts, 1 approved",
        "web#516": "checks passed", "api#157": "4h ago", "web#512": "at 09:41"}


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


def phm(rows):
    """Messages as a phone shows them: who it is about and what it is, never a question's words. rows: title, line, time."""
    return '<div class="phm">' + "".join(f'<div class="phm-1"><span class="brandpill__m">pi</span><span><b>{t}</b><small>{w}</small></span><time>{at}</time></div>' for t, w, at in rows) + "</div>"


# ---------------------------------------------------------------- Tasks
def filters():
    """What the board and Needs you show: one project or all, one goal or all."""
    projs = '<div class="seg" role="group" aria-label="Project"><button aria-pressed="true">All projects</button>' + "".join(f'<button aria-pressed="false">{p}</button>' for p, _ in SIDEBAR_PROJECTS) + "</div>"
    return f'<div class="flt">{projs}{chips_(["All goals", "Billing launch", "Customers help themselves", "No goal"])}<div class="seg" role="group" aria-label="Who works on it"><button aria-pressed="true">Everyone</button><button aria-pressed="false">pi</button><button aria-pressed="false">People</button></div></div>'


def tasks_calm():
    needs = f'<section class="nq" id="p-wtc-you" data-panel>{queue(["export", "raise", "ups", "refund", "site", "label"], ["proxy", "cache", "ops", "claude"])}{request("export", short=True)}</section>'
    board_ = wcard("The board", lanes_calm(), id_="p-wtc-board")
    by = wcard("On the board, by goal", stack([("Exports are stable", [("you", 1), ("line", 1), ("work", 1), ("review", 1)]), ("Billing launch", [("work", 1), ("merge", 1)]), ("Invoices are right", [("work", 1)]), ("No goal", [("you", 4), ("line", 2), ("review", 2)])]), id_="p-wtc-goals", end='<a class="link" href="#">Goals</a>')
    big = lambda k, t, i: f'<section class="wf-card" id="{i}" data-panel><div class="wf-card__h"><h2>{t}</h2></div>{request(k)}</section>'
    settled = wcard("The tab Needs you has these too", '<h3 class="wf-h3 pg-h">With the council</h3>' + lines_act([(sm("shield"), "Date format for exports<small>Round 1: 2 of 3 voted, 40s of 5m.</small>", btn("Decide now")), (sm("done"), "Settled by the council, 4 today<small>Each with its votes and its run. A choice can be taken back.</small>", btn("Its settings", ""))]) +
                    '<h3 class="wf-h3">Answered by you, today</h3>' + ask_rows(["soap"]).replace(btn("Decide", "", "flag"), btn("Undo", "", "rerun")), id_="p-wtc-all")
    one = wcard("A task opened beside the board", f'<p class="ask1__w">{ptag("web")}Billing launch</p><p class="pg-say">Date format for exports</p>' + steps_([("done", "Read", ""), ("done", "Reproduce", ""), ("now", "Change", "14m"), ("to", "Test", ""), ("to", "Open", "")]) +
                story_([("15:01", "bolt", "Fix frontend issues picked it up", ""), ("15:03", "eye", "pi read the export page", "The dates come from two places."), ("15:11", "edit", "pi changes the formatter", "One function, used in both.")], ("The browser tests", "A pull request")) + acts(btn("Message pi", "", "comment"), btn("Open the task", "ghost", "chev-r"), btn("Cancel", "ghost", "cancel")), id_="p-wtc-one")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs you", "The purple part is one line that says so, and the board leads.", ""),
        state_tile(None, "Only small things", "No request is open beside the list. Each has its one button.", ""),
        state_tile(None, "One answered", "The next one opens in its place. Undo stands there until pi goes on.", btn("Undo", "", "rerun")),
        state_tile(None, "No picture and no council", "The parts that a request lacks are not there. It never shows an empty place.", ""),
        state_tile(None, "A long story", "The last 7 things that happened. The task has all of it.", ""),
        state_tile(None, "With the council", "Not in your count. The tab Needs you says what the council looks at.", ""),
        state_tile(None, "A full lane", "The first 4 tasks, the ones of the goal that ends first on top, and how many more.", ""),
        state_tile("fix", "One fault holds several", "One line for all of them, such as Start build3&#39;s proxy.", ""),
        state_tile(None, "Tests that wait", "Not in your count: pi runs those itself.", ""),
        state_tile("fix", "A picture could not be loaded", "Its name and its caption stand there, with a way to open it on the forge.", ""),
        state_tile("fix", "A lane could not be read", "It says so. It never shows 0.", ""),
        state_tile(None, "As a viewer", "The lanes with their counts and projects. No title, no question.", "")), id_="p-wtc-states")
    return calm("Tasks", "Tasks", "", filters() + needs + board_ + by, tabs=views(["Board", "Needs you", "List", "Timeline"], "Board", "Task views"), search="Search tasks, by number or title",
                below=big("raise", "An approval, in full", "p-wtc-approval") + big("ups", "Something to do, in full", "p-wtc-todo") + big("access", "When an always-on automation asks", "p-wtc-always") + one + settled + states)


# ---------------------------------------------------------------- a task
def ends(rows):
    """Done means (#1568): each line with whether it is true, and what proves it (#1699)."""
    k = {"yes": "done", "no": "fail", "to": ""}
    return '<ul class="dm">' + "".join(f'<li class="dm--{st}"><i aria-hidden="true">{ic({"yes": "done", "no": "cancel"}[st], "ic ic--sm") if st != "to" else ""}</i><span><span class="sr">{ {"yes": "true", "no": "not true", "to": "not yet"}[st] }: </span>{t}{f"<small>{w}</small>" if w else ""}</span></li>' for st, t, w in rows) + "</ul>"


def lives(rows):
    """One task as it goes on: what it says, when it is done, and the line of steps under it."""
    return '<ul class="gon">' + "".join(f'<li><div><b>{t}</b><p>{w}</p></div>{chain(r, True, t) if len(r) == 5 else chain6(r, True, t)}</li>' for t, w, r in rows) + "</ul>"


LINES131 = ["A key gets 60 exports a minute", "At the limit it says when to try again", "A test covers two keys of one account"]


def pic(kind):
    """A picture a person put with a task, small: what the sample's words are about."""
    r = lambda x, y, w, h, c="ln", rx=4: f'<rect class="{c}" x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}"/>'
    t = lambda x, y, s, c="t": f'<text class="{c}" x="{x}" y="{y}">{s}</text>'
    two = r(16, 14, 288, 30) + t(28, 34, "Exports", "t b") + r(222, 19, 72, 20, "act", 10) + t(236, 33, "Export", "t") + "".join(r(16, y, 288, 34) + t(28, y + 21, n, "t") + t(236, y + 21, s, "t f") for y, n, s in ((56, "exports-dec.csv", "14:02"), (96, "exports-dec (1).csv", "14:02")))
    busy = r(16, 40, 288, 80) + r(110, 64, 100, 32, "act", 16) + t(130, 85, "Export", "t") + '<path class="nt-arrow" d="M250 30 L206 62 M206 62 l14 -2 M206 62 l5 -13"/>' + t(216, 24, "twice", "t b")
    return f'<svg class="ny-img" viewBox="0 0 320 160" aria-hidden="true"><rect class="bg" x="0" y="0" width="320" height="160"/>{two if kind == "two" else busy}</svg>'


def task_calm():
    ask = own("export", "p-wkc-ask", title=False, story=False, wide=True)
    fact = lambda a, b: f"<p>{a}<b>{b}</b></p>"
    later, mine = ("later", ""), ("later", "yours, on GitHub")
    done_ = wcard("When is it done?", chain([("you", "your answer"), later, later, later, mine]) + '<div class="st-2"><div><h3 class="dm-h">Done means <small>0 of 3 true</small></h3>' + ends([("to", t, "") for t in LINES131]) + "</div>" +
                  '<div class="st-f"><p class="dm-w"><b>About 3 hours</b> after your answer</p>' + fact("Most took", "2 to 5 hours") + fact("Rounds", "0 of 3") + fact("Cost, at list price", "$0.12 of $6.00") + fact("pi keeps its place for", "23h 34m") + "</div></div>", id_="p-wkc-done",
                  end='<a class="link" href="#">Change</a>', help_=CHAIN_HELP)
    so_far = ('<div class="st-f"><h3>So far</h3>' + fact("pi worked", "11 minutes") + fact("It waited for you", "26 minutes") + '<h3>What pi read</h3>' +
              fact("<code>src/limits/rate.ts</code>", "counts by key") + fact("<code>src/billing/meter.ts</code>", "meters by key") + fact("<code>docs/limits.md</code>", "says per key") + '<a class="cl-more" href="#">4 more</a></div>')
    way_ = wcard("What happened", '<div class="st-2">' + story_([("30 Nov", "issue", "lee opened the issue", "Should the limit be per key or per account?"), ("30 Nov", "comment", "sam replied", "Per account, please: our team shares keys."), ("15:02", "bolt", "Triage new api issues picked it up", "pi started on mini1, with gemini-3.5-flash-lite."),
                         ("15:13", "you", "pi asked you", "It stopped there, and costs nothing while it waits."),
                         ("15:16", "shield", "The council split, 2 to 1", "Two rounds in 3 minutes, for $0.05. It came to you.")]) + so_far + "</div>", id_="p-wkc-way", end='<a class="link" href="#">Transcript</a>')
    rest = ways("p-wkc-rest", [("bolt", "Its automation", "Triage new api issues"), ("runs", "Runs of this task", "1"), ("clock", "Everything that happened", ""), ("shield", "What was checked", "no secrets, 3 links"), ("done", "What is settled", "1 answer"), ("config", "Cost, model and machine", "$0.12 at list price"),
                               ("globe", "Links", "3"), ("edit", "Answers pi may draft", "its rules"), ("terminal", "Answer from your own pi", ""), ("flag", "Pass it to someone", "")])
    fig = lambda k, says: f'<figure class="ny__fig"><a class="ny__img" href="#" target="_blank" rel="noopener noreferrer" aria-label="Open this picture full size, in a new tab">{pic(k)}</a><figcaption>{says}</figcaption></figure>'
    came = wcard("Pictures that came with it", '<div class="ny__figs">' + fig("two", "Two files from one double click") + fig("busy", "This button. It should show that it is busy") + "</div>", id_="p-wkc-pics", sub="pi has them as files",
                 help_=("Pictures with a task", "Only operators see them. They go when pi-dispatch keeps nothing of the task any more.", "docs/work.md"))
    stop = wcard("Stop this task opens this", say("<b>It waits for you now, and nothing runs.</b> What should happen to it?") + acts(btn("Withdraw the question", ""), btn("Close this task", "", "cancel")) + note("While pi is at work it offers Cancel the attempt, which keeps the task open, or Close this task. Each has an Undo until pi goes on."), id_="p-wkc-stop")
    after = wcard("After you send it", steps_([("done", "Council split", ""), ("done", "Per API key", "by ops, 15:41"), ("now", "pi goes on", "in line"), ("to", "Review", ""), ("to", "Merge", "yours")]) + acts(btn("Tell me when it is done", "", "comment"), btn("Undo", "ghost", "rerun")) + lines([(mark("decide"), "Next: raise a limit to $8.00?", f'{ptag("web")}9 more', "")]), id_="p-wkc-after")
    msg = wcard("The message on your phone", phm([("web has something for you to do", "2 steps, on your computer.", "15:06"), ("api asks you a question", "It holds up 2 goals.", "15:13"), ("api: your task is done", "You asked to hear of it.", "18:52")]) +
                note("It names the project and how much waits, never the question itself. It opens this request, not the list. The second one opens the result."), id_="p-wkc-msg")
    planned = wcard("Before it starts", f'<p class="ask1__w">{ptag("api")}Customers can schedule an export</p><p class="pg-say">Keep an export schedule for each account</p><p class="ask1__t">Nothing runs yet. Fix api issues takes it, for at most $5.00.</p>' + acts(btn("Start it", "primary", "play"), btn("Change it", "", "edit")), id_="p-wkc-start")
    # A task that waits (#1734): the line of steps that is on its page anyway shows where, and no part is added for it (rule 27).
    wait = lambda id_, sub, at, say_, words, *press, ends="": wcard("When is it done?", chain([("wait", at), later, later, later, mine]) + f'<p class="pg-say">{say_}</p><p class="ask1__t">{words}</p>' + acts(*press), id_=id_, sub=sub,
                                                             help_=("While it waits", "It costs nothing, and keeps its place in line." + ends))
    plan = wait("p-wkc-plan", "it waits for a plan", "until 17:10", "Goes on by itself at 17:10", "Claude, work is full until then.", btn("Start it on another model", "", "play"), btn("Open Subscriptions", "ghost", "chev-r"), btn("Take it out of line", "ghost", "cancel"))
    out = wait("p-wkc-out", "it waits for a sign-in", "for a sign-in", "Claude, work has been signed out since 15:31", "Sign in, and this and 2 other tasks go on.", btn("Sign in again", "primary", "plug"), btn("Start it on another model", "", "play"), ends=" If nobody signs in again, it ends after 7 days and says so.")
    mach = wait("p-wkc-mach", "it waits for its machine", "for build3", "build3 has not answered since 14:20", "Once it is back, pi goes on from 14:19 by itself.", btn("Open build3", "", "chev-r"), btn("Start again on another machine", "ghost", "rerun"), ends=" If build3 stays away, it ends 6 hours after it stopped, and says so.")
    ok, tests = ("done", "once"), ("done", "9 of 9 passed")
    goes = wcard("The same part, as it goes on", lives([
        ("Done in about 2 hours", "Today around 17:40. pi changes the code.", [("now", "step 3 of 5"), later, later, later, mine]),
        ("Done in about 1 hour", "It came back once: the reviewer found 3 things. 1 of 3 lines is true.", [("now", "round 1 of 3"), tests, ("back", "3 things"), later, mine]),
        ("Later than usual", "9 hours, and most take 2 to 5. It waits for another run in the same folder. You got one message about it.", [("now", "in line, 4h"), later, later, later, mine]),
        ("Ready now", "Done when you merge it. 3 of 3 lines are true.", [ok, tests, ("done", "found nothing"), ("skip", "nothing to decide"), ("you", "yours, on GitHub")]),
        ("Merged, and not done yet", "In a project that tests main after a merge, it is done once main works. About 20 minutes.", [ok, tests, ("done", "found nothing"), ("skip", "nothing to decide"), ("done", "by sam, 15:21"), ("now", "12 of 31 tests")])]), id_="p-wkc-goes")
    end_ = wcard("Done on Wed 9 Dec, at 18:52", '<p class="pg-say">3 hours after your answer. Merged by ops in <a class="link" href="#">#534</a>.</p>' + ends([("yes", LINES131[0], "limits.test.ts, 4 tests, at 3fa91c2"), ("yes", LINES131[1], "the reviewer read it in the answer the server gives"), ("yes", LINES131[2], "limits.test.ts, two keys of one account")]) +
                 '<div class="st-f">' + fact("Rounds", "1 of 3") + fact("It took", "$1.02 at list price") + fact("Found later, a task of its own", '<a class="link" href="#">api#179</a>') + "</div>" + '<h3 class="wf-h3">Its goal</h3>' + lines([(gmark("work"), "Exports are stable", "4 tasks to go", "")]), id_="p-wkc-end", sub="its page then opens with this")
    how = wcard("Three rounds did not end it", '<p class="pg-say">The reviewer found the same 3 things again. How should this task end?</p>' + lines_act([
        (sm("rerun"), "One last round<small>These 3 findings only, and one review of them.</small>", btn("One more", "")), (sm("chain"), "Make it smaller<small>pi keeps the part that is ready, and shows the split first.</small>", btn("Make it smaller", "answer")),
        (sm("pr"), "Merge it now<small>The findings go to issues.</small>", btn("Merge it now", "")), (sm("edit"), "Set the finish line yourself<small>Your words become Done means.</small>", btn("Write it", ""))]) + note("It asks this once. After it the task merges or closes.") + acts(btn("Close this task", "ghost", "cancel")), id_="p-wkc-how")
    kept = wcard("What is settled opens this", says_([("done", "Do exports of an expired key count?", "No. Answered by ops on 6 Oct")]) + note("No run and no review of this task can ask it again, unless it names what changed.") + acts(btn("Let pi ask again", "")), id_="p-wkc-settled")
    todo = f'<section class="wf-card" id="p-wkc-todo" data-panel><div class="wf-card__h"><h2>When you have to do something</h2></div>{request("secrets")}</section>'
    ticked = wcard("Once both steps are ticked", do_([S_CMD("ops, 15:41"), S_PAGE("ops, 15:42")]) + do_end("pi", "pi looks if both names are there, never the values, and starts the test. At most $1.00.", 2, 2), id_="p-wkc-ticked", sub="one button is left")
    looked = wcard("pi looks, and goes on", steps_([("done", "You did it", "15:42"), ("done", "Both names are there", "pi looked"), ("now", "The night test runs", "4 minutes"), ("to", "Test the shop before each release", "it waited for this")]) + acts(btn("Tell me when it is done", "", "comment")) +
                   '<p class="ask1__t"><b>If one is not there,</b> pi asks once more, with the step for that one alone.</p>', id_="p-wkc-looked")
    protect = f'<section class="wf-card" id="p-wkc-change" data-panel><div class="wf-card__h"><h2>When it asks to change a protected file</h2></div>{request("ci")}</section>'
    states = wcard("In every state", tile_row(
        state_tile("fix", "It waits for a fault", "Every job on mini1 stops for the same fault. It keeps its place, uses no round, and goes on by itself.", btn("Open the fault", "")),
        state_tile("fix", "Its automation was deleted", "It did not start, and nothing was spent.", btn("Pick another automation", "")),
        state_tile("fix", "main fails after its merge", "The fix is a task of its own, so this one never opens again.", btn("Open web#549", "")),
        state_tile(None, "Its place is almost over", "pi keeps it for 24 hours. After that your answer starts a new run on the same branch.", btn("Keep a day longer", "") + btn("Free it now", "ghost")),
        state_tile(None, "It holds a lock", "pi keeps its place for 15 minutes, since 2 jobs wait for staging-stack.", ""),
        state_tile(None, "Fewer than 5 like it", "No time is named. Done means and the steps stand there.", ""),
        state_tile(None, "It is on a roadmap", "The day of its forecast stands there too: Fri 11 Dec.", ""),
        state_tile(None, "Nobody wrote Done means", "The issue&#39;s own list counts. Without one, pi writes it before it changes anything.", btn("Write it", "")),
        state_tile("run", "pi is at work", "Your answer makes place for what pi does now, step by step, and Message pi.", ""),
        state_tile("decide", "An approval", "The choices are Approve $8.00 and Decline, with what each run may cost under them.", ""),
        state_tile("todo", "Something to do", "Also something to buy, with what it costs, or to do by hand. A photo can go with it.", btn("Done…", "", "done") + btn("Remind me on another day", "ghost", "clock")),
        state_tile("fix", "It failed", "One sentence why, and the one button that helps.", btn("Try again", "", "rerun")),
        state_tile("todo", "An always-on automation asks about this task", "Its request stands here in full, as in Needs you, with Done, tell triage under its steps.", ""),
        state_tile("ready", "It waits for a merge", "The pull request leads, with its checks and its review.", btn("Merge on GitHub", "", "pr")),
        state_tile("ready", "Done", "What changed, when it was merged, what it cost.", ""),
        state_tile(None, "Several questions", "One after the other, with 1 of 3 above the choices.", ""),
        state_tile("ask", "pi drafted an answer", "The draft leads, with the sources it cites and why pi may draft it.", btn("Open the draft", "") + btn("Answer myself", "ghost") + btn("Drop it", "ghost")),
        state_tile("decide", "Its rounds are used up", "Three rounds did not end it. You say how it ends: once more, as it is, or not at all.", btn("Choose how it ends", "")),
        state_tile(None, "The council still has it", "Its votes so far, and a button that asks you now.", btn("Decide now", "")),
        state_tile(None, "No goal", "The goals leave It holds up, and one line offers to pick a goal.", btn("Pick a goal", "", "flag")),
        state_tile(None, "Pictures came with it", "They stand under What happened, large. A viewer reads how many there are.", ""),
        state_tile(None, "As a viewer", "Its state, how long and its project. No question and no answer.", "")), id_="p-wkc-states")
    return calm("Tasks", "Export limit: per API key or per account?", f'{ptag("api")} Exports are stable', ask + done_ + way_ + rest, crumbs=("Tasks",), end=btn("Message pi", "", "comment", sm=False) + btn("Stop this task", "", "cancel", sm=False), below=cols2_(msg + planned, after) + came + todo + cols2_(ticked, looked) + cols2_(plan, out) + mach + goes + cols2_(end_ + kept, how + stop) + protect + states)


# ---------------------------------------------------------------- Automations
def dots(s):
    """The last 7 runs, oldest first: o went well, y waits for a person, x failed or was refused, . did not run."""
    word = {"o": "went well", "y": "waits for you", "x": "failed or refused", ".": "no run"}
    return f'<span class="dt" role="img" aria-label="Last 7 runs: {", ".join(word[c] for c in s)}">' + "".join(f'<i class="dt--{ {"o": "ok", "y": "you", "x": "bad", ".": "no"}[c] }"></i>' for c in s) + "</span>"


def draws(pool):
    """In a list: the pool an automation draws from, who draws now in a thin bar, and what is wrong with it. One model has its name alone."""
    if isinstance(pool, str):
        return f'<a class="au-p" href="#"><b>{pool}</b><small>no pool</small></a>'
    n, p, w = pool
    parts = [("", m, now, kind) for _, m, _, kind, _, now, _ in p]
    return f'<a class="au-p" href="#"><b>{n}</b>{_bar(parts, 10, False, f"{n}, who draws now: " + ", ".join(f"{x[1]} {x[2]}%" for x in parts if x[2]))}{f"<small>{w}</small>" if w else ""}</a>'


def auto_rows(rows):
    return '<ul class="au">' + "".join(f'<li><button class="wf-swb" type="button" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{n}"><span class="wf-sw{" wf-sw--on" if on else ""}" aria-hidden="true"></span></button><a href="#"><b>{n}</b><small>{w}</small></a>{ptag(p) if p else "<span></span>"}{draws(m)}{dots(d)}</li>' for on, n, w, p, d, m in rows) + "</ul>"


def plan_week(rows, quiet=()):
    days = ["Wed", "Thu", "Fri", "Sat", "Sun", "Mon", "Tue"]
    word = {"r": "ran", "w": "will start", "x": "will be refused", ".": "nothing"}
    head_ = "<li class=\"pw__h\"><span></span>" + "".join(f"<small>{d}</small>" for d in days) + "</li>"
    return '<ul class="pw">' + head_ + "".join(f'<li><span>{n}</span>' + "".join(f'<i class="pw--{c if c != "." else "n"}" role="img" aria-label="{d}: {word[c]}">{ic("failed", "ic ic--sm") if c == "x" else ""}</i>' for d, c in zip(days, s)) + "</li>" for n, s in rows) + "".join(f'<li class="pw__q"><span>{n}</span>{quiet_lane(q)}</li>' for n, q in quiet) + "</ul>"


def says_(rows):
    return '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm(i)}<span>{t}<small>{w}</small></span></a></li>' for i, t, w in rows) + "</ul>"


STRONG = ("Strong", MIX_API, "")
LIGHT = ("Light", MIX_TALK, "")
LIGHT_OPS = ("Light, in ops", MIX_OPS, "")
#        state, model, plan or key, share set, share now, runs in 7 days, merged %, of, paid each, under it: 18 of 23 in 30 days, as Last 30 days says
OWN = [("fix", "claude-sonnet-5-5", "Claude Max", 43, 0, 6, 0, "8 of 9", "$0.00", "$1.10 list price"), ("", "gpt-6.2-sol", "ChatGPT Pro", 29, 50, 5, 0, "5 of 7", "$0.00", "$0.96 list price"),
       ("", "gemini-4-neon", "Google AI Ultra", 14, 25, 2, 0, "2 of 3", "$0.00", "$0.84 list price"), ("", "qwen3-coder", "OpenRouter", 14, 25, 3, 0, "3 of 4", "$1.87", "")]


def automations_calm():
    look = wcard("Needs a look", lines_act([(mark("fix"), "Docs nightly is refused every night<small>Its job cap, $4.00, is above docs&#39;s day cap, $3.00. So it never starts.</small>", btn("Lower its cap")), (mark("fix"), f"ops-desk is in a crash loop<small>{ASKS['ops'][4]}</small>", btn("Resume")), (mark("decide"), f"Fix frontend issues asks for $8.00<small>{ASKS['raise'][4]}</small>", btn("Answer"))]), id_="p-wac-look")
    rows = [(1, "Fix frontend issues", "When an issue is labelled pi:frontend, pi fixes it in a pull request", "web", "ooooooy", STRONG), (1, "Fix api issues", "When an issue is labelled pi:fix, pi fixes it in a pull request", "api", "oooooxo", STRONG), (1, "Triage new api issues", "When an issue is labelled pi:triage, pi sorts it, and asks when unsure", "api", "ooooooo", LIGHT), (1, "Answer @pi in comments", "When someone writes @pi in a comment, pi does what it asks", "web", "ooooooo", LIGHT),
            (1, "Tidy the site folder", "Every night at 03:00, pi tidies the folder site on mini1", "ops", "ooooooo", LIGHT_OPS), (1, "triage", "Always on: sorts new issues in api and web, and asks when unsure", "api", "ooooooy", "drex-max, gpt-5"), (0, "Review merge requests", "When a merge request opens or changes, pi reviews it", "billing", "ooo....", STRONG)]
    all_ = wcard("What starts pi", f'<div class="flt flt--in">{chips_(["All 25", "Needs you 6", "On the forge 7", "On a schedule 4", "Always on 7", "Watching 2", "Learning 5"])}<select class="wf-box wf-box--sm" aria-label="Project"><option>Every project</option></select></div>' + auto_rows(rows) + '<a class="cl-more" href="#">18 more</a>', id_="p-wac-list")
    pools = wcard("What they draw from", '<ul class="pl">' + pool_li("Strong", "every project", MIX_API, "<b>75%</b> on plans, <b>25%</b> on OpenRouter. claude-sonnet-5-5 is left out.", "4 automations", "Fix api issues, Fix frontend issues, 2 more") +
                  pool_li("Light", "every project", MIX_TALK, "<b>33%</b> on plans, <b>67%</b> on OpenRouter. 2 models are left out.", "4 automations", "Answer @pi in comments, Triage new api issues, 2 more") +
                  pool_li("Light", f'{ptag("ops")} its own version', MIX_OPS, "<b>50%</b> on plans, <b>50%</b> on OpenRouter.", "2 automations", "Tidy the site folder, Weekly report") + "</ul>", id_="p-wac-pools", help_="Pool", sub="the other 15 have one model each", end='<a class="link" href="#">Models</a>')
    week = wcard("The next 7 days", plan_week([("Tidy the site folder", "rwwwwww"), ("Docs nightly", "xxxxxxx"), ("api roadmap", "rwwwwww"), ("Weekly report", ".....w.")], [("web is quiet", WEB[:1]), ("Everything is quiet", WEB[1:])]), id_="p-wac-week", end=btn("Quiet hours", "", "clock"))
    new = wcard("Say what you want", '<div class="sayit"><input type="text" value="Every Monday, update the dependencies in billing" aria-label="What should start pi, and what should it do?">' + btn("Draft it", "primary") + "</div>" + chips_(["Docs that stay true", "Maintenance", "Support answers", "All 9"], on=-1), id_="p-wac-new")
    rest = ways("p-wac-rest", [("flows", "Map", "what starts what"), ("eye", "Check an event", "which one would it start?"), ("box", "Starters", "1 has an upgrade"), ("chain", "Workflows and dispatchers", "5"), ("folder", "The files", "as each file holds it"), ("fleet", "Always on", "7")])
    fills = wcard("New automation opens this", says_([("comment", "Say what you want", "the Assistant drafts it, once it is set up"), ("box", "Start from a template", "9, from docs to support"), ("edit", "Fill in the form", "every field yourself"), ("folder", "Check a whole file", "paste one, and see what it would do")]), id_="p-wac-new-opened")
    alive = wcard("A row that is always on, opened", '<p class="pg-say">triage</p>' + props([("Now", "sorting new api and web issues, on mini2"), ("Waits for you", "1 question"), ("Up", "for 6 days")]) + acts(btn("Open its page", "", "chev-r"), btn("Message it", "", "comment"), btn("Pause", "ghost", "pause")), id_="p-wac-alive")
    row = wcard("A row opened", '<p class="pg-say">Tidy the site folder</p>' + props([("Starts", "every day at 03:00"), ("Does", "the skill tidy, in the folder site"), ("Draws from", "Light, the version of ops"), ("May cost", "$0.50 a run"), ("Last run", "today, went well")]) + acts(btn("Open", "", "chev-r"), btn("Edit", "", "edit"), btn("Start now", "ghost", "play")), id_="p-wac-row")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs a look", "The first panel is gone.", ""), state_tile(None, "No automations yet", "Say what you want leads, with the templates.", ""),
        state_tile(None, "Switched off", "Its row stays, in grey, and starts nothing. What runs goes on.", btn("Undo", "", "rerun")), state_tile(None, "Paused until a time", "Its row says until when, and how many tasks wait (#1693).", btn("Run again now", "", "play")), state_tile(None, "Quiet now", "Its row says until when it waits. Its switch stays on.", ""), state_tile(None, "One time only", "It says when it ran, and has no switch any more.", btn("Arm again", "", "rerun")),
        state_tile(None, "An event to check", "Which automation would this start? Check an event says it, and starts nothing.", ""), state_tile("fix", "A pool that needs a look", "Its bar on the row stays, and the words under it say what is wrong: 1 job waits.", ""), state_tile("fix", "None of its pool can run", "Its bar is an empty outline, with when the first model is back and how many jobs wait.", btn("See the jobs", "")), state_tile(None, "No pool has a name yet", "The bar stands on the row of each automation that has a pool of its own, and the panel under the list is not there.", ""), state_tile("decide", "pi proposes one", "It stands in Needs a look, with what it would start and cost.", btn("Open the preview", "") + btn("Not now", "ghost")), state_tile("fix", "No machine can run it", "Its row says what it asks for, and which machine is nearest.", btn("Open build3", "")), state_tile(None, "A read-only console", "The same page. The switches can&#39;t be pressed.", "")), id_="p-wac-states")
    return calm("Automations", "Automations", "", look + all_ + pools + cols2_(week, new) + rest, end=btn("New automation", "", "plus", sm=False), below=cols2_(row, alive) + fills + states)


# ---------------------------------------------------------------- one automation
def automation_calm():
    ask = wcard("Needs you", ask_first(project=False, k="raise"), id_="p-wa1c-you")
    weeks = '<svg class="wkb" viewBox="0 0 220 96" role="img" aria-label="Merged each week: 3, 5, 4, 6">' + "".join(f'<rect x="{8 + i * 54}" y="{74 - n * 10}" width="34" height="{n * 10}" rx="4"/><text x="{25 + i * 54}" y="{68 - n * 10}" text-anchor="middle">{n}</text><text class="d" x="{25 + i * 54}" y="90" text-anchor="middle">{d}</text>' for i, (n, d) in enumerate([(3, "16 Nov"), (5, "23 Nov"), (4, "30 Nov"), (6, "now")])) + "</svg>"
    did = wcard("Last 30 days", f'<p class="wk__tot"><span><b>18</b> merged</span><span><b>78%</b> first time right</span><span><b>$1.16</b> each, at list price</span></p>{weeks}', id_="p-wa1c-did", end='<a class="link" href="#">History</a>')
    models = wcard("Its models", mix(MIX_API, "Strong, for Fix frontend issues", ("$20.00", "$5.00")) + pool_rows(OWN) + say("<b>Claude Max needs signing in again.</b> Until then 25% of its runs cost dollars, where you set 14%.", "attention", "fix"), id_="p-wa1c-models", help_="Pool",
                   sub="drawn from Strong, with 3 other automations", end=btn("Change the weights", "", "edit") + btn("Use another pool", "", "layers"))
    chain = wcard("Its steps", steps_([("edit", "Fix it", "in 5 steps"), ("shield", "Checks", "the repository&#39;s"), ("eye", "Review", "drawn from Reviewers"), ("rerun", "Repair", "3 times at most"), ("you", "Merge", "yours for now")]), id_="p-wa1c-steps", help_="Its chain")
    tasks = wcard("Latest tasks", lines([(mark("decide"), "Finish the browser tests<small>qwen3-coder, $4.71 paid</small>", "needs you", ""), (gmark("work"), "Date format for exports<small>gpt-6.2-sol, on a plan</small>", "working", ""), (gmark("work"), "Empty state when an export is empty<small>gemini-4-neon, on a plan</small>", "in review", ""), (gmark("ok"), "Sort exports by date<small>gpt-6.2-sol, on a plan</small>", "yours to merge", "")]), id_="p-wa1c-tasks", end='<a class="link" href="#">All 41</a>')
    limits = wcard("When it may run, and its limits", f'<div class="wh"><div>{hours(WEB, FRONTEND, key="short")}</div><div>' + sets([("Quiet hours", "20:00 to 04:00", 0), ("One run, paid", "$5.00", 1), ("Repairs of one task", "$6.00", 1), ("Turns in a run", "60", 1), ("Waits for an answer", "4h, paused", 1)]) + "</div></div>", id_="p-wa1c-limits", end=btn("Pause until", "", "pause") + '<a class="link" href="#">All settings</a>')
    rest = ways("p-wa1c-rest", [("rerun", "Follow-ups", "on, 3 rounds"), ("flag", "Plan a goal", "its tasks first"), ("info", "What applies to its jobs", "nothing now"), ("key", "What its jobs hold", "2 secrets"), ("pr", "Merging by itself", "8 of 10")])
    w = lambda m, v, sh: f'<li class="setr"><span><b>{m}</b><small>{sh}</small></span><input class="wf-box wf-box--sm ae-n" type="text" aria-label="Weight of {m}" value="{v}"></li>'
    weights = wcard("Change the weights opens this", mix_change([("A", "claude-sonnet-5-5", "plan", 43, 60), ("B", "gpt-6.2-sol", "plan", 29, 20), ("C", "gemini-4-neon", "plan", 14, 10), ("D", "qwen3-coder", "paid", 14, 10)], "Strong") + '<ul class="setl">' + w("claude-sonnet-5-5", 6, "43% now, 60% after") + w("gpt-6.2-sol", 2, "29% now, 20% after") + w("gemini-4-neon", 1, "14% now, 10% after") + w("qwen3-coder", 1, "14% now, 10% after") + "</ul>" +
                    acts(btn("Change it only here", "primary"), btn("Change it for all 4"), btn("Add or take out a model", "", "plus")) + note("Only here makes a copy that belongs to this automation. Runs that started keep their model. pi can suggest it, and only a person changes it."), id_="p-wa1c-weights")
    pick = lambda n, s, p, u, on=False: f'<li><a href="#">{sm("done") if on else sm("layers")}<span>{n}<small>{s}</small></span>{mix_line(p)}<small class="pk-n">{u}</small></a></li>'
    another = wcard("Use another pool opens this", '<ul class="cl cl--say">' + pick("Strong", "every project, in use here", MIX_API, "4 use it", True) + pick("Light", "every project", MIX_TALK, "4 use it") + pick("Reviewers", "every project", MIX_REV, "3 use it") + "</ul>" +
                    says_([("plus", "A pool of its own", "starts as a copy of the one it has"), ("config", "One model", "every run on the same one"), ("eye", "Another pool for its review", "Reviewers now")]) + note("Each says what a run may cost before it is saved: on a plan, and in dollars on OpenRouter."), id_="p-wa1c-another")
    follow = wcard("Follow-ups, opened", '<p class="ask1__t">pi goes back to a pull request it opened when a check fails or it stops merging.</p>' + props([("At most", "3 rounds a task, $6.00 in all"), ("Last 30 days", "7 started, 5 went green")]) + acts(btn("Change", "", "edit"), btn("Put in shadow", ""), btn("Turn off", "ghost")) +
                   says_([("comment", "When it stops and comes to you", "4 reasons: its rounds or its money are used up, the reviewer rejects it, or the same check fails twice")]), id_="p-wa1c-follow")
    just = wcard("Just made", steps_([("done", "Saved", "by ops, 15:41"), ("now", "Its first run", "not yet"), ("to", "What it came to", "")]) + '<p class="ask1__t">It waits for an issue with its label. Try it on one that you pick: at most $3.00.</p>' + acts(btn("Start it on an issue", "primary", "play"), btn("Check an event", "", "search"), btn("Undo", "ghost", "rerun")), id_="p-wa1c-just", sub="how a new automation opens")
    first = wcard("After its first run", steps_([("done", "Saved", "15:41"), ("done", "Its first run", "38 minutes"), ("you", "What it came to", "yours to merge")]) + '<p class="ask1__t"><b>$0.96 at list price, on a plan.</b> Nothing was paid. Its checks pass, and the review found nothing.</p>' + acts(btn("See the run", "", "eye"), btn("Edit", "ghost", "edit")) +
                  note("After 10 runs Last 30 days takes this place."), id_="p-wa1c-first")
    changed = wcard("After a change", '<p class="pg-say">$1.31 a run, was $2.05</p>' + wt([("", False), ("12 runs before", True), ("5 runs since", True)], [["Paid a run", "$2.05", "<b>$1.31</b>"], ["Merged", "9 of 12", "<b>4 of 5</b>"], ["First time right", "8 of 12", "<b>3 of 5</b>"]]) + acts(btn("Put it back", "", "rerun")) +
                    note("On 7 Dec ops set qwen3-coder from 40% to 14%."), id_="p-wa1c-changed", sub="its models, its limits or its instructions")
    applies = wcard("What applies to its jobs, opened", '<p class="ask1__t">Nothing holds a job now. 23 limits apply, in the order pi-dispatch checks them.</p>' + lines([(sm("clock"), "Quiet hours", "open now", ""), (sm("runs"), "Slots", "2 free", ""), (sm("spend"), "Money", "$3.90 left today", "")]) + '<a class="cl-more" href="#">The other 20</a>', id_="p-wa1c-applies")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs you", "The numbers lead, and Latest tasks stands beside them.", ""), state_tile("fix", "It can&#39;t start anything", "One line on top says why, with the one button that helps.", btn("Lower its cap", "")),
        state_tile(None, "Switched off", "One line on top: off since 8 Dec, by sam.", btn("Switch it on", "")), state_tile(None, "Paused until a time", "One line on top: paused until Monday, 08:00, and 3 tasks wait. Its week is dark until then.", btn("Run again now", "", "play")), state_tile(None, "Quiet now", "The title says quiet until 04:00, and how many tasks wait.", btn("Start one now", "")), state_tile(None, "Never ran", "The numbers make place for Start it once.", btn("Start it once", "", "play")),
        state_tile(None, "One model, and no pool", "Its models is one line: the model, what it runs on, what it merged and cost.", btn("Draw from a pool", "", "layers")), state_tile(None, "A pool of its own", "The same panel. It says that no other automation draws from it.", btn("Share it", "")), state_tile("fix", "None of its models can run", "Its bar is an empty outline, with when the first is back and how many jobs wait.", btn("See the jobs", "")), state_tile(None, "Under 10 pull requests of a model", "A dot for each, filled when it merged. No percentage.", ""),
        state_tile(None, "On a schedule", "Its next 7 days stand where the steps are, with the steps under them.", ""), state_tile(None, "Always on", "What it does now, its page and its messages lead (WorkResidentCalm).", "")), id_="p-wa1c-states")
    return calm("Automations", "Fix frontend issues", f'{ptag("web")} When an issue is labelled pi:frontend, pi fixes it in a pull request.', cols2_(ask, did) + models + limits + chain + cols2_(tasks, rest), crumbs=("Automations",), end=onoff("Fix frontend issues") + btn("Edit", "", "edit", sm=False),
                tabs=views(["Overview", "Tasks", "Edit", "Merging", "History"], "Overview", "Automation views"), below=cols2_(just, first) + changed + weights + another + cols2_(follow, applies) + states)


# ---------------------------------------------------------------- a run
def run_calm():
    res = wcard("What came out", '<p class="pg-say">Its pull request waits for your merge</p><p class="ask1__t">The exports page now shows the newest export first. Before, they came in the order they were made.</p>' + lines([(gmark("ok"), "Checks", "9 of 9", ""), (gmark("ok"), "Review", "approved", ""), (gmark("ok"), "Merges cleanly", "", "")]) + acts(btn("Merge #523 on GitHub", "primary", "pr")), id_="p-wrnc-out")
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
                                ("fleet", "Model, machine and memory", "mini1, 1.3 of 4 GiB"), ("box", "Its sandbox", "local"), ("terminal", "Go on in your own terminal", ""), ("git", "Fork", "go on from a turn, another way")])
    states = wcard("In every state", tile_row(
        state_tile("run", "At work", "What pi does now leads, live, with Message pi and Cancel (WorkRunLive).", ""), state_tile("ask", "It asks you", "The question leads, with its answers, as on its task.", ""),
        state_tile("fix", "It failed", "One sentence why, what it had done, and the one button that helps.", btn("Try again", "", "rerun")), state_tile("fix", "It was refused", "Nothing was spent. The limit that stopped it, and its link.", ""), state_tile("fix", "It hung", "The open tool was " + code("bash") + ", for 20 min. " + code("cat") + " waited on a named pipe with nothing at its other end. Under why it was stopped, and the same in its Outcome.", ""), state_tile(None, "One call hung, and it went on", "A line with its checks: A hung call was stopped. " + code("grep") + " waited on a named pipe with nothing at its other end.", ""),
        state_tile(None, "It changed nothing", "pi says why no change was needed.", ""), state_tile(None, "No pictures", "The panel lists the kept files, or is not there.", ""),
        state_tile(None, "It declares no steps", "The phases that pi names, with their time.", ""), state_tile("ready", "It was cut short once", "build3 was away for 42 minutes. $0.04 of the $0.71 went to the minute that pi did again.", ""), state_tile("fix", "The review rejected it", "Its rounds are used up. You say how it ends.", btn("Choose how it ends", "")), state_tile(None, "It went without a helper", code("openai/gpt-5.5") + ": its plan was full. Beside the checks, and the same in its Outcome.", ""), state_tile(None, "No review", "Nobody read the change. The line offers one.", btn("Add one on the automation", "")), state_tile(None, "As a viewer", "Its state, time and cost. No text and no file.", "")), id_="p-wrnc-states")
    return calm("Tasks", "Sort exports by date", f'{ptag("web")} Billing launch', cols2_(res, look) + did + cols2_(found, cost) + rest, crumbs=("Tasks", "Sort exports by date"), here="First run", end=btn("Open the task", "", "chev-r", sm=False) + btn("Run again", "", "rerun", sm=False), below=cols2_(part("WorkRunActions", "p-wra-rerun", "p-wrnc-again", "Run again opens this"), part("WorkRunActions", "p-wra-fork", "p-wrnc-fork", "Fork opens this")) + states)


PHM_CSS = """
.phm { display: grid; gap: 10px; max-width: 420px; } .phm-1 { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border-radius: 16px; background: var(--surface-2); font-size: 14px; line-height: 19px; } .phm-1 small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .phm-1 time { align-self: start; color: var(--ink-muted); font-size: 12px; line-height: 19px; }
"""   # WorkTaskCalm alone
CSS25 = """
 .dm--no i { box-shadow: none; background: var(--failed-tint); color: var(--failed-ink); }
.gon { margin: 0; padding: 0; list-style: none; } .gon > li { display: grid; grid-template-columns: minmax(0, 300px) minmax(0, 1fr); gap: 12px 32px; padding: 18px 0; } .gon > li + li { border-top: 1px solid var(--line); } .gon > li > div b { font-size: 17px; line-height: 23px; } .gon > li > div p { margin: 2px 0 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } #p-wkc-end .st-f { margin-top: 18px; }
@media (max-width: 760px) { .gon > li { grid-template-columns: minmax(0, 1fr); } }
.ak-b { display: flex; flex: none; flex-wrap: wrap; gap: 6px; justify-content: flex-end; width: 250px; } .cl--ask.cl--act .ak-b a.btn { min-width: 0; } @media (max-width: 760px) { .ak-b { width: auto; justify-content: flex-start; margin-left: 30px; } .cl--ask .ak-b a.btn.btn { margin-left: 0; } }
.flt--in { margin-bottom: 8px; } .flt--in .chip:not(.chip--on) { background: var(--surface-2); }
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; } .flt .chip:not(.chip--on) { background: var(--surface); }
.tln .tc__n { color: var(--running-ink); }
.bd { display: grid; grid-template-columns: 330px minmax(0, 1fr); gap: 18px; align-items: start; } .bd__r { display: grid; gap: 18px; min-width: 0; }
.youl { display: grid; gap: 12px; padding: 20px 14px 14px; border-radius: 28px; background: var(--parked-tint); } .youl > .tln__h { padding: 0 8px; font-size: 16px; } .youl ul { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; } .youl > .cl-more { margin: 0 8px 4px; justify-self: start; }
.ak { display: grid; gap: 8px; padding: 16px; border-radius: 18px; background: var(--surface); font-size: 13.5px; line-height: 19px; } .ak p { margin: 0; color: var(--ink-muted); } .ak p b { color: var(--ink); } .ak .ak__h { display: flex; align-items: center; gap: 8px; font-size: 12.5px; } .ak__h > span:last-child { margin-left: auto; }
.ak .ak__q { color: var(--ink); font-size: 16px; line-height: 21px; font-weight: 700; text-decoration: none; } .ak .ak__g { display: flex; gap: 6px; align-items: flex-start; } .ak__g .ic { flex: none; margin-top: 2px; } .ak .tk__acts { flex-wrap: wrap; margin-top: 2px; }
.tln--flat { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--line); } .tln--flat.tln--flat ul { grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); grid-auto-flow: column; } .tln__h .tln__c { display: none; } .tc__a { padding: 0 12px 12px; } .tln li:has(.tc__a) { border-radius: 14px; background: var(--surface-2); }
.abt { display: grid; gap: 8px; } .calm .abt .ny-img { max-width: 420px; margin-bottom: 10px; } .abt p { margin: 0 0 10px; font-size: 14px; line-height: 21px; }
.lns { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; } .tln { display: grid; gap: 8px; align-content: start; min-width: 0; } .tln ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.tln li a:not(.btn) { display: grid; gap: 7px; padding: 12px; border-radius: 14px; background: var(--surface-2); color: var(--ink); text-decoration: none; } .tln li b { font-size: 13.5px; line-height: 19px; font-weight: 650; } .tc__t { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; } .tln small { color: var(--ink-muted); font-size: 12px; line-height: 16px; } .tln .wf-ptag { background: var(--surface); }
.gt { display: inline-flex; align-items: center; gap: 5px; color: var(--ink-muted); font-size: 12px; line-height: 16px; } .gt .ic { flex: none; }
.tcp { display: block; width: 100%; } .tcp__b { fill: var(--surface-3); } .tcp__f { fill: var(--running); }
.hb--wide li { grid-template-columns: 170px minmax(0, 1fr) 24px; } .hb .st { fill: var(--tone); }
.calm #p-wtc-board .wf-card__h { row-gap: 10px; }
.au { display: grid; margin: 0; padding: 0; list-style: none; } #p-wa1c-tasks .cl small { display: block; font-size: 12.5px; line-height: 17px; font-weight: 400; } .au .au-p { gap: 6px; font-size: 13.5px; line-height: 18px; } .au-p b { font-weight: 600; } .au-p small { font-size: 12.5px; line-height: 16px; } .au li { display: grid; grid-template-columns: 44px minmax(0, 1fr) 76px 170px 104px; gap: 16px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); } .au li:first-child { border-top: 0; } .au a { display: grid; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .au small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .au .wf-ptag { justify-self: start; }
button.chip { border: 0; cursor: pointer; font-family: inherit; }
.tp-d.tp-d { font-size: 7px; } .tp-d--on.tp-d--on { fill: var(--ink); font-weight: 700; }
.wf-swb { display: inline-flex; padding: 0; border: 0; background: none; cursor: pointer; }
.dt { display: inline-flex; gap: 5px; justify-content: flex-end; } .dt i { width: 10px; height: 10px; border-radius: 50%; background: var(--ok); } .dt--you.dt--you { background: var(--parked); } .dt--bad.dt--bad { background: var(--failed); border-radius: 2px; } .dt--no.dt--no { background: none; box-shadow: inset 0 0 0 1px var(--line); }
.pw { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; } .pw li { display: grid; grid-template-columns: minmax(0, 1fr) repeat(7, 30px); gap: 6px; align-items: center; justify-items: center; font-size: 14px; line-height: 20px; } .pw li > span { justify-self: start; font-weight: 600; } .pw small { color: var(--ink-muted); font-size: 12px; }
.pw i { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; } .pw--r { background: var(--ok); } .pw--w { box-shadow: inset 0 0 0 2px var(--running); } .pw--x { color: var(--failed-ink); background: var(--failed-tint); } .pw__q { color: var(--ink-muted); } .pw__q > span { font-weight: 500 !important; } @media (min-width: 761px) { #p-wa1c-rest .ways { grid-template-columns: minmax(0, 1fr); } #p-wa1c-rest .ways li + li { border-top: 1px solid var(--line); } } .pw--n { width: 5px !important; height: 5px !important; background: var(--line); }

.wkb { display: block; width: 100%; max-width: 300px; height: auto; } .wkb rect { fill: var(--ok); } .wkb text { font-size: 9px; font-weight: 700; fill: var(--ink); } .wkb .d { font-weight: 500; fill: var(--ink-muted); }
.ba { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; } .ba > figure { margin: 0; }
.way--run li { grid-template-columns: 330px minmax(0, 1fr) 36px; padding: 8px 0; } .way--run li + li:not(#x) { border-top: 1px solid var(--line); } .way--run .mn { text-align: right; font-size: 13px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
@media (max-width: 760px) {
  .flt .seg { width: 100%; box-sizing: border-box; } .flt .seg button { flex: 1 1 auto; padding: 0 6px; font-size: 12.5px; }
  .bd, .lns { grid-template-columns: minmax(0, 1fr); } .bd > * { min-width: 0; } .lns { gap: 14px; } .tln__h .tln__c { display: inline-block; } .tln:not(.tln--open) > ul, .tln:not(.tln--open) > .cl-more { display: none; } .tln--flat { margin-top: 14px; padding-top: 14px; } .hb--wide li { grid-template-columns: 116px minmax(0, 1fr) 20px; }
  #p-wa1c-tasks .cl li:nth-child(n + 4) { display: none; } .pw { gap: 6px; } #p-wac-pools .pl a { padding-block: 9px; } #p-wac-list .au li { padding-block: 7px; } #p-wa1c-steps .sp { gap: 4px; } #p-wa1c-tasks .cl a { padding-block: 9px; } #p-wac-pools .pl__m small { display: none; } #p-wa1c-models .wf-card__h .btn { padding: 0 11px; font-size: 12px; } #p-wa1c-models .wf-card__h .btn .ic { display: none; } .au li { grid-template-columns: 44px minmax(0, 1fr) auto; gap: 8px 14px; } .au .au-p { grid-column: 2 / -1; grid-template-columns: auto 72px auto; gap: 8px; align-items: center; justify-content: start; } .au .dt { display: none; } .pw li { grid-template-columns: minmax(0, 1fr) repeat(7, 22px); gap: 4px; }
  .way--run li { grid-template-columns: minmax(0, 1fr) 36px; } .way--run li > svg { grid-column: 1; }
}
"""
BTSC = ("**Built (#1706), by the rules of #1675**, at `/tasks` and `/parked`. It took the place of WorkBoard and WorkRequests. "
        "As built, the picked request is in the address, so a link opens it. A goal that waits for decisions is a line of the list, and its decisions open in full there. The list says Show for what a protected change needs first. **Built by #1872**: a To do ends with one button under its steps, and one of an always-on automation is answered here too.")
BTKC = ("**Built (#1706), by the rules of #1675**, at `/tasks/<item>`, **with Start it, Tell me when it is done and the next request after Send (#1724)**, and with what a task says that waits for its plan, a sign-in or its machine (#1734), and says it in its own line of steps (#1792), with the time it takes from here and how it ended (#1699). It took the place of WorkTask. "
        "As built, How should this end? and a protected change stand in the place of the request, each with its own buttons, and the answer rule has its own page at `/parked/rules`. Once it ended, its goal stands under the title, a line that was not true has a cross, and one that no review looked at an empty circle. **Built by #1872**: a To do ends with one button under its steps, also one that an always-on automation asked. As built, the page says after Done that pi looks and goes on, and which tasks waited for it; what pi finds there is in its own run.")
PCD = lambda old: PCLM.format(old=old)
# a calm card whose page is built: the issue that built it, and what the page does otherwise than the card draws
BCD = lambda old, issue, note="": f"**Built (#{issue}, part of {CALM_NO}).** It took the place of {old}, on the same address.{' ' + note if note else ''}"
LIST_BUILT = ("**Built (#1710), by the rules of #1675**, at `/automation`, which the old Triggers addresses open too, with the starters at `/automation/starters`. It took the place of the card of #1359. "
              "Where the console differs: Say what you want hands the sentence to the Assistant, and says so where none is set up; Quiet hours in Settings are the windows for everything, a repository or a folder until #1693.")
ONE_BUILT = ("**Built (#1710), by the rules of #1675**, at `/automation/triggers/<row>`, its tab Tasks included. It took the place of the card of #1359. "
             "Where the console differs: Just made and After its first run stand where Last 30 days stands (#1724), and Pause until waits for #1693; machines that load another triggers file, and one that is off or cannot start anything, are said on top.")
README25 = {
    "WorkTasksCalm": rd("Tasks, calm: what needs you, with the first request in full, and the board under it.",
                        "- **The more it needs you, the more it says.** Needs you leads, in purple: the list at the left, and the one you picked in full beside it. The first is open.\n"
                        "- **Your attention** in the list: what holds something up, spends, or can't be taken back. Each has its question, its project, how long it waits and what it holds up, the most urgent on top. **One press**: what one button settles, with that button. It opens in full too. **Not yours yet**: what the council still votes on, and a task that waits for somebody outside, with I have it (#1895, WorkGiveCalm). It is not in the count.\n"
                        "- **A request in full** has what it is about; every picture that came with it, large, each with what it shows; what pi found, with the code or the test that shows it, and its links; each choice with what it does and what it takes; your own words, and keeping the answer; why pi suggests one, what would change its mind, and each vote with its reason; the tasks and the goals it holds up; and what happened until now, with times. A picture opens in full size. A part that a request lacks is not there.\n"
                        "- **An approval** has the same: what came out so far, what more is asked, and what a no leaves you with. **Something to do** has the steps, what to buy and what it costs, and by when.\n"
                        "- **The tab Needs you** has the same list and request on a page of its own, with what you and the council answered today.\n"
                        "- **The board** has the other lanes: In line, Working, In review and Ready to merge. A card is its project, what it waits for, its title, its goal and how far it is. One in Working says what pi is doing now, in a few words. Its number is on hover. A task that is ready to merge has its Merge, and one that waits for a time has Start now. **Done** lies flat under them.\n"
                        "- **On a phone** the list comes first, then the request up to its votes. How it works, what it holds up and what happened are one line that opens. Each lane folds to its name and its number, and Working is open.\n"
                        "- **Search** is the one on top. On this page it narrows the board and Needs you as you type, by number or title. Enter looks everywhere, as on any page.\n"
                        "- **Filters**: one project or all, and one goal with what helps it, all goals or no goal. They narrow the board and Needs you alike. Who works on it, Everyone, pi or People, is on the tab List.\n"
                        "- **On the board, by goal**: one bar for each goal in the colours of the lanes.\n"
                        "- **One row of tabs**: Board, Needs you, List, Timeline. Today there are two rows, and both have a Board.\n"
                        "- **A task opens beside the board** with its steps and its three buttons, and Open the task for the rest.\n"
                        "- **Something to do** has its steps with the place, the page of the shop and the small steps of the work by hand (#1743, WorkTodo). **Done, tell pi** stands right under them, and any other answer beside them (#1872). One of an always-on automation is the same, with its name on the button.\n"
                       "- **Its other states** stand under the page on this card, never on it.",
                        ["p-wtc-you", "p-wtc-board", "p-wtc-goals", "p-wtc-todo", "p-wtc-always", "p-wtc-all", "p-wtc-one", "p-wtc-states"], "What Tasks has today, with each task's goal (#1674).",
                        "The lane Needs you was over four times as high as Working, so most of the page was one lane. Its cards also said the kind twice, the evidence, the run, the cost and what an answer does. The first calm drawing took the lane away and left bare questions. The owner found that too little to decide by: he asked for the lane and for its text. Then a request had two sentences here and the rest on its task, and he missed the details, the images and the story where something is important: when it needs his full attention, more text is right. So one request stands in full, and small ones are a button.\n\n"
                        "**What left the page**: what the council settled is a line in the tab Needs you that opens the council's page. How a request reaches you is behind the ?.\n\n" + BUILT_BOUND, BTSC),
    "WorkTaskCalm": rd("A task, calm: what it asks you, in full, and everything that happened until now.",
                       "- **Before, and after (#1724)**: a message names the project and how many goals it holds up, and opens this request itself. After Send the page says what happens now, offers Tell me when it is done for this one task, and shows the next request. Done names its goal and how many tasks that still needs. A task that is planned has Start it, behind a preview with its automation and the most it may cost.\n"
                       "- **Message pi** and **Stop this task** stand beside the title. Stop asks what should stop: the question, the attempt that runs, or the task. **Keep this answer** makes it a standing answer, so pi does not ask it again.\n"
                       "- **The title is the question**, once. Its project and its goal stand under it.\n"
                       "- **The request in full** leads, as Tasks has it: what it is about, the pictures, what pi found, the choices, the reasons, the votes, and the tasks and goals it holds up with their slack. Nothing of it is folded. Send opens the preview it has today.\n"
                       "- **When is it done?** has the five steps (#1568): Build, Test, Review, You, Merge, and On main in a project that tests main after a merge (#1581). Under them **Done means**: each line that has to be true, with a mark once it is and what proved it. Beside them the time it takes from here (#1699), measured from the last 20 tasks like it, the rounds of three, the cost against its limit, and how long pi keeps its place (#1567).\n"
                       "- **As it goes on** the same part says: done in about 2 hours, later than usual, ready now, or merged and not done yet. Once the task is done its page opens with the day and the time, and each line with its proof.\n"
                       "- **After three rounds** it asks once how the task should end: one last round, smaller, merge it now, or a finish line in your own words. Then it merges or closes.\n"
                       "- **What is settled** has the answers of this task. No run and no review asks one again, unless it names what changed.\n"
                       "- **What happened** is the story: a line for each thing that happened, with its time, who did it and what came of it in one sentence. It begins with who opened the task and who replied. A plan of pi's is not in it, since no run reports one, and what pi read stands beside it, since nothing says when. While pi is at work its own steps are the last lines, and they grow.\n"
                       "- **So far** beside it: how long pi worked, how long it waited for you, and what pi read, with what it found there. Transcript opens the run.\n"
                       "- **The rest of it** is a line each: its automation, its runs, everything that happened, what was checked, its cost with the model and the machine, the answers pi may draft (`/parked/rules`), answering from your own pi, and passing it to someone. Everything that happened has each event with its source, for who looks for a fault.\n"
                       "- **When it waits for something that is not you (#1734)** **When is it done?** leads, its first step waits, and under it stand one headline and one sentence: for a plan, when it goes on by itself; for a sign-in, with the button for it; for its machine, from when it goes on. No other part is added and none says it again. That waiting costs nothing, and that the task ends after 7 days, stand behind the ?. Another model and another machine each open a preview: for this task alone, the most it may cost, and that a new start drops what was kept.\n"
                       "- **When you have to do something (#1743)** each step can be done from where it stands: where it is, the whole command with Copy or the button that opens the page, and what you see then (WorkTodo). Under the last one stands Done, tell pi (#1872): a tick alone tells pi nothing. pi looks if it is there, says so, and goes on, and so does the task that waited for this one.\n"
                       "- **Its other states** stand under the page on this card: a change to a protected file (#1571), a fault it waits for (#1580), an automation that went (#1542), at work, an approval, something to do, a draft of pi's, how it ends, with the council, failed, waits for a merge, done.",
                       ["p-wkc-ask", "p-wkc-done", "p-wkc-way", "p-wkc-pics", "p-wkc-rest", "p-wkc-goes", "p-wkc-end", "p-wkc-settled", "p-wkc-how", "p-wkc-stop", "p-wkc-after", "p-wkc-change", "p-wkc-states"], "What a task's page has today, with its goal and what the goal helps (#1674). The story is the task's own events, each in a sentence. The steps, Done means, the rounds and the settled answers are kept with the task's record today. New is the time from here (#1699).",
                       "About 200 words stood before the first choice, and the question came back in most of them. A person needs what it is about, the choices, what waits, why pi suggests one, and what people said. Each stands here once, in full sentences. The first calm drawing folded the pictures and kept the story behind a line. The owner missed both: on the page of one task there is room for them.\n\n" + BUILT_BOUND, BTKC),
    "WorkAutomationsCalm": rd("Automations, calm: what needs a look, what starts pi, which pools it draws from, and the next 7 days.",
                              "- **Needs a look** leads: what is wrong or waits for you, each with its reason and the one button that helps. It is not there when all is well.\n"
                              "- **What starts pi**: one line for each automation: its switch, its name, what starts it and what pi then does, its project, the pool or the model it draws from, and its last 7 runs as dots. Those used last stand on top.\n"
                              "- **The bar of a pool** on a row is who draws now, blue on plans and ink on OpenRouter, as in WorkPoolMix. An automation on one model has its name.\n"
                              "- **What they draw from**: each pool with who draws now, how much runs on plans and on OpenRouter, what is left out, and which automations use it (#1683). On a phone the bar has the numbers and the sentence is on the pool. Until pools have a name, the pools stand on the rows alone.\n"
                              "- **The kinds** are a filter: on the forge, on a schedule, always on, watching, learning.\n"
                              "- **The next 7 days**: ran, will start, will be refused. Under them the quiet hours, a bar of 24 hours for each day, grey where it waits. **Quiet hours** opens the list, to add, change and pause (WorkQuietHours).\n"
                              "- **Say what you want**: a sentence, and the Assistant drafts it. The templates stand under it.\n"
                              "- **New automation** opens the form, to fill in by hand (WorkAutomationNewCalm). Say what you want is the same with pi's draft in it.\n"
                              "- **The rest of it** is a line each: the map, check an event, the starters with their upgrade and the way back, workflows and dispatchers, the files, and those that are always on. New automation offers a sentence, a template, the form, and a whole file.\n"
                              "- **The switch** of one that is always on pauses and resumes it.\n"
                              "- **Its other states** stand under the page on this card, never on it.",
                              ["p-wac-look", "p-wac-list", "p-wac-pools", "p-wac-week", "p-wac-new", "p-wac-row", "p-wac-more", "p-wac-states"], "The triggers file with each automation's last runs, what waits on it, its schedules and the pause windows (#1359), its pool (#1683), and the outcome of its last 7 runs.",
                              "25 automations in six groups are a list to search, not to read. A person comes here for what is wrong, or to switch or add one. The owner asked on 27 Dec for the models here too: one plan that needs signing in changes what half of the list costs.\n\n" + BOUND, LIST_BUILT),
    "WorkAutomationCalm": rd("One automation, calm: does it do its job, which models do it, its steps, its latest tasks and its limits.",
                             "- **Its first days, and a change (#1724)**: a new automation opens with Start it on an issue, Check an event and the most a first run may cost, and then says what that run came to. After a change of its models, limits or instructions the runs before stand beside the runs since, with Put it back, in the place of Last 30 days. Under 10 runs it draws no conclusion.\n"
                             "- **Its sentence** stands under its name: what starts it and what pi then does. The switch and Edit stand beside it.\n"
                             "- **Needs you**: the first request of its tasks, to answer here with what it is about and why pi suggests an answer.\n"
                             "- **Last 30 days**: merged, first time right, the cost of each, and a bar for each week.\n"
                             "- **Its models**: the pool it draws from and who else uses it; its mix in full (WorkPoolMix), the share you set and who draws now, with what a run may cost on a plan and on OpenRouter; then a line for each model with why it is left out, its runs of 7 days, what it merged for this automation, and what each cost. Under 10 pull requests that is a dot for each, filled when it merged, and no percentage. What is wrong with the pool is one line under them. It is the same panel for a pool of its own, and one line for one model.\n"
                             "- **Change the weights** shows today and after while you type, and asks for whom: only here, which makes a copy, or for all that use it. **Use another pool** has the pools with their mix, a pool of its own, one model, and another pool for its review.\n"
                             "- **Its steps**: from the fix to the merge, on one line. A step that is not set is an outline and opens its field.\n"
                             "- **Latest tasks**: four, on a phone three, with where each is, the model that did it, and whether a plan paid.\n"
                             "- **When it may run, and its limits**: its week, with the hours it is quiet, its runs and now; beside it what a run and the repairs of a task may cost, the turns, and how long pi waits for your answer with its sandbox paused. **Pause until** stops it until a time you pick (#1693). **All settings** opens the tab Edit, which has a line for each (WorkAutomationEditCalm).\n"
                             "- **Its other states** stand under the page on this card, never on it.",
                             ["p-wa1c-you", "p-wa1c-did", "p-wa1c-models", "p-wa1c-weights", "p-wa1c-another", "p-wa1c-steps", "p-wa1c-tasks", "p-wa1c-limits", "p-wa1c-more", "p-wa1c-states"], "The triggers file, its runs and requests (#1359, #1462), its pool with who draws now (#1683), and what each model merged for this automation, from the records Outcomes reads (#1308).",
                             "The Overview had seven panels and about 600 words. A person asks one thing of an automation: does it do its job? Which models do it is a part of that answer, and it stood behind one line until the owner missed it. The tabs Tasks, Edit, Merging and History keep the rest, and a panel under the page names where.\n\n" + BOUND, ONE_BUILT),
    "WorkRunCalm": rd("A run, calm: what came out, how it looks, what pi did and what it took.",
                      "- **What came out** leads: where it stands, what is different now in one or two sentences, the checks, the review, and the one button that comes next.\n"
                      "- **How it looks**: the pictures the run kept, before and after where it has both. The other files are a link.\n"
                      "- **What pi did**: its steps with what came of each, as bars in time.\n"
                      "- **What the review found**: a line for each note, with what it asks.\n"
                      "- **What it took**: paid, list price, turns, and the plan it drew from. Paid and list price are never one sum.\n"
                      "- **Run again** and **Open the task** stand on top. **The rest of it** is a line each: its automation, tool calls, related runs, what the agent could read, what it loaded, the limits it ran under, the model with the machine and its memory, its sandbox, and going on in a terminal.\n"
                      "- **A run that was cut short (#1734)** says so in one line: which machine, for how long, and what the work that was done again cost.\n"
                       "- **Its other states** stand under the page on this card: at work, it asks you, failed, refused, hung (what it waited on, #1850), changed nothing.",
                      ["p-wrnc-out", "p-wrnc-look", "p-wrnc-did", "p-wrnc-review", "p-wrnc-cost", "p-wrnc-rest", "p-wrnc-states"], "What a run's page has today, and the time each step took (#1603).",
                      "Most people want to see what came out. Whoever looks for a fault has all of today's facts a line further.\n\n" + BOUND, BCD("WorkRun and WorkRunActions", 1713, "The old parts keep their names and open from The rest of it. What a run took of a plan's 5 hours is not in its record, so the page does not say it. What a run cut short cost comes with #1734.")),
}
CARDS25 = [
    ("WorkTasksCalm", 1900, 1440, "Tasks, calm: what needs you, with the first request in full, and the board under it", "Tasks, calm", tasks_calm),
    ("WorkTaskCalm", 1900, 1440, "A task, calm: what it asks you, in full, and everything that happened until now", "Export limit, Tasks", task_calm),
    ("WorkAutomationsCalm", 1700, 1440, "Automations, calm: what needs a look, what starts pi, which pools it draws from, and the next 7 days", "Automations, calm", automations_calm),
    ("WorkAutomationCalm", 1700, 1440, "One automation, calm: does it do its job, which models do it, its steps, its latest tasks and its limits", "Fix frontend issues, calm", automation_calm),
    ("WorkRunCalm", 1700, 1440, "A run, calm: what came out, how it looks, what pi did and what it took", "Sort exports by date, a run", run_calm),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS25:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + (POOL_CSS + HOURS_CSS if "Automation" in name else REQ_CSS + (OWN_CSS if name == "WorkTaskCalm" else "") if "Task" in name else "") + CSS25 + (PHM_CSS + DO_CSS + END_CSS if name == "WorkTaskCalm" else DO_CSS + END_CSS if name == "WorkTasksCalm" else ""))
        if name in README25:
            readme(name, README25[name])
    print("work first, the pages of every day, calm, written")
