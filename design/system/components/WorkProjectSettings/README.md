A project's Settings tab: its council, health targets, job size, what its runs load, members, share of the budget, limits, secrets and Delete.

**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed.

**How a person uses it.**
- **Council** (#1242, #1241): every setting is a control a person sets here: the mode (Off, Advise, Shadow; Decide has a press of its own), 2 to 5 members with their model and what each looks for, the quorum, rounds and caps, the decision model, which says what kind a request is, what it may decide, a switch a class with roadmap among them and the floor locked, and the decision notes, which pi can draft. Preview changes opens one bar for all of them; turning it off, or a change that only narrows, applies at once, with Undo. With the fleet chat beside the page its cards are one column up to 1,800 px. Under it, Let the council decide, closed, with how far to go; then the shadow record with the miss and what councils cost, what it knows about the project and you, and what no council decides.
- **The council's changes, and when it may decide** (`p-wps-council-states`): the preview; open, with the danger preview; deciding, with how much it settled of what it may and Back to shadow, which needs no Confirm; back in shadow by itself, with why; decide written in the file without the switch; refused while a machine runs an older release, or while a run may go on with no dollar cap; no council; a viewer.
- **Defaults this project opts out of**: the relay, follow-ups, Draft a fix, the custom view snapshot, an agent switching merging back to shadow; on unless the project turns one off.
- **Settled for the whole project** (#1568): the answers a person kept for all its tasks with the box beside an answer, the newest first, with when and on which task each was given. Let pi ask again takes one off: one preview, free. The task it was given on keeps it. A viewer reads how many.
- **Network** (#1416): what api allows and blocks beyond everyone's list, and what was refused in 7 days; Change opens its list on Fleet > Network.
- **Health targets** (#1316): each target, its limit and now; Change targets.
- **Job size**: given against used, a suggestion, Preview this size.
- **What its runs load**, per machine, where machines differ.
- **Members**, **Share of the budget**, **Limits**, **Secrets**, and **Delete** with what refuses it.

**Panels.** `p-wps-council`, `p-wps-defaults`, `p-wps-settled`, `p-wps-network`, `p-wps-health`, `p-wps-kinds`, `p-wps-size`, `p-wps-loads`, `p-wps-members`, `p-wps-alloc`, `p-wps-limits`, `p-wps-bundle`, `p-wps-delete`, `p-wps-council-states`.

**The server provides.** projects.json, the scoped limits, the allocation plan, the secret bundle, council settings, the answers kept for the project, health targets, each host's loads.

**Why it works this way.** It keeps ProjectDetail and ProjectLoads whole as a project's Settings, and the council's panel that had a card of its own until #1242 built it.

**Added for #1242 and #1241.** What the council's old card had and this panel lacked: each member with what it looks for, every class of the mandate with roadmap among them, what it knows, the decision notes and their draft, the shadow record with its miss and cost, the floor, and switching to decide and back.

**Added from the build of #1240 and #1242.** The decision model, without which no request is inside the mandate; what the preview says of a cap that dear models do not fit; why no two members share a model; that an empty mandate only advises; where the notes go.

**Built ahead of it (#1242)**: the Council panel, on today's project page; what is the same in both is drawn there from this card, and with #1241 the press that lets it decide, and Back to shadow.

**Changed by #1241.** Each thing that was asked counts once toward the bar. What the press says first names the two ceilings, that the runs are paid, and every way to say no. Four states came: back in shadow by itself, decide in the file alone, and both refusals.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
