A project's roadmap (#1254): your goals, the Now, Next and Later lanes kept by an AI flow, what changed this morning and why, what waits for you, and drive's state.

**Built:** #1254 built the Roadmap tab: the lanes, pins, what waits for you, the goals and settings. Drive, Update now and the timeline come with its later parts.

**How a person uses it.**
- **Goals** are yours: a few lines the flow steers by. It may only propose a change, as a request.
- **The lanes**, across the page's whole width (#1291), with Waiting for you, Drive and Goals in a row under them: Now (being worked, with a limit), Next (in order), Later, and Not planned (folded). Each item shows its ref, its title from the issue, the flow's one line reason, its status (parked, a pull request, running, blocked, next to start) and pi-dispatch's facts (spent so far, what similar runs cost). A flag marks an item you pinned: the flow never moves it.
- **Each status in its tone** (#1289), with its glyph and words, so the colour is never the only sign: parked purple, running blue, an open pull request green with the pull request glyph, blocked yellow with the chain (never red, which says a run failed), pinned grey with the flag.
- **The repository filter** narrows a project with several repositories to one. **Lanes or Timeline** switches to the Gantt view (RoadmapGantt).
- **Waiting for you**: roadmap changes the flow may not make alone, as requests on Parked (#1238). The project's council settles them when roadmap is in its mandate.
- **What changed this morning**: each change of the last update with its reason and result: applied, a request, or refused (a pinned item).
- **Drive**: in shadow it records which Now item it would start next; switched on, it starts it.
- **Update now** runs the flow at once (a paid job, with a preview).

**Panels.** `p-roadmap-goals`, `p-roadmap-lanes`, `p-roadmap-waiting`, `p-roadmap-changes`, `p-roadmap-drive`.

**The server provides.** The roadmap in force (lanes, order, pins, reasons), each item's facts from run records and the forge (state, runs, pull request, parked request, spend, similar runs' cost, blocked by), the last update's changes and results, the project's roadmap requests, drive's state.

**Who sees what.** Operators read titles, reasons and goals, escaped. Viewers see refs, lanes, statuses and pi-dispatch's facts: titles are forge text and reasons model text (REQ-CONSOLE-SECURITY, as #1239 amends it).

**Why it works this way.**
- The judgement is the flow's and the facts are pi-dispatch's, as the portfolio manager splits them: deciding what matters is not the harness's job.
- Three marks say who wrote each line: the issue, the flow, or pi-dispatch.
- A pin is the person's last word: no update moves it.

**Fixture note.** api and acme/api come from the fixture. The roadmap, its items, acme/sdk-js and every count are sample data.
