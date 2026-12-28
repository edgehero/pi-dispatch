"""Three requests that still had the old look, calm and by the rules of every request (#1675), 28 Dec: jobs that stop for one fault, a
change to a protected file, and main that still fails after three rounds.

The owner on 28 Dec: did you check all the pages now? They were not. These three had been counted by their words alone, and a request in
full was not counted at all. Each had its own look: no purple ground, no picture and no story."""
from gen_work37 import *


# ---------------------------------------------------------------- Needs you > one fault
def fault_calm():
    row = lambda t, p, w: f'<li><a href="#">{sm("clock")}<span>{t}<small>{w}</small></span>{ptag(p)}</a></li>'
    waits = wcard("What waits", '<ul class="cl cl--say">' + "".join([row("Sort the export list", "web", "stopped at 02:10, goes first"), row("Return 404 for a deleted key", "api", "stopped at 02:31"), row("Show the next invoice date", "billing", "stopped at 02:58"), row("Keep the filter after a reload", "web", "in line since 03:05")]) + "</ul>" +
                  '<a class="cl-more" href="#">4 more</a>', id_="p-wflc-waits", sub="8 tasks, in this order")
    then = wcard("When a job gets through", steps_([("to", "One job tries", "Sort the export list"), ("to", "It gets through", "the fault is over"), ("to", "All 8 go on", "in their old order"), ("done", "This closes", "you get one message")]), id_="p-wflc-then")
    set_ = wcard("When it steps in", sets([("The same fault in a row", "3 times", 1), ("The first try after", "30 minutes", 1), ("Then a try every", "60 minutes", 1)]), id_="p-wflc-set", end='<a class="link" href="#">Change</a>')
    rest = ways("p-wflc-rest", [("info", "What stops, for which fault", "a machine, a plan, a forge"), ("eye", "Where else it shows", "Home, the board, the issue"), ("fleet", "Open mini1", "its page")])
    return calm("Tasks", ASKS["fault"][3], "", own("fault", "p-wflc-ask", title=False) + waits + then + set_ + rest, crumbs=("Tasks", "Needs you"), here="mini1",
                below=below("WorkFault", "p-wfl-", [("well", "well", "Let all of them go on opens this, and when it works again"), ("share", "share", "What stops, for which fault, opened"), ("where", "where", "Where else it shows, opened"), ("set", "setall", "Change opens this"), ("states", "states")], "p-wflc-"))


# ---------------------------------------------------------------- a task > a change to a protected file
def change38_calm():
    later, mine = ("later", ""), ("later", "yours, on GitHub")
    done_ = wcard("When is it done?", chain([("done", "once"), ("back", "no database"), later, ("you", "a protected file"), mine]) + '<div class="st-2"><div><h3 class="dm-h">Done means <small>1 of 2 true</small></h3>' +
                  ends([("yes", "The export has tests for each format", "6 tests, on #184"), ("to", "They pass in CI", "")]) + '</div><div class="st-f"><p class="dm-w"><b>About 40 minutes</b> after you approve</p>' + fact("Rounds", "0 of 3") + fact("Paid", "$0.41 of $2.00") + "</div></div>", id_="p-wacc-done", help_=CHAIN_HELP)
    then = wcard("After you approve", steps_([("git", "One commit", "on #184, in your name"), ("to", "Its checks run", "2 hours at most"), ("to", "pi goes on", "in a new run"), ("to", "Merge", "yours")]), id_="p-wacc-then")
    after = wcard("Once you approved", steps_([("done", "One commit", "7c2e9b4, by ops, 15:41"), ("now", "Its checks run", "12 of 31 tests"), ("to", "pi goes on", "in a new run"), ("to", "Merge", "yours")]) + acts(btn("Tell me when it is done", "", "comment"), btn("Take it back", "ghost", "rerun")) +
                  lines([(mark("ask"), "Next: which site hosts the changelog?", f'{ptag("docs")}8 more', "")]), id_="p-wacc-after")
    no = wcard("Once you declined", '<p class="pg-say">pi goes on without it</p><p class="ask1__t">The 6 tests stay on #184, and CI does not run them. pi says so on the pull request, with your reason.</p>' + acts(btn("Ask for something else", "", "comment"), btn("Open the task", "ghost", "chev-r")), id_="p-wacc-no")
    rest = ways("p-wacc-rest", [("shield", "What it can reach", "how each kind of line is read"), ("chain", "How it travels", "who moves each step on"), ("done", "Applied", "none yet on this task"), ("bolt", "Its automation", "Fix api issues"), ("runs", "Runs of this task", "1"), ("config", "Cost, model and machine", "$0.41 paid")])
    return calm("Tasks", "Run the export tests in CI", f'{ptag("api")} its pull request is #184', own("ci", "p-wacc-ask") + done_ + then + rest, crumbs=("Tasks",), here="Run the export tests in CI", end=btn("Message pi", "", "comment", sm=False) + btn("Stop this task", "", "cancel", sm=False),
                below=cols2_(after, no) + below("WorkApproveChange", "p-wac-", [("preview", "preview", "Approve and apply opens this"), ("done", "applied"), ("reach", "reach", "What it can reach, opened"), ("how", "how", "How it travels, opened"), ("states", "states")], "p-wacc-"))


