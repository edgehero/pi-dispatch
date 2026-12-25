An update of a project's roadmap: what the flow read, each change with its reason and result, the checks worker code made, and the roadmap in its other states.

**Built (#1363).** The newest update of a project's roadmap at `/projects/<id>/roadmap/update`, which the Roadmap tab's Last update opens, in these panels and this order, with RoadmapUpdate's, RoadmapContract's and RoadmapStates' parts: each change with the flow's reason (an operator's) and its result, a move past the limit counted (a 4th move) and a pinned item refused; what it read, with what happened since the update before it and, folded, the keys of `/job/roadmap.json`; the checks in the judge's order, with a plan in the contract's shape, its basis the roadmap in force and pinned items stay among them, a refused update failing the check its reason names, and, folded, what a plan may hold and what an update can record; and every state as a tile, a state the roadmap is in marked and with its act (Add a goal, Review and apply, Update now, Open the update). As built it draws otherwise: the newest update alone, since no update's snapshot or plan is kept after its job; what it read is the store's facts and the project's settings, the open items with their lanes from the forge's read and no work records, which the snapshot does not hold; Update now stands at the head beside Open the roadmap, as on the Roadmap tab; an advise update's Apply the proposal and Keep as is stand under its changes; and the states are thirteen tiles, the card's six and RoadmapStates' seven.

**How a person uses it.**
- **Each change**: applied, waiting for you, or refused, with its reason.
- **What it read**: goals, the roadmap, tasks and lanes, dependencies, what it may change alone.
- **The checks**: made by worker code, never a model: items exist, inside limits, nothing into Now without a person, or the switch a person set for it; the pinned issue as the flow reports it.
- **Other states**: no roadmap yet, off, advise, an update failed, the pinned issue not written, read-only.

**Panels.** `p-wru-read`, `p-wru-changes`, `p-wru-judge`, `p-wru-states`.

**The server provides.** The roadmap flow's snapshot, plan and outcome (#1254), work records (#1309), the pinned issue as the flow reports it.

**Why it works this way.** It keeps RoadmapUpdate, RoadmapContract and RoadmapStates whole.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
