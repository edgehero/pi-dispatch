"""The page of a goal whose work is done (#1723), 28 Dec.

The owner on 28 Dec: goals have to be on the roadmap, and it has to be clear when they are completed and when they are proven, for
subgoals too. goals.py has the two marks, the strip and the days, and the Roadmap with the goals above their subgoals. WorkGoals and
WorkGoalPage draw a goal that is on its way. This is the one that got there: when it was, whether it holds, and what became of each of
its subgoals. It is a goal with subgoals, so it also shows how those add up."""
from gen_work40 import *
import progress as pg

GDN = ("**Built (#1723)**, at `/goals/<id>`, which draws this page once a goal is completed. As built, the question whether it is completed and the panel of a broken part stand on WorkGoalPage, since the goal is open then; the merge before a break is named where a test of main found it; "
       "Is this completed is asked of a person who may answer, and never of a viewer; and a proven goal has no panel of the 7 days any more, since the strip says it.")
ENDS.update({"kept": ("proven", "7 Dec", "14 Dec", 7), "broke": ("", "again by 12 Dec", "from 19 Dec", 0)})

DAYS7 = [("Tue 8", "ok", "a test passed"), ("Wed 9", "now", "nothing broke"), ("Thu 10", "", ""), ("Fri 11", "", ""), ("Sat 12", "", ""), ("Sun 13", "", ""), ("Mon 14", "end", "proven")]


def days7():
    """The 7 days a completed goal has to hold: what happened on each, today, and the day it ends."""
    glyph = {"ok": ic("done", "ic ic--sm"), "now": ic("done", "ic ic--sm"), "end": gicon("proven"), "": ""}
    return '<ol class="d7">' + "".join(f'<li class="d7-{k or "to"}"><i aria-hidden="true">{glyph[k]}</i><b>{d}</b><small>{"today, " if k == "now" else ""}{w}</small></li>' for d, k, w in DAYS7) + "</ol>"


def sub_rows():
    """Its subgoals, each with the two steps."""
    return '<ul class="gsub">' + "".join(f'<li><a href="#">{gmark(s[4])}<span><b>{s[1]}</b><small>{s[6]} tasks done</small></span></a>{goal_ends(s[0])}</li>' for s in DONE) + "</ul>"


def goal_done():
    held = wcard("Does it hold?", '<p class="pg-say">2 of 7 days, and nothing broke</p>' + days7() + '<p class="ask1__t">One test of main has to pass in these days. One did, on 8 Dec.</p>' + acts(btn("Test main now", "", "play")), id_="p-wgd-held", help_="Proven")
    subs = wcard("Its subgoals", sub_rows(), id_="p-wgd-subs", sub="2 of 2 completed, 1 proven", end='<a class="link" href="#">Roadmap</a>')
    story = wcard("What happened", happened([("8 Dec", "work", "A test of main passed", "it tried both parts", "1 of 7 days"), ("7 Dec", "done", "This goal is completed", "Rate limits hold was the last", "3 days early"), ("2 Nov", "proven", "Webhooks arrive is proven", "", "1 of 2 proven"), ("26 Oct", "done", "Webhooks arrive is completed", "", "1 of 2 completed"), ("12 Oct", "made", "ops made this goal", "", "by 10 Dec")]),
                  id_="p-wgd-story", end='<a class="link" href="#">Everything</a>')
    took = wcard("What it took", '<p class="wk__tot"><span><b>8</b> tasks</span><span><b>56</b> days</span><span><b>$9.60</b> paid</span></p>' + props([("It waited for you", "3 times, 2 days"), ("Its day moved", "never"), ("Tasks since", "none")]), id_="p-wgd-took")
    P = dict(pg.PARTS["api"])
    parts = wcard("Its parts", pg.weeks_head(small=True).replace("pg-r--h", "pg-r--h pg-r--sm") + f'<ul class="pg-rs pg-rs--sm">{pg.lane("Rate limits", P["Rate limits"], small=True)}{pg.lane("Webhooks", P["Webhooks"], small=True)}</ul>', id_="p-wgd-parts", end='<a class="link" href="#">Progress</a>')
    rest = ways("p-wgd-rest", [("done", "Completed when", "both subgoals are"), ("tag", "What belongs to it", "2 subgoals"), ("issue", "Give it a task", "it stays completed"), ("plus", "Add a subgoal", "it opens again"), ("flag", "Help another goal", ""), ("cancel", "End it", "")])
    kept = wcard("On Mon 14 Dec it opens with this", track("12 Oct", "kept", "3 days early", "7 days, 2 tests passed") + note("Proven stands under its name too. It leaves the Roadmap for the line 3 proven goals, and stays on Goals under Proven."), id_="p-wgd-kept")
    broke = wcard("When a part breaks", track("12 Oct", "broke", "one repair to go") + say("<b>Rate limits broke on 10 Dec, 14:20.</b> The test of main failed after acme/api#178 was merged. pi repairs it.", "failed", "fix") +
                  acts(btn("Open the part", ""), btn("Open the repair", "ghost", "chev-r")) + note("Its 7 days start again once the part works. The page keeps the first time in What happened."), id_="p-wgd-broke")
    said = wcard("When you said it", f'<p class="pg-say">Completed, you said so on 7 Dec</p><p class="ask1__t">Nothing tests it, so it does not become proven by itself.</p>' + acts(btn("Give it a part", "", "plus"), btn("Take it back", "ghost", "rerun")), id_="p-wgd-said")
    asks_ = wcard("When its last task is done, and it has no part", '<p class="pg-say">All 6 tasks are done. Is this goal completed?</p>' + acts(btn("Completed", "primary", "done"), btn("Not yet", ""), btn("Give it a part", "ghost", "plus")) + note("It stands on the goal&#39;s own page, once. It is not in Needs you: nothing waits for it."), id_="p-wgd-asks")
    states = wcard("In every state", tile_row(
        state_tile("fix", "7 days, and no test passed", "Completed since 7 Dec, and it waits for a test. Only a passed test makes it proven.", btn("Test main now", "", "play")),
        state_tile(None, "The project has no test of main", "On GitLab and Azure DevOps nothing tests main after a merge, so it stays Completed, and says why.", btn("Set up a test", "")),
        state_tile(None, "A task since", "1 task since, api#190. The goal stays completed.", ""),
        state_tile(None, "A new subgoal", "It opens again: 2 of 3 completed. The preview of the new subgoal says so first.", ""),
        state_tile(None, "It helps a goal", "It helps stands beside its subgoals, as on the page of any goal.", ""),
        state_tile(None, "From before the upgrade", "What was Reached by its parts is Proven, on the same day. What you said was reached is Completed.", ""),
        state_tile(None, "As a viewer", "Both steps, their days and the counts. No goal&#39;s name and no task.", "")), id_="p-wgd-states")
    return calm("Goals", SAFE[1], f'{ptag("api")} Completed on 7 Dec, 3 days early', track("12 Oct", "safe", "3 days early") + held + cols2_(subs, took) + story + parts + rest, crumbs=("Goals",), end=btn("Change it", "", "edit", sm=False),
                below=kept + broke + cols2_(said, asks_) + states, lead=WHAT["safe"])


