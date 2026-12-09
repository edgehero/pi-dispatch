Home's run timeline, expanded: runs by project or machine left of now, what waits right of now, zoom and history, and a run on hover.

**Planned (#1352).** Not built. One of the eight largest carry-over items, drawn whole because the owner decided on 9 Dec that they get cards before the builds start. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback.

**How a person uses it.**
- **The chart**: completed, running, waiting for you, failed, refused, a slot held; in line with arrows and delay gaps.
- **Controls**: rows by project or machine, 1h, 3h, 24h, earlier, later, zoom, Now, Expand; project chips with counts.
- **A run on hover or focus**, and Runs as a list.

**Panels.** `p-wrt-chart`, `p-wrt-hover`, `p-wrt-states`.

**The server provides.** Runs and jobs in a window (`timeline-client.mjs`), their states, waits and dependencies.

**Why it works this way.** It keeps the Overview's run timeline whole, opened from Home.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
