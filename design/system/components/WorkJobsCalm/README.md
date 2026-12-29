System > Fleet > Jobs, calm: what runs, what is held and why, and what failed?

**Built (#1714, part of #1675).** It took the place of WorkJobs, on the same address. `p-wjc-state` says on top that something is paused, and `p-wjc-head` is the button at the title. The previews open where they were asked for.

**How a person uses it.**
- **Running**: a line for each job with what it does now, its machine and its time, and Cancel. A slot that a job left held is yellow, with Free the slot.
- **Held**, longest first: what it waits for in words, with Start now or Clear cooldown. The others that wait are one line.
- **Failed**: why, in a sentence, and Retry, or Remove where a retry could undo work. Several at once opens the form for all.
- **Queues** draws each: blue at work, dashed waits, with Pause or Resume. In numbers opens the table.
- **Schedules**: when each runs next, what is overdue first.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wjc-run`, `p-wjc-held`, `p-wjc-bad`, `p-wjc-queues`, `p-wjc-sched`, `p-wjc-active`, `p-wjc-qall`, `p-wjc-hall`, `p-wjc-fall`, `p-wjc-change`, `p-wjc-bulk`, `p-wjc-pause`, `p-wjc-resume`, `p-wjc-schedall`, `p-wjc-states`.

**The server provides.** As before: the queues in Valkey, each job's record and reason, the wait gate's record of a held job, the machines' slots, what a worker says of a sandbox that waits, the scheduler and the kill switch.

**Why it works this way.** Four tables with 30 columns. A person asks why something does not run.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