CSS41 = """
.d7 { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; margin: 14px 0 12px; padding: 0; list-style: none; } .d7 li { display: grid; gap: 2px; padding: 12px 12px 10px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); font-size: 14px; line-height: 19px; align-content: start; } .d7 small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.d7 i { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; margin-bottom: 6px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink-faint); } .d7-ok.d7-ok, .d7-now.d7-now { background: var(--ok-tint); box-shadow: none; } .d7-ok i, .d7-now i { background: var(--ok); color: var(--on-ok, var(--surface)); box-shadow: none; } .d7 .d7-now { box-shadow: inset 0 0 0 2px var(--running); } .d7-to b { color: var(--ink-muted); font-weight: 600; }
.gsub { margin: 0; padding: 0; list-style: none; } .gsub > li { display: grid; grid-template-columns: minmax(0, 1fr) 190px; gap: 12px; align-items: center; } .gsub > li + li { border-top: 1px solid var(--line); } .gsub a { display: flex; align-items: center; gap: 12px; color: var(--ink); text-decoration: none; } .gsub a > span { display: grid; } .gsub a b { font-size: 15px; line-height: 20px; } .gsub a small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
#p-wgd-kept .gk, #p-wgd-broke .gk { padding: 6px 0 12px; box-shadow: none; background: none; }
@media (max-width: 760px) { .d7 { grid-template-columns: minmax(0, 1fr); gap: 6px; } .d7 li { grid-template-columns: 24px 62px minmax(0, 1fr); gap: 10px; align-items: center; padding: 6px 10px; } .d7 i { margin: 0; } .gsub > li { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 10px 0; } .gsub .ge { grid-template-columns: minmax(0, 1fr); padding: 8px 0 0 36px; } }
"""
CARDS41 = [("WorkGoalDone", 3000, 1440, "A goal whose work is done: when it was completed, whether it holds, and when it is proven, with its subgoals", "The API is safe to build on, Goals", goal_done)]
HOW41 = """- **The strip** says it first: started, completed and proven, each with its day. A step that is still to come says from when, and why. The same strip stands on top of every goal (WorkGoalPage).
- **Does it hold?** has the 7 days as seven boxes: what happened on each, today with a blue edge, and the day it is proven. A passed test is needed once, so the page says whether there was one. Test main now runs it.
- **Its subgoals**: each with its own two steps and days. The goal is completed on the day of the last one, and proven on the day the last one is.
- **What it took**: tasks, days, what was paid, how often it waited for a person, and how often its day moved.
- **What happened**: completed and proven are lines of their own, with the day and what made it so.
- **Its parts**: the weeks of each part (WorkProgressCalm). Proven has the same two checks there.
- **The rest of it**: a task given to it now does not take it back. A new subgoal does, and its preview says so first.
- **One check, then two.** Completed is a light green mark with one check. Proven is a full green one with two. The word stands beside it wherever there is room, and is the mark's name for a screen reader.
- **When a part breaks** the goal is open again, with the day, the merge before it and the repair. The first time stays in What happened.
- **What a person said** is Completed, you said so. It never becomes proven, since nothing tests it.
- **Its other states** stand under the page on this card, never on it."""

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS41:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + ENDS_CSS + TIME_CSS + pg.PROGRESS_CSS + CSS41)
    readme("WorkGoalDone", rd("A goal whose work is done: when it was completed, whether it holds, and when it is proven, with its subgoals.", HOW41, panels_of("WorkGoalDone"),
                              "The day each goal and subgoal was completed and proven, from the same record as What happened; the state of its parts and their tests (#1668), which decide both; the number of days a part needs to be proven, so the two never differ.",
                              "Reached covered two things: ready since this morning, and good for weeks. A person who plans the next goal wants to know the second, and a person who waits for this one the first. The day a goal has is the day it is completed, since that is what its slack counts to; the proof comes at least 7 days later.\n\n" + BOUND, GDN))
    print("work first, a goal that is done, written")
