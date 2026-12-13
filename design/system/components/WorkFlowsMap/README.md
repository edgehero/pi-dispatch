Automations > Map: which automation starts which skill, what each skill calls, and what nothing reaches.

**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed.

**How a person uses it.**
- **The map**: automations, then skills (declared steps, or missing, unverified, not at HEAD), then what they call. A call is a step's declared `uses`, solid. A skill that declares no steps keeps the calls guessed from its text, dashed and marked possible; nothing counts or decides on them. The key names the three kinds. Select one to light its wires.
- **What the map finds**: an automation that starts a missing skill, a skill nothing reaches, a skill with no steps.

**Panels.** `p-wfm-map`, `p-wfm-find`.

**The server provides.** Triggers and their runs and spend, the skills at each repository's default branch or a folder's HEAD, declared uses (#1355).

**Why it works this way.** It keeps TopologyScreen (the Flows map) whole, with declared calls first and the old guesses kept, marked as such.

**Added for #1355.** Possible calls, from the carry-over list: the dashed call, the key, and what the map says of a skill with no steps.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
