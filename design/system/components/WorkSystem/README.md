System: how the factory runs, in one page, for when something is wrong or you want the machinery.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **The state in a sentence**, toned: running, with 3 problems; paused, or part of it; what was not read.
- **Needs a look**: each problem, what it stops, and how to fix it. The same problems Home's line of health counts.
- **Machines**: each with its slots and what is wrong. A fold holds each one's beat, doctor result, own queue and pause.
- **In line**: a fold for each reason, with its jobs, why each waits and what a person can do (Start now, Clear cooldown, Cancel). Under it **Scheduled next**: the next pause window and the next three schedules, then what each queue holds.
- **Limits**: the deployment's dollars and job counts, with the soft hold's line; a fold with every other limit (the month, tokens, projects, models, a repository's own), what the soft hold refused today, and the plans.
- **Go deeper**: Runs, Fleet, Spend and Settings.
- **Pause everything**: nothing new starts; running tasks finish. **Resume everything** once it is paused, and both where a queue was not read.

**Panels.** `p-ws-state`, `p-ws-problems`, `p-ws-machines`, `p-ws-line`, `p-ws-limits`, `p-ws-deeper`, `p-ws-pause`.

**The server provides.** What the Overview's machinery panels read: hosts, slots and doctor results, waiting jobs by reason, the pause windows and the schedules' next starts, cap windows, and the kill switch.

**Why it works this way.** Nothing from the Overview is lost. It moves one click away, and a problem still reaches Needs you when it stops a task.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
