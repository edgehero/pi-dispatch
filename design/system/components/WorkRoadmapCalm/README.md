A project's Roadmap by goal: what each goal has in Now, Next and Later, and what a move does to the goals.

**Planned (#1674, drawn by the rules of #1675).** Not built. It takes the place of WorkRoadmap once it is, on the same address, and that card goes. Today a roadmap has one goal for all of it, and no item says which goal it is for.

**How a person uses it.**
- **A row for each goal** this project works on, the one that ends first on top, with its day, its slack and the goals it helps. **The last row** has the items without a goal.
- **Now, Next, Later** are the lanes of today, with the same limit and the same order. Dragging an item sideways moves it to another lane, and to another row gives it another goal. Each item also has a Move menu.
- **A move says what it does to the goals** before it is confirmed: each goal's slack before and after. A goal without a change is not named.
- **pi suggests** one move, the one that helps the goals most, with the same effect beside it. It never moves what a person placed.
- **Changed today**: each move of the roadmap's flow with the goal it was for. All, with Undo, opens the last update (WorkRoadmapRun).
- **The rest of it** is a line each: how the roadmap is kept (Off, Advise, Keep, Drive), its last update, Edit goals, its plans, the open decisions, and what the council flagged. Update now stands on top.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wrc-road`, `p-wrc-tip`, `p-wrc-changed`, `p-wrc-own`, `p-wrc-more`, `p-wrc-states`.

**The server provides.** The roadmap as the store holds it, with each item's goal (#1674); each goal's path and slack; the slack again with one item in another lane, which is a sum over the forecasts the roadmap holds and no model call.

**Why it works this way.** Goals say why and by when. The roadmap says what and in which order. Apart, a person has to keep both in mind. Together, the goal's day orders the roadmap, and the roadmap's forecasts say whether the goal is reached in time.

**What left the page**: the decisions stand in Needs you and on their goal, a plan is a goal with its tasks in its row, the timeline has its own page, and how the roadmap is kept is a line under The rest of it.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
