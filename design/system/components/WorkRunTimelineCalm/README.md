Home > Timeline, calm: what has been worked on, and what comes next?

**Planned (#1675).** Not built. It takes the place of WorkRunTimeline once it is, on the same address, and that card goes.

**How a person uses it.**
- **The chart** has a line for each run, by project or by machine, each with its title and never with its id alone. Left of now it ran, right of now it is in line.
- **The bar you picked** opens under it, with its steps.
- **Why the next ones wait**: one line each.
- Earlier, Later and Now move it. A person who wants a list has Runs as a list.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wrtc-chart`, `p-wrtc-one`, `p-wrtc-wait`, `p-wrtc-rest`, `p-wrtc-xall`, `p-wrtc-xhover`, `p-wrtc-xstates`.

**The server provides.** What WorkRunTimeline has today (#1356), and the summary of it on Home (#1476).

**Why it works this way.** It had 20 controls above the chart, and its bars named runs by their id.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
