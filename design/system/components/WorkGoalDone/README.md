A goal whose work is done: when it was completed, whether it holds, and when it is proven, with its subgoals.

**Built (#1723)**, at `/goals/<id>`, which draws this page once a goal is completed. As built, the question whether it is completed and the panel of a broken part stand on WorkGoalPage, since the goal is open then; the merge before a break is named where a test of main found it; Is this completed is asked of a person who may answer, and never of a viewer; and a proven goal has no panel of the 7 days any more, since the strip says it.

**How a person uses it.**
- **The strip** says it first: started, completed and proven, each with its day. A step that is still to come says from when, and why. The same strip stands on top of every goal (WorkGoalPage).
- **Does it hold?** has the 7 days as seven boxes: what happened on each, today with a blue edge, and the day it is proven. A passed test is needed once, so the page says whether there was one. Test main now runs it.
- **Its subgoals**: each with its own two steps and days. The goal is completed on the day of the last one, and proven on the day the last one is.
- **What it took**: tasks, days, what was paid, how often it waited for a person, and how often its day moved.
- **What happened**: completed and proven are lines of their own, with the day and what made it so.
- **Its parts**: the weeks of each part (WorkProgressCalm). Proven has the same two checks there.
- **The rest of it**: a task given to it now does not take it back. A new subgoal does, and its preview says so first.
- **One check, then two.** Completed is a light green mark with one check. Proven is a full green one with two. The word stands beside it wherever there is room, and is the mark's name for a screen reader.
- **When a part breaks** the goal is open again, with the day, the merge before it and the repair. The first time stays in What happened.
- **What a person said** is Completed, you said so. It never becomes proven, since nothing tests it.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-goal-track`, `p-wgd-held`, `p-wgd-subs`, `p-wgd-took`, `p-wgd-story`, `p-wgd-parts`, `p-wgd-rest`, `p-wgd-kept`, `p-goal-track`, `p-wgd-broke`, `p-goal-track`, `p-wgd-said`, `p-wgd-asks`, `p-wgd-states`.

**The server provides.** The day each goal and subgoal was completed and proven, from the same record as What happened; the state of its parts and their tests (#1668), which decide both; the number of days a part needs to be proven, so the two never differ.

**Why it works this way.** Reached covered two things: ready since this morning, and good for weeks. A person who plans the next goal wants to know the second, and a person who waits for this one the first. The day a goal has is the day it is completed, since that is what its slack counts to; the proof comes at least 7 days later.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
