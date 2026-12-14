A project's roadmap: the goal and its path, Now, Next and Later, the timeline to the goal, what changed this morning and why, what waits for you, and how it is kept.

**Planned (#1352).** Not built. Decided by the owner on 9 Dec: one layout, so this page replaces the old one where it stands.

**How a person uses it.**
- **Goal**: how much is merged, the slack, what is on its path.
- **Now, Next, Later**: each task with its lane badge.
- **Timeline**: forecasts to the goal date, dependencies (solid from the forge, dashed from the flow), blocked hatched, parked stalled, the path and its slack, and other projects that wait on this one; 2 weeks or to the goal.
- **Waiting for you** and **What changed this morning**, each move with its reason and Undo. A request the project's council looked at (#1242) says what it came to, with the way to its votes. One a member flagged says Flagged by the council beside the triangle, leaves out the flow's reason, and recommends neither answer. One whose council's record cannot be read says that.
- **How this roadmap is kept**: the mode (off, advise, keep, drive), what it may change alone, its limits, when it runs, its pinned issue, and drive's shadow record. Last update opens WorkRoadmapRun.

**Panels.** `p-wrm-goal`, `p-wrm-lanes`, `p-wrm-timeline`, `p-wrm-waiting`, `p-wrm-changed`, `p-wrm-keep`.

**The server provides.** The roadmap flow's items, goals and moves (#1254), work records (#1309), forecasts from outcomes (#1308).

**Why it works this way.** It replaces RoadmapPage, RoadmapGantt, RoadmapSettings, RoadmapStates and RoadmapLists with one project tab.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
