A project's Roadmap by goal: what each goal has in Now, Next and Later, and what a move does to the goals.

**Built (#1674), by the rules of #1675**, at `/projects/<id>/roadmap`, but for this. **Planned (#1723)**: the goals above their subgoals, When at the end of every row, and a goal that stays until it is proven. As built, a row is a subgoal that names what it helps, and a reached one goes. It took the place of the card of #1363, whose other parts are drawn as they were: each stands on the page only while its line under The rest of it, or a link from before, names it. As built it draws otherwise: a title only where pi-dispatch worked on the item (the roadmap keeps no issue text), else its reference; the first 8 goals and 6 items of a goal in a lane, with a link to the rest; what is not planned, Add and Make a new item behind a line of their own; the timeline as a tab beside this one; **pi suggests** from what the roadmap's flow asked to move, so where it asked nothing the panel is not there, and Move it opens the preview; where no task of the project has a goal yet, a goal counts all of Now and Next, and its row says so.

**How a person uses it.**
- **Each goal stands above its subgoals**, the one that ends first on top, with its slack, a mark for each subgoal, and how many are completed and proven. A subgoal of this project has a row with its items. Those of other projects are a link. One that helps two goals stands under the first and is named under the other. **The last row** has the items without a goal.
- **When** closes every row, the goal's and each subgoal's: the day it is completed and the day it is proven. An outline is still to come and says by when or from when. Between the two it counts the 7 days.
- **A goal stays here** until it and all of its subgoals are proven. After that it is part of the last line. A row whose tasks are done says how many, and opens them.
- **With the mouse on a task its goal stays**: its row, and the goals that one helps. The rest steps back, and a small sheet under the lane names the goal, its day and what it helps. On a goal it is the other way round: everything that helps it stays. The keyboard does the same. Nothing stands only there: on a phone, without a mouse, the goal stands above its tasks as always.
- **Now, Next, Later** are the lanes of today, with the same limit and the same order. Dragging an item sideways moves it to another lane, and to another row gives it another goal. Each item also has a Move menu.
- **A move says what it does to the goals** before it is confirmed: each goal's slack before and after. A goal without a change is not named.
- **pi suggests** one move, the one that helps the goals most, with the same effect beside it. It never moves what a person placed.
- **Changed today**: each move of the roadmap's flow with the goal it was for. All, with Undo, opens the last update (WorkRoadmapRun).
- **The rest of it** is a line each: how the roadmap is kept (Off, Advise, Keep, Drive), its last update, Edit goals, its plans, the open decisions, and what the council flagged. Update now stands on top.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wrc-road`, `p-wrc-tip`, `p-wrc-changed`, `p-wrc-rest`, `p-wrc-own`, `p-wrc-plan`, `p-wrc-kept`, `p-wrc-decisions`, `p-wrc-states`.

**The server provides.** The roadmap as the store holds it, with each item's goal (#1674); each goal's path and slack; the slack again with one item in another lane, which is a sum over the forecasts the roadmap holds and no model call.

**Why it works this way.** Goals say why and by when. The roadmap says what and in which order. Apart, a person has to keep both in mind. Together, the goal's day orders the roadmap, and the roadmap's forecasts say whether the goal is completed in time.

**What left the page**: the decisions stand in Needs you and on their goal, a plan is a goal with its tasks in its row, the timeline has its own page, and how the roadmap is kept is a line under The rest of it.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
