A project's roadmap settings (#1254): the mode, your goals, what the flow may change alone, when it runs, the forge mirror, drive's shadow record, and what never happens.

**Built:** #1254 built the Roadmap tab: the lanes, pins, what waits for you, the goals and settings. Drive, Update now and the timeline come with its later parts.

**How a person uses it.**
- **Mode**: off, advise (you apply each proposal), keep (updates apply within the limits; bigger changes become requests), drive (keep, and start runs for Now items). Drive opens after its shadow bar.
- **Goals**: written here, or drafted by the fleet chat for you to save.
- **What the flow may change alone**: reorder Next and Later, move between them (up to 3 per update), add new items to Later. Into or out of Now and dropping are requests unless ticked. Goals are never the flow's to change.
- **When and how it runs**: the cadence, the events that start an update 15 minutes later, the limits, the flow's folder and model, the forge mirror, and the trigger drive starts runs with.
- **The fleet chat** reads the roadmap, moves or pins as your change at once, and widens anything only on your confirm.

**Panels.** `p-rset-mode`, `p-rset-goals`, `p-rset-alone`, `p-rset-run`, `p-rset-shadow`, `p-rset-chat`, `p-rset-never`.

**The server provides.** The project's roadmap settings, goals, drive's shadow record, and each preview's diff and ticket.

**Who sees what.** Operators change everything here. Viewers read the mode, the limits and the record, not the goals.

**Why it works this way.**
- Narrowing what the flow may do only sends more to a person, so it applies at once; widening, and drive, need a person's confirm, as #1242 does for the council's mandate.
- The flow writes no labels or milestones: a label write is a forge event that can start runs, and a second truth beside the roadmap.

**Fixture note.** As RoadmapPage.
