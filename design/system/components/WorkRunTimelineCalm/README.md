Home > Timeline, calm: what has been worked on, and what comes next?

**Built (#1721), by the rules of #1675**, at `/timeline`. It took the place of the card of #1356, whose anchor still opens the chart. Where the console differs: at most 8 lines of projects or machines, each with at most four rows of bars, then a line that says how many more and leads to them; a title is an operator's, and everyone else reads the task's number; a time of your own opens the old browser of all runs in the same place. A project has at most two lines of reviews under its others, or one where more than six projects ran; each request that waits has its own line here, for its title (#1884).

**How a person uses it.**
- **The chart** has a line for each run, by project or by machine, each with its title and never with its id alone. Left of now it ran, right of now it is in line.
- **Reviews** are teal and always the last line of their project, each with the title of what was reviewed (#1884). The bar you pick says what the review found.
- **The bar you picked** opens under it, with its steps.
- **Why the next ones wait**: one line each.
- Earlier, Later and Now move it. A person who wants a list has Runs as a list.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wrtc-chart`, `p-wrtc-one`, `p-wrtc-wait`, `p-wrtc-rest`, `p-wrtc-rv`, `p-wrtc-xall`, `p-wrtc-xhover`, `p-wrtc-xstates`.

**The server provides.** The day's runs, what runs, waits and asks from the snapshot, and older runs from each machine's history for a day or 7 (`timeline-window.mjs`).

**Why it works this way.** It had 20 controls above the chart, and its bars named runs by their id.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