# ---------------------------------------------------------------- a project > main
MERGES = [("ok", "#514", "Prices with three decimals", "11:40", "broke it, and pi fixed it by 12:16"), ("no", "#517", "A typo in the readme", "13:30", "needs no test"), ("bad", "#518 and #519", "A faster CSV, and Pay with a saved card", "14:09", "main fails since 14:51"),
          ("to", "#523", "Sort exports by date", "", "waits"), ("to", "#531", "Filter controls for exports", "", "waits")]


def main_calm():
    ics = {"ok": "done", "no": "minus", "bad": "attention", "to": "clock"}
    line = '<ol class="mln">' + "".join(f'<li class="mln--{k}"><i>{ic(ics[k], "ic ic--sm")}</i><a href="#"><b>{n}</b><span>{t}</span></a><small>{f"{w}, " if w else ""}{s}</small></li>' for k, n, t, w, s in MERGES) + "</ol>"
    merged = wcard("What was merged today", line, id_="p-wamc-merged", sub="oldest first", end='<a class="link" href="#">Every merge</a>')
    how = wcard("How pi checks main", sets([("After a merge into", "main", 0), ("That changes", "src/**, package-lock.json", 1), ("With the skill", "deploy-check, on staging", 1), ("One at a time with", "staging-stack", 1), ("At most", "$2.00 a run", 1)]), id_="p-wamc-how", end='<a class="link" href="#">Change</a>')
    while_ = wcard("While main fails", '<ul class="setl">' + swrow("Hold merges of those files", "other merges go on") + swrow("Let pi fix it first", "with Fix frontend issues, three rounds at most") + swrow("Say it on open pull requests", "as a status", on=False) + "</ul>", id_="p-wamc-while")
    rest = ways("p-wamc-rest", [("done", "Two ways to prove it", "a skill, or the checks on main"), ("info", "What waits, and what does not", "5 cases"), ("issue", "On a task&#39;s page", "a sixth step: On main"), ("bolt", "Deploy web to staging", "the automation"), ("runs", "Open the fix", "web#549")])
    return calm("web", "main of web", f'{ptag("web")} fails since 14:51', own("main", "p-wamc-ask") + merged + f'<div class="nt nt--even"><div class="nt-l">{how}</div><div class="nt-l">{while_}</div></div>' + rest, crumbs=("Projects", "web"), here="main", end=btn("Test main now", "", "play", sm=False), tabs=views(PROJECT_TABS, "Overview", "Project views"),
                below=below("WorkAfterMerge", "p-wam-", [("main", "works", "When main works"), ("fails", "fixing", "While pi fixes it, and nothing needs you"), ("task", "task", "On a task&#39;s page, opened"), ("set", "set", "Change opens this"), ("ways", "prove", "Two ways to prove it, opened"), ("rules", "rules", "What waits, and what does not, opened"), ("states", "states")], "p-wamc-"))


