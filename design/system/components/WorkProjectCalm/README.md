A project's Overview, calm: what is off, what waits for you, what it works toward, and what works.

**Built (#1708), by the rules of #1675**, at `/projects/<id>`, but for this. **Planned (#1723)**: a goal that is completed and not proven yet. It took the place of WorkProject. As built, Board stays on Tasks, filtered to the project, and the view a person chose to open the project with stands whole among the six panels.

**How a person uses it.**
- **What is off** is one line on top, and only then.
- **Needs you**: the first request of this project, to answer here with what it is about and why pi suggests an answer, and the others as lines that say what they are about.
- **Its goal**: the one that waits for you or ends first, what it is for, the goals it helps by name, and its first open tasks. How many more there are, and how many other goals, is one line.
- **What works**: the newest picture, how many parts work, and each part with its mark. Progress has the weeks (WorkProgressCalm).
- **Next**: the next three items of its roadmap, each with its goal.
- **Delivered**: merged, the cost of each and what was reverted in 30 days, what was paid this week against its limit, and the goals that were completed or proven in those days.
- **Its tabs** are all in sight: Overview, Board, Roadmap, Progress, Timeline, Runs, Knowledge, Skills, its own views and Settings. A phone scrolls them.
- **The rest of api** is a line each: how work runs, its health targets, its council, what it knows, the week, and a new view.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wprc-off`, `p-wprc-you`, `p-wprc-goal`, `p-wprc-works`, `p-wprc-next`, `p-wprc-done`, `p-wprc-rest`, `p-wprc-states`.

**The server provides.** What a project's Overview had on 28 December 2026, with the goals of #1674 and the parts of #1668.

**Why it works this way.** The Overview had 13 panels, so nothing led. These six answer how the project is; the rest has pages of its own.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
