Projects > Timeline: every project on one timeline, dependencies across projects, what is parked and what it holds up, what is blocked, and the path to a goal with its slack.

**Built (#1363).** Projects > Timeline at `/projects/timeline`, in these panels and this order, drawn by the server in the marks a project's Roadmap tab draws, with the old ProjectsTimeline card's controls: the project filter and Only what is blocked or parked over the chart, each a link; each central list's band under the projects, with its table; Done (14 days) at the foot, a check or a cross; under Needs you what each holds up, followed down every arrow and across projects, the most first, with Decide where the console takes the answer; and under Blocked how long the person up its chain has waited. As built it draws otherwise: no goal row, no goal's diamond and no bar outlined on a path, and the path's panel a tile that names #1308 (no goal has a date in projects.json, and its slack needs forecasts from outcomes); the range To the end in place of To the goal, and the chart's title Every project; a title only where pi-dispatch worked on the item (an operator's); what each item in Needs you waits for in its kind's words rather than the question's own (a viewer reads a person); the chart drawn for at most 16 weeks, 12 items a band and 96 in all, the rest in its table; and an estimate in each project's own order where a forecast is missing, so an item may be drawn starting before another project's item it waits on ends.

**How a person uses it.**
- **The chart**: each project's tasks with forecasts; dependencies from the forge solid, from the roadmaps dashed; blocked hatched; parked stalls what follows.
- **The path** to the goal and its slack, **Parked** with what each holds up, **Blocked** with what it waits for.

**Panels.** `p-wtl-chart`, `p-wtl-path`, `p-wtl-parked`, `p-wtl-blocked`.

**The server provides.** Each project's roadmap and forecasts (#1254), work records (#1309), forge dependencies.

**Why it works this way.** It keeps ProjectsTimeline (the fleet's roadmap timeline) whole.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