# ---------------------------------------------------------------- a task > several questions at once
def questions_calm():
    later, mine = ("later", ""), ("later", "yours, on GitHub")
    ask = own("limits", "p-wqc-ask", story=False)
    place = f'<div class="pk" id="p-wqc-place" data-panel>{ic("pause", "ic ic--sm")}<span><b>pi keeps its place for 23h 34m.</b> It uses nothing while you think.</span>{btn("Keep a day longer", "")}{btn("Free it now", "ghost")}</div>'
    done_ = wcard("When is it done?", chain([("you", "3 questions"), later, later, later, mine]) + '<div class="st-2"><div><h3 class="dm-h">Done means <small>0 of 3 true</small></h3>' + ends([("to", t, "") for t in LINES131]) + '</div><div class="st-f"><p class="dm-w"><b>About 3 hours</b> after your answers</p>' + fact("Most took", "2 to 5 hours") + fact("Rounds", "0 of 3") + "</div></div>", id_="p-wqc-done", end='<a class="link" href="#">Change these lines</a>', help_=CHAIN_HELP)
    rest = ways("p-wqc-rest", [("done", "What is settled", "1 answer, from 6 October"), ("clock", "What happened", "since 30 November"), ("runs", "Runs of this task", "1"), ("bolt", "Its automation", "Triage new api issues"), ("config", "Cost, model and machine", "$0.12 at list price"), ("terminal", "Answer from your own pi", "")])
    row = lambda q, a: f'<li><span>{q}<b>{a}</b></span>{btn("Change", "ghost", "edit")}</li>'
    full = lambda k, i, t: f'<section class="wf-card" id="{i}" data-panel><div class="wf-card__h"><h2>{t}</h2></div>{request(k)}</section>'
    r3 = dict(FULL["start"], steps=[("ok", "Limit", "Per API key"), ("ok", "At the limit", "Refuse, and say when"), ("ok", "Start", "On 1 February"), ("on", "Check and send", "3 of 3 answered")])
    check_ = wcard("The last step", steps_of(r3) + '<ul class="qck">' + row("What does the export limit count?", "Per API key") + row("What happens at the limit?", "Refuse, and say when") + row("When does the limit start?", "On 1 February, with a mail to customers first") + "</ul>" +
                   '<label class="field__check"><input type="checkbox">Use them for other tasks of api too</label>' + acts(btn("Send 3 answers", "answer", "comment", sm=False)) + note("pi goes on where it stopped. It can&#39;t ask one of these again, unless it says what changed."), id_="p-wqc-check")
    return calm("Tasks", ASKS["export"][3], f'{ptag("api")} Exports are stable', ask + place + done_ + rest, crumbs=("Tasks",), end=btn("Message pi", "", "comment", sm=False) + btn("Stop this task", "", "cancel", sm=False),
                below=full("start", "p-wqc-none", "A question where pi suggests nothing") + check_ + full("end", "p-wqc-end", "When pi stops by itself") + below("WorkQuestions", "p-wq-", [("pause", "pause", "pi keeps its place, in every state"), ("settled", "settled", "What is settled, opened"), ("again", "again", "A settled question that comes back"), ("done", "lines", "Change these lines opens this"), ("states", "states")], "p-wqc-x"))


