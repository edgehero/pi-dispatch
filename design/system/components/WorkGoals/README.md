Goals: every goal, its subgoals, and which subgoal helps more than one goal.

**Planned (#1674).** Not built. Today a project has one goal at most, a name and a day; projects share one by its name; no goal is part of another, and no task says which goal it is for.

**How a person uses it.**
- **The map**: subgoals on the left, the goals they help on the right, a line for each help. A subgoal that helps two goals stands once, with two lines.
- **A subgoal** is its state, its name, its day or since when, how many of its items stand in Now on the roadmap, and its project. **A goal** is its name, what it is for, its day, its slack and how many subgoals are reached.
- **A line has the state's colour**: what waits for you is the thickest, what has not started is dashed.
- **On a phone** it is a list. A shared subgoal stands under each goal it helps and says which other one.
- **What holds them up**: the requests and tasks that hold up a goal, the one that holds up the most goals first.
- **pi suggests**: how the goals could be organised better, the first one to look at here: tasks without a goal, a new subgoal, a link, another day. **Organise with pi** asks for a look at all of it.
- **What pi proposes** is one set of changes, each to keep or leave out, with what it does to the goals' slack. One Confirm, one Undo. The same set comes from the Assistant.
- **What pi may do** is a person's to set, a kind of change at a time, as a roadmap's is. Giving a task a goal is on, since it starts nothing and has an Undo. pi never says that a goal is reached, and only a person ends one.
- **New goal** asks for a name, what it is for in one sentence, a day if there is one, and the goals it helps, more than one if you like. A preview and a Confirm follow.
- **Three levels** at most: a goal, its subgoals and theirs. A subgoal with subgoals of its own opens them on its page. 8 subgoals under one goal at most.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wgl-map`, `p-wgl-holds`, `p-wgl-tips`, `p-wgl-proposal`, `p-wgl-may`, `p-wgl-new`, `p-wgl-when`, `p-wgl-states`.

**The server provides.** Each goal with its day and the goals it helps; each goal's state from its tasks, its parts (#1668) and its subgoals; its slack over that path; the tasks that have no goal.

**Why it works this way.** The same work often serves two goals. Drawn once with two lines, one late subgoal shows at a glance what it holds up. A task belongs to one goal, and the goal is what helps several, so nothing is counted twice.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
