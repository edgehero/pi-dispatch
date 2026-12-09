A project's roadmap as a timeline (#1254, asked for on 6 Dec): forecasts, dependencies, what is blocked and parked, and the path to a goal date.

**Built:** #1254 built the Timeline view of the Roadmap tab: every item of Now, Next and Later as a bar (its forecast, or an estimate in the roadmap's order), what it depends on as an arrow, and what holds it (parked, held, being worked). The owner's question of 7 Dec built what waits for a person (a resident's question about an item, the flow's `waitsFor`) and Done (14 days). The stuck list and the path to a goal date come with its later parts.

**How a person uses it.**
- **The chart** is a Gantt per lane: done and running bars to today, forecasts after it. A parked item is a solid bar up to today and a dashed one after, stalled until a person answers. An item blocked by a parked or failed one is hatched. Arrows are dependencies: solid from the forge (blocked by, sub-issues), dashed when the flow proposed them; amber when they come from a stuck item. Bars with a dark outline are on the path to a goal date, drawn as a diamond with its slack.
- **What waits for a person** is parked whatever asks it: a run of the item, a resident's question that names it (#160: the cue's words and the resident, for an operator), or the flow's update saying it waits (#149, a pull request waiting for your review). Each is drawn from the day it began waiting, never as "starts when a Now slot frees", and what is after it says so (#151).
- **Done (14 days)**, at the bottom: every item closed in the last 14 days as a finished bar, solid in the ok tone as done is in the legend (#1289), from where the roadmap first held it (else when it was opened) to when it closed, with a check (merged, done) or a cross when it was closed as not planned, dotted and uncoloured.
- **Other projects that wait on this one** show as outlined rows, so a cross-project dependency is visible from both sides.
- **Blocked and parked** lists what is stuck, what it holds up and whether it is on a goal's path, with Decide for a parked one.
- **Path to the billing launch** lists the chain to the goal date and its slack.

**Panels.** `p-gantt-chart`, `p-gantt-stuck`, `p-gantt-path`, `p-gantt-goals`.

**The server provides.** As RoadmapPage, and for each item its forecast (start and days, from the plan, checked against similar runs' durations), the forge's dependency links, the flow's proposed ones, what it waits for (a parked run, a resident's open question about it, the flow's `waitsFor`) and since when, each goal date from the goals, and the items closed in the last 14 days with when and how each was closed.

**Who sees what.** Operators read titles, which resident asks about an item, and whom the flow says it waits for in its own words. Viewers see refs, bars, arrows and the counts, "waits for a person", and what was done.

**Why it works this way.**
- A forecast is a claim: the flow's estimate, bounded by the contract, never a promise. Done and running bars are facts.
- "Blocked" means stuck behind a parked or failed item, not merely later than planned work, so it stays rare enough to act on.
- The chart is drawn by the console's own timeline library (vis-timeline, served by the console and never a CDN), so the console's CSP holds; a phone, or a page whose script did not load, shows the same forecasts as a table.

**Fixture note.** As RoadmapPage. Every date and forecast is sample data.
