System: how the factory runs, in one page, for when something is wrong or you want the machinery.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **The state in a sentence**, toned: running, with 3 problems.
- **Needs a look**: each problem, what it stops, and how to fix it.
- **Machines**, **In line** (by reason, in words) and **Limits**.
- **Go deeper**: Runs, Fleet, Spend and Settings.
- **Pause everything**: nothing new starts; running tasks finish.

**Panels.** `p-ws-state`, `p-ws-problems`, `p-ws-machines`, `p-ws-line`, `p-ws-limits`, `p-ws-deeper`, `p-ws-pause`.

**The server provides.** What the Overview's machinery panels read today: hosts, slots and doctor results, waiting jobs by reason, cap windows, and the kill switch.

**Why it works this way.** Nothing from the Overview is lost. It moves one click away, and a problem still reaches Needs you when it stops a task.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
