Every project's roadmap on one timeline (#1254, asked for on 6 Dec): the Timeline tab of Projects (#1257).

**Built:** #1254 built every project's roadmap on one timeline: each project's items as bars in its row, what depends on what as arrows across projects, and what holds each item (parked, held, being worked); the owner's question of 7 Dec, what waits for a person and Done (14 days). The parked and blocked lists and a goal's path come with its later parts.

**How a person uses it.**
- **Every roadmap**: each project as a swimlane with its Now and Next items, dependencies across projects as arrows, the goal dates as diamonds. The project filter and **Only what is blocked or parked** narrow it.
- **Done (14 days)**, at the bottom: every project's items closed in the last 14 days, as finished bars in the ok tone (#1289), with a check, or a cross for one closed as not planned, dotted and uncoloured.
- **Central lists** (RoadmapLists): each list a header row of its own under the projects, marked as a list, its items of Now, Next and Later drawn as their projects' bars in the list's order, each saying its project and its lane on the list, with the arrows between them. A table under the chart names each list's items; one with no bar (not on its project's Now, Next or Later) says so.
- **Parked across the fleet**: every parked item, what it waits for, what it holds up and whether it is on a goal's path, most impact first, with Decide.
- **Blocked**: every item stuck behind a parked or failed one, and for how long.
- **Path to the billing launch**: the chain across projects to a goal date, and its slack.

**Panels.** `p-timeline-chart`, `p-timeline-parked`, `p-timeline-blocked`, `p-timeline-path`.

**The server provides.** Every project's roadmap in force with its forecasts and dependency links, the parked requests and what they hold up, computed from the links.

**Who sees what.** As RoadmapGantt.

**Why it works this way.** A parked request in one project can stall a goal in another; only a fleet view shows that chain. What a parked item holds up is computed from dependency links, so the most consequential decision is first.

**Fixture note.** Every project's items, dates and links are sample data.
