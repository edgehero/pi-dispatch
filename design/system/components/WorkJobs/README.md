System > Fleet > Jobs: every job the queues hold, running, held, delayed and failed, each queue with Pause and Resume, the schedules, and Pause everything with its preview.

**Built (#1361, part of #1352).** `/fleet/jobs`, with what a sandbox that waits for an answer holds (#1567).

**How a person uses it.**
- **Running**: job, task, machine, how long, progress; Cancel; Free the slot for a job that ended and still holds one. Under it, and in no count of what runs, the jobs that wait paused for an answer (#1567): the memory and the lock each keeps, or that it sleeps on disk, and the way to its question.
- **Queues**: waiting, running, delayed, held, failed; Pause or Resume one queue. A queue Valkey answered with an error is a row that says so.
- **Held and delayed**: the held first, longest first: each with its time and its checks, what each check last answered, how long it has waited and how many of its 96 checks are used; Change when it starts, Start now, Cancel, Cancel all held. Then the delayed by why they wait, a retry with its attempt, and what can delay a job, folded. The schedules' next starts are counted apart.
- **A held job, changed**: another time or none, and the check kept, another one or none, never both none; its preview names what was and what will be. It starts nothing early by itself.
- **Failed**: why and what next; Retry with its reserve, Remove, Retry all and Remove all, over every queue or one, and one repository; each failure in the queue's own words for operators; a job with work done since offers Remove only.
- **Several at once**: the preview lists each job with its reserve and the total, an unknown reserve named; afterwards what became of each.
- **Pause everything**: its preview names every queue, what keeps running, the always-on automations it stops and leaves out, the audit name and Undo.
- **Resume** costs money, so its preview says how many jobs wait and why no one amount is the reserve.
- **Other states**: part paused, everything paused, two Valkeys, a pause that stopped halfway, every disk nearly full, Valkey not answering, machines not read, more held than one read takes, a viewer.

**Panels.** `p-wj-active`, `p-wj-queues`, `p-wj-held`, `p-wj-failed`, `p-wj-pause`, `p-wj-sched`, `p-wj-change`, `p-wj-resume`, `p-wj-bulk`, `p-wj-states`.

**The server provides.** The queues in Valkey, each job's record and reason, the wait gate's own record of a held job, the machines' slots, what a worker says of a sandbox that waits, the scheduler, the kill switch and its ticket.

**Why it works this way.** It keeps FleetScreen's jobs, queues, held and failed lists and FleetPartPaused whole, as the Jobs view of Fleet. `p-wj-change`, `p-wj-resume`, `p-wj-bulk` and `p-wj-states` are the card's: on the page each opens where its button is, or is drawn in place where it holds.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
