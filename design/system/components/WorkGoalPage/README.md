One goal: what waits for you, what it still needs, what happened until now, and which goals it helps.

**Built (#1674, #1723, #1724)**, at `/goals/<id>`. As built, a goal without a task has Plan its tasks and Give it a task where what it still needs stands, and Undo on the day it was made.

**How a person uses it.**
- **The strip on top** is the goal from its start to its proof: started, completed, proven, each with the day it was or is to be. Completed is the day the goal has, and what its slack counts to. Proven comes at least 7 days later.
- **Its project** stands beside its day, under the name, and then what the goal is for, in the sentence of the person who made it.
- **It waits for you** leads, with what it is about, what pi suggests and why, and the answers. It is not there when nothing waits.
- **It helps**: each goal it helps, with its projects and one mark for each of that goal's subgoals.
- **What it still needs**: its open tasks as bars in time, by the lane of the roadmap they stand in, with today, the goal's own day, and how many are done. Roadmap opens its row. A goal with subgoals has those here instead. A task without a forecast has no bar and says so.
- **What happened**: a line for each thing that changed the goal, the newest first, with its day, who or what did it, why, and what it did to the slack. Beside it the days of slack from the day it was made until today: a step down is where it lost time. On a phone the 3 newest stand here. Everything opens all of it, with the tasks that were merged.
- **Its parts**: the newest picture and the last 10 weeks of the parts it is about (WorkProgressCalm).
- **The rest of it** is a line each: when it is completed and proven, what belongs to it, what it cost, Plan its tasks, Give it a task, helping another goal, saying it is completed, and End it. Change it stands on top.
- **A goal that was just made** opens with Plan its tasks. That opens New task with the goal filled in: pi drafts up to 8 tasks, and a person confirms them. **A goal whose work is done** is WorkGoalDone.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-goal-track`, `p-wgp-ask`, `p-wgp-helps`, `p-wgp-needs`, `p-wgp-story`, `p-wgp-works`, `p-wgp-rest`, `p-wgp-just`, `p-wgp-more`, `p-wgp-parent`, `p-wgp-states`.

**The server provides.** The goal with its path and slack; its first request, as Needs you has it; its cost, counted once.

**Why it works this way.** A person opens a goal to see what it waits for. Whether to believe its day depends on how it went until now, so that stands here too. The rest is a line at the foot of the page.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
