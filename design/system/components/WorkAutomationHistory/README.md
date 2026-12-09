An automation's History tab: how to start it, the last 24 hours and its last runs, jobs in line, merging per class with Stop all merging, what its jobs get on each machine, other kinds' schedules, and Delete.

**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed.

**How a person uses it.**
- **Start it on an issue**: a label automation starts when its label is added; New task. Fire now, with Run after and its reserve, is on a schedule.
- **Its runs**: the last 24 hours in numbers and the last 5, each with its outcome.
- **Merging**: per class, its mode and its shadow; Turn shadow off when the bar is met, Back to shadow; Stop all merging for every grant.
- **What its jobs get**: per machine, from doctor: image, extensions, MCP servers, models, tools removed; Before you change it names the queued jobs a change would refuse.
- **Other kinds**: a schedule's next fires and stalls, a spent one-shot with Arm again.
- **Delete**: what it cancels, with Undo.

**Panels.** `p-wah-day`, `p-wah-runs`, `p-wah-gets`, `p-wah-merge`, `p-wah-fire`, `p-wah-line`, `p-wah-other`, `p-wah-delete`.

**The server provides.** The trigger's row, its runs and spend, the queue, merge grants and their shadow (#1315), each host's doctor, the scheduler.

**Why it works this way.** It keeps TriggerDetail, TriggerMergeGrant and TriggerEnvironment whole as one automation's History.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
