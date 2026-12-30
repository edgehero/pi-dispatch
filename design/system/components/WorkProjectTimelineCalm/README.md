A project's Timeline, calm: what is done when, and what holds it up?

**Built (#1792).** Every address of the page from before still opens what took its place.

**How a person uses it.**
- **What is done when**: the goals with their day and slack, then each task by its title. A bar is solid until now and dashed after it, as on the Timeline of Projects (WorkTimelineCalm). Those on the way to a goal have a line around them.
- **How a day is worked out** stands behind the ?: pi's own days first, else 3 days for each in the order of the roadmap.
- **Your answer moves this**: the question that holds up the most.
- **What waits on what** opens the drawing with every arrow. A task is dragged there by its name, up or down its lane, with Undo. A press on a task opens its page.
- **The same, as a table** is behind a line, for who can't use the drawing.
- The lanes, the goals and how the roadmap is kept stay on the tab Roadmap. They stood under the timeline too.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wptc-chart`, `p-wptc-you`, `p-wptc-rest`, `p-wrm-timeline`, `p-wptc-move`, `p-wptc-table`, `p-wptc-states`.

**The server provides.** As today: the roadmap with its forecasts, what the forge says blocks an item, and the goals with their slack (`roadmap-timeline.mjs`).

**Why it works this way.** Its legend had 13 marks and four sentences on what a forecast is, and the whole roadmap stood under it.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