CSS38 = """
.rq-at { display: inline-flex; align-items: center; gap: 6px; padding: 1px 9px; border-radius: 999px; background: var(--surface-2); color: var(--ink); font-size: 13px; line-height: 20px; font-weight: 600; }
.rq .diff { margin: 0; } .rq .rq-3 code { overflow-wrap: anywhere; }
.mln { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 6px 0 0; padding: 0; list-style: none; } .mln li { position: relative; display: grid; align-content: start; gap: 2px; padding-right: 18px; font-size: 14px; line-height: 19px; } .mln i { position: relative; z-index: 1; display: grid; place-items: center; width: 34px; height: 34px; margin-bottom: 8px; border-radius: 50%; background: var(--surface-3); color: var(--ink-muted); }
.mln li:not(:last-child)::before { content: ""; position: absolute; top: 16px; left: 34px; right: 0; border-top: 2px solid var(--line-strong); } .mln a { color: var(--ink); text-decoration: none; } .mln a:hover b { text-decoration: underline; } .mln b { display: block; font-weight: 700; } .mln span { display: block; } .mln small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mln--ok i { background: var(--ok); color: var(--surface); } .mln--bad i { background: var(--failed); color: var(--surface); } .mln--bad small { color: var(--failed); font-weight: 600; } .mln--to i { background: none; box-shadow: inset 0 0 0 1.5px var(--line-strong); } .mln .mln--bad:not(:last-child)::before, .mln .mln--bad ~ li:not(:last-child)::before { border-top-style: dashed; }
.qs { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; margin: 2px 0 4px; padding: 6px; border-radius: 18px; background: var(--surface-2); list-style: none; } .qs a { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 10px; align-items: center; height: 100%; padding: 9px 12px; border-radius: 13px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .qs i { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--line-strong); font-size: 13px; font-style: normal; font-weight: 700; } .qs b { display: block; } .qs small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 17px; } .qs--on a { background: var(--surface); box-shadow: inset 0 0 0 2px var(--parked); } .qs--on i { background: var(--parked); color: var(--surface); box-shadow: none; } .qs--ok i { background: var(--ok); color: var(--surface); box-shadow: none; }
.pk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 18px; border-radius: 18px; background: var(--surface); font-size: 14.5px; line-height: 21px; } .pk > span { flex: 1; min-width: 220px; } .qck { margin: 16px 0; padding: 0; list-style: none; } .qck li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 0; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: 14px; line-height: 20px; } .qck b { display: block; color: var(--ink); font-size: 15px; }
@media (max-width: 760px) { .qs { grid-auto-flow: row; gap: 2px; } .qs a { padding: 7px 10px; } .mln { grid-auto-flow: row; } .mln li { grid-template-columns: 34px minmax(0, 1fr); gap: 0 12px; padding: 0 0 14px; } .mln i { grid-row: 1 / 3; margin: 0; } .mln li:not(:last-child)::before { top: 34px; bottom: 0; left: 16px; right: auto; border-top: 0; border-left: 2px solid var(--line-strong); } }
"""
CSS_ALL38 = ALL_CSS + CSS33 + CSS34 + CSS35 + CSS36 + CSS37 + CSS38
CARDS38 = [("WorkQuestionsCalm", 9000, 1440, "A task that asks several things at once, calm: one question after another, and one answer that sends them all", "Several questions at once, calm", questions_calm),
           ("WorkFaultCalm", 4600, 1440, "One fault stops several jobs, calm: one request, what waits, and what happens when it is over", "One fault, calm", fault_calm),
           ("WorkApproveChangeCalm", 5400, 1440, "A task that asks for a change to a protected file, calm: the lines, what they can reach, and your answer", "A change to a protected file, calm", change38_calm),
           ("WorkAfterMergeCalm", 7600, 1440, "Does main still work, calm: what was merged, what waits, and the one question when pi can't fix it", "main after a merge, calm", main_calm)]
