A project's roadmap: the goal and its path, Now, Next and Later, the timeline to the goal, what changed this morning and why, what waits for you, and how it is kept.

**Planned (#1352).** Not built. Decided by the owner on 9 Dec: one layout, so this page replaces the old one where it stands.

**How a person uses it.**
- **Goal**: how much is merged, the slack, what is on its path.
- **Now, Next, Later**: each task with its lane badge, and how full Now is. An item that a plan placed (#1310) carries the mark **from a plan**, for every role.
- **A plan** (`p-wrm-plan`, #1310), made in New task: its words, how many of its tasks are done, its state (open, done or closed), who confirmed it and when, its date, until when it keeps moving, which of its tasks stand in Now, which the plan moves there next by itself, and how one is started. **Open the plan** opens the whole record (WorkGoal). **Close plan** shows its preview first: it moves nothing back, closes no issue and stops no run, and has no undo. Two open plans are two of these, the newest first; with none, nothing is drawn. A viewer reads the state, the counts and the references, never the plan's words or its date. It is called a plan here, never a goal: the goals on this page are the project's own, a setting of its roadmap, with their path and slack, and a plan leaves them as they are.
- **Timeline**: forecasts to the goal date, dependencies (solid from the forge, dashed from the flow), blocked hatched, parked stalled, the path and its slack, and other projects that wait on this one; 2 weeks or to the goal.
- **Waiting for you** and **What changed this morning**, each move with its reason and Undo. A request the project's council looked at (#1242) says what it came to, with the way to its votes. One a member flagged says Flagged by the council beside the triangle, leaves out the flow's reason, and recommends neither answer. One whose council's record cannot be read says that.
- **How this roadmap is kept**: the mode (off, advise, keep, drive), what it may change alone, its limits, when it runs, its pinned issue, and drive's shadow record. Last update opens WorkRoadmapRun.

**Panels.** `p-wrm-goal`, `p-wrm-lanes`, `p-wrm-plan`, `p-wrm-timeline`, `p-wrm-waiting`, `p-wrm-changed`, `p-wrm-keep`.

**The server provides.** The roadmap flow's items, goals and moves (#1254), a plan and which items it placed (#1310), work records (#1309), forecasts from outcomes (#1308).

**Why it works this way.** It replaces RoadmapPage, RoadmapGantt, RoadmapSettings, RoadmapStates and RoadmapLists with one project tab.

**Added for #1310.** The mark on an item and the plan in short, from the carry-over list. The plan is WorkGoal's, confirmed this morning, so its four items stand in Now and Next here, in the order it gave them, after what was there. Now says its limit, 5 here: it was full after the plan, and the request to move api#170 says that it would go past it.

**One roadmap for api on every card.** Now holds api#131, api#165, api#160 and the plan's two; Next holds six, api#147 first. api#165 is the task at work that the board, Home and the project's page draw, so it stands in Now, and api#147 waits in Next, as Home says.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
