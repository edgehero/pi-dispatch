A project's Settings tab: its council, health targets, job size, what its runs load, the runs and triggers here, members, share of the budget, limits, secrets and Delete.

**Built (#1363)**, at `/projects/:id/settings`. A tile stands where a part waits for its own issue: what tasks were for (#1572), four of the defaults (#1311, #1314, #1315, #1329) and changing a project's network lists (#1416). Where the console differs: a form opens under its own button and closes with it, and every preview opens under the panel that asked; the states drawn under the page are the same panels in those states, never panels of their own.

**How a person uses it.**
- **Council** (#1242, #1241): every setting is a control a person sets here: the mode (Off, Advise, Shadow; Decide has a press of its own), 2 to 5 members with their model and what each looks for, the quorum, rounds and caps, the decision model, which says what kind a request is, what it may decide, a switch a class with roadmap among them and the floor locked, and the decision notes, which pi can draft. Preview changes opens one bar for all of them; turning it off, or a change that only narrows, applies at once, with Undo. With the fleet chat beside the page its cards are one column up to 1,800 px. Under it, Let the council decide, closed, with how far to go; then the shadow record with the miss and what councils cost, what it knows about the project and you, and what no council decides.
- **The council's changes, and when it may decide** (`p-wps-council-states`): the preview; open, with the danger preview; deciding, with how much it settled of what it may and Back to shadow, which needs no Confirm; back in shadow by itself, with why; decide written in the file without the switch; refused while a machine runs an older release, or while a run may go on with no dollar cap; no council; a viewer.
- **Health targets** (#1316): each target with its repository or probe, its limit and what it is now. One that could not be measured says so with the reason and is never counted as met. Change targets opens a form a target, one to add a target to a source, and one for a new source; each is previewed. Taking away a source's last target names the automation left with nothing to repair. The script a probe's name stands for is declared on a machine, on that machine's page.
- **What tasks were for**: a tile until #1572.
- **Job size**: the size given and the size suggested, the peak memory of each run with one killed for memory in red, the verdict for memory and for CPUs, Preview this size, and the same change as a call with Copy. Where there is no size to suggest it says why, and never the size it has while runs are killed for memory. An automation may set a size of its own (#1610): Given then says that it is the size of the others, and each such flow has a line with its size, what its runs suggest and Change its automation. An automation that runs a command, or that is off with jobs still in line, has a line of its own, and a flow whose automations give different sizes says each.
- **What its runs load**: a line that says what differs by host with Open build3, a row a kind, the skills its runs used in 7 days, and a row a host. Read too little, the same everywhere, or no record are states of the same panel.
- **Runs and triggers here**: the last 24 hours, the worst run by name, and the triggers that ran here.
- **Defaults this project opts out of**: follow-ups is a switch; the relay (#1311), Draft a fix (#1314), numbers for an own view (#1329) and merging back to shadow (#1315) are a tile each until they are built, never a switch that does nothing.
- **Settled for the whole project** (#1568): the answers a person kept for all its tasks with the box beside an answer, the newest first, with when and on which task each was given. Let pi ask again takes one off: one preview, free. The task it was given on keeps it. A viewer reads how many.
- **Network** (#1416): what the project allows and blocks beyond everyone's list, and what was refused in the last 7 days. A viewer reads how many hosts, never which.
- **Members**: Edit opens the members and the name people read, each previewed with the lines of the projects file it changes.
- **Share of the budget**, **Limits**, **Secrets**, and **Delete** with everything that refuses it.

**Panels.** `p-wps-council`, `p-wps-health`, `p-wps-kinds`, `p-wps-size`, `p-wps-loads`, `p-wps-runs`, `p-wps-defaults`, `p-wps-settled`, `p-wps-network`, `p-wps-members`, `p-wps-alloc`, `p-wps-limits`, `p-wps-bundle`, `p-wps-delete`, `p-wps-council-states`, `p-wps-states`, `p-wps-loads-incomplete`, `p-wps-loads-same`, `p-wps-loads-none`.

**The server provides.** projects.json, the scoped limits, the allocation plan, the secret bundle, council settings, the answers kept for the project, the health targets and their measurements, the requests refused by the egress log, each run's peak memory, and what each run's record says it loaded.

**Why it works this way.** It keeps ProjectDetail and ProjectLoads whole as a project's Settings, and the council's panel that had a card of its own until #1242 built it. The Overview has the week's spend and the newest runs; the goal and the roadmap's switches are on the Roadmap tab.

**Added for #1242 and #1241.** What the council's old card had and this panel lacked: each member with what it looks for, every class of the mandate with roadmap among them, what it knows, the decision notes and their draft, the shadow record with its miss and cost, the floor, and switching to decide and back.

**Added from the build of #1240 and #1242.** The decision model, without which no request is inside the mandate; what the preview says of a cap that dear models do not fit; why no two members share a model; that an empty mandate only advises; where the notes go.

**Built ahead of it (#1242)**: the Council panel, on today's project page; what is the same in both is drawn there from this card, and with #1241 the press that lets it decide, and Back to shadow.

**Changed by #1241.** Each thing that was asked counts once toward the bar. What the press says first names the two ceilings, that the runs are paid, and every way to say no. Four states came: back in shadow by itself, decide in the file alone, and both refusals.

**Changed from the build of #1363.** What its runs load has a row a host, where it had a column a host: twelve hosts do not fit side by side. Health targets says Limit, as a target can be the most or the least a number may be. Refused counts 7 days, the days the log is kept. The chart of peak memory, the call to copy, the skills used, the runs and triggers of the last 24 hours, the member edit with its lines and the project's name came from the cards this one replaces.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
