Goals over time: every goal with its subgoals, what happened to each and when, and how they hang together.

**Built (#1674, #1723)**, at `/goals`. As built, What pi proposes and Organise with pi each open under the rows, by pi suggests or the button in the head, and What pi may do stands under Organise with pi. It has one switch more than the card, first in the table: whether pi looks by itself, which is what costs money. A new goal and what it helps are one line of a proposal, since neither stands without the other.

**How a person uses it.**
- **Over time** is the first tab: a row for each goal, with its projects, its state, its own day and its slack. It is made for many. What needs you, is late or ends first stands on top, 8 goals at most, then how many more. The filters are All, Needs you, Late, On time, No day, Completed and Proven, and one project. A goal that is completed or proven stands under those that are not.
- **Subgoals** stand under their goal, once you open it, and theirs under them. The first goal is open. A closed one says how many it has. A subgoal that helps two goals has a row under each, and it is the same subgoal.
- **The bar is the goal's life**: blue while it was worked on, purple while it waits for you, red while it was late, light green since it is completed, full green since it is proven. From today on it is dashed until its own day, or until the day it is proven. The line is today.
- **The marks are what happened**: it or a subgoal was completed (one check) or proven (two checks), its day moved, it went back or got late. A mark opens the line that says it.
- **What happened** says the same in words, the newest first: when, what, which goal, why, and what it did to the goal's slack. It can show one kind alone. The 5 latest stand here, Earlier has all of them by month. An event comes from the record, never from a sentence that pi makes up.
- **The tab Map** shows how goals hang together: subgoals on the left, the goals they help on the right, a line for each help. A subgoal that helps two goals stands once, with two lines.
- **A subgoal** is its state, its name, its day or since when, how many of its items stand in Now on the roadmap, and its project. **A goal** is its name, what it is for, its day, its slack and how many subgoals are completed and proven.
- **A line has the state's colour**: what waits for you is the thickest, what has not started is dashed.
- **On a phone** a row has its bar under its name, and the map is a list. There a shared subgoal stands under each goal it helps and says which other one.
- **What holds them up**: the requests and tasks that hold up a goal, the one that holds up the most goals first.
- **pi suggests**: how the goals could be organised better, the first one to look at here: tasks without a goal, a new subgoal, a link, another day. **Organise with pi** asks for a look at all of it.
- **What pi proposes** is one set of changes, each to keep or leave out, with what it does to the goals' slack. One Confirm, one Undo. The same set comes from the Assistant.
- **What pi may do** is a person's to set, a kind of change at a time, as a roadmap's is. Giving a task a goal is on, since it starts nothing and has an Undo. pi never says that a goal is completed or proven, and only a person ends one.
- **Proposed by a session** (#1912) is new goals that a session in a terminal prepared for you, where you let it under Settings > Access: whose session, the words it says you gave, and a box for each goal with all it holds. Preview, Not now and one Undo, as for pi's. Only a person who changes things sees it.
- **New goal** asks for a name, what it is for in one sentence, a day if there is one, and the goals it helps, more than one if you like. A preview and a Confirm follow. A link can fill it in (#1912): the form then says so, and says what of the link could not be.
- **Three levels** at most: a goal, its subgoals and theirs. 8 subgoals under one goal at most. There is no limit on goals.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wgl-time`, `p-wgl-news`, `p-wgl-map`, `p-wgl-holds`, `p-wgl-tips`, `p-wgl-proposal`, `p-wgl-may`, `p-wgl-asked`, `p-wgl-new`, `p-wgl-when`, `p-wgl-states`.

**The server provides.** Each goal with its day and the goals it helps; each goal's state from its tasks, its parts (#1668) and its subgoals; its slack over that path; the tasks that have no goal. What happened: each change of a goal's state, day or slack is kept with its time, who did it and the task behind it.

**Why it works this way.** The same work often serves two goals. Drawn once with two lines, one late subgoal shows at a glance what it holds up. A task belongs to one goal, and the goal is what helps several, so nothing is counted twice.

The map led until 27 Dec. With two goals it reads well, with fourteen it is a knot, and it never said what happened or when. The owner missed exactly that, so time leads and the map is a tab.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
