One roadmap update's run page (#1254): what the flow read, its plan change by change, the judge's checks, and the outcome.

**Proposed by #1254.** Nothing on this card is built yet; the owner questions on #1254 decide what is.

**How a person uses it.** It answers why the roadmap changed. **What it read**: the snapshot pi-dispatch wrote and what happened since the last update. **The plan, change by change**: each move with the flow's reason and its result. **The judge**: worker code, never a model: a plan, its basis, every ref open, pinned items stay, moves inside the limit, bigger changes as requests.

**Panels.** `p-update-read`, `p-update-changes`, `p-update-judge`, `p-update-run`.

**The server provides.** The update job's record: its snapshot's facts, the plan's changes, each result and the outcome word, the roadmap ids before and after.

**Why it works this way.** The flow's job reads the forge with its own read token and writes one pinned issue; it starts nothing. Drive starts runs from the roadmap pi-dispatch keeps, never from inside the flow's job.

**Fixture note.** gh-r7a1, its plan and every count are sample data.
