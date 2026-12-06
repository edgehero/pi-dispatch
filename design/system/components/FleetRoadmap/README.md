Every project's roadmap on one timeline (#1254, asked for on 6 Dec): Fleet's Roadmaps tab.

**Proposed by #1254.** Nothing on this card is built yet; the owner questions on #1254 decide what is.

**How a person uses it.**
- **Every roadmap**: each project as a swimlane with its Now and Next items, dependencies across projects as arrows, the goal dates as diamonds. The project filter and **Only what is blocked or parked** narrow it.
- **Parked across the fleet**: every parked item, what it waits for, what it holds up and whether it is on a goal's path, most impact first, with Decide.
- **Blocked**: every item stuck behind a parked or failed one, and for how long.
- **Path to the billing launch**: the chain across projects to a goal date, and its slack.

**Panels.** `p-fleetmap-tabs`, `p-fleetmap-chart`, `p-fleetmap-parked`, `p-fleetmap-blocked`, `p-fleetmap-path`.

**The server provides.** Every project's roadmap in force with its forecasts and dependency links, the parked requests and what they hold up, computed from the links.

**Who sees what.** As RoadmapGantt.

**Why it works this way.** A parked request in one project can stall a goal in another; only a fleet view shows that chain. What a parked item holds up is computed from dependency links, so the most consequential decision is first.

**Fixture note.** Every project's items, dates and links are sample data.