GUIDES38 = lambda: {
    'WorkQuestionsCalm': rd('A task that asks several things at once, calm: what does pi need from me, and am I done?',
       "- **The steps** stand on top of the request: each question with what pi suggests or with your answer, and the last one checks and sends them together. Nothing goes to pi before that.\n- **One question at a time**, by the rules of every request: a picture, what pi checked, each choice, and why pi suggests one. Take pi's suggestions answers those where it has one, and leaves the others to you.\n- **Where pi suggests nothing**, nothing is picked and the button waits, as on a To do. It says why.\n- **pi keeps its place** is one line with its two buttons.\n- **When is it done?** is the part that every task has.\n- **How should this task end?** is a request too, asked once, after rounds that found nothing new.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkQuestionsCalm'), 'What WorkQuestions has today (#1566, #1567, #1568).',
       'It had its own look, and the calm page of a task said of it only that there is one question after another.' + '\n\n' + BOUND, PCD('WorkQuestions')),
    'WorkFaultCalm': rd('One fault stops several jobs, calm: what broke, and what do you want to do about it?',
       "- **The request** follows the rules of every request: the purple ground, its mark, the machine it is about, a picture, what changed just before, each choice with what it does, and what happened. It is about a machine and not about a project, so the machine stands in the place of the project.\n- **The picture** has a line for each machine. A person sees in one look that mini1 stopped just after the change, and that mini2 works.\n- **If you do nothing** says what it costs to wait, and when pi-dispatch tries again by itself.\n- **What waits**: the tasks in the order in which they go on, the one that tries first on top.\n- **When a job gets through** is what follows, in four steps. Nobody has to press Retry for a single task.\n- **When it steps in**: the three numbers. Change opens them.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkFaultCalm'), "What WorkFault has today (#1580). The picture is drawn from the runs of both machines, which pi-dispatch keeps.",
       'It had its own look: a red mark on white, three boxes of facts, and the story beside a preview that nobody had opened.' + '\n\n' + BOUND, PCD('WorkFault')),
    'WorkApproveChangeCalm': rd('A task that asks for a change to a protected file, calm: what are the lines, what can they reach, and is it right?',
       "- **The request** follows the rules of every request. The lines stand in it, open, since they are what you approve. What they can reach is worked out by pi-dispatch and never by pi, so it stands where another request says why pi suggests an answer. pi suggests nothing here.\n- **When is it done?** is the part that every task has: the steps, Done means, and about when.\n- **After you approve**: one commit in your name, its checks, and pi goes on.\n- **The rest of it**: how each kind of line is read, who moves each step on, and what was applied before.\n- **Once you approved (#1734)** the same steps show where it is, with Tell me when it is done, Take it back and the next request. **Once you declined** it says what pi does without the change.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkApproveChangeCalm'), 'What WorkApproveChange has today (#1571).',
       'The lines stood in the middle of 7 panels, and the answers came after them, far apart.' + '\n\n' + BOUND, PCD('WorkApproveChange')),
    'WorkAfterMergeCalm': rd("A project's main, calm: does it work, what broke it, and what waits?",
       "- **A page of its own**, behind the line about main on the project's Overview. That line stays one line there.\n- **The request** leads, and only after three rounds. It has a picture of the fault, what each round showed, and what waits for your answer. While pi still fixes it, nothing here is purple.\n- **What was merged today** is a line in time: green works, red broke it, grey needs no test, a ring waits. A dashed line starts where main fails.\n- **How pi checks main**, and **While main fails**: the settings of the automation that does it, with its three switches.\n- **The rest of it**: two ways to prove it, what waits and what does not, the sixth step on a task, and the fix.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkAfterMergeCalm'), "What WorkAfterMerge has today (#1581), on the project's page and on the automation's. New is the address: they come together on one page.",
       'It was two panels on two pages, and its question had words but no picture and no story.' + '\n\n' + BOUND, PCD('WorkAfterMerge')),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS38:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL38)
    for name, text in GUIDES38().items():
        readme(name, text)
    print("work first, three requests by the rules, calm, written")
