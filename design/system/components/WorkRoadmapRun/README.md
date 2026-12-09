An update of a project's roadmap: what the flow read, each change with its reason and result, the checks worker code made, and the roadmap in its other states.

**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed.

**How a person uses it.**
- **Each change**: applied, waiting for you, or refused, with its reason.
- **What it read**: goals, the roadmap, tasks and lanes, dependencies, what it may change alone.
- **The checks**: made by worker code, never a model: items exist, inside limits, nothing into Now without a person; the pinned issue as the flow reports it.
- **Other states**: no roadmap yet, off, advise, an update failed, the pinned issue not written, read-only.

**Panels.** `p-wru-read`, `p-wru-changes`, `p-wru-judge`, `p-wru-states`.

**The server provides.** The roadmap flow's snapshot, plan and outcome (#1254), work records (#1309), the pinned issue as the flow reports it.

**Why it works this way.** It keeps RoadmapUpdate, RoadmapContract and RoadmapStates whole.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
