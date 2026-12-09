System > Fleet > Jobs: every job the queues hold, running, held, delayed and failed, each queue with Pause and Resume, the schedules, and Pause everything with its preview.

**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed.

**How a person uses it.**
- **Running**: job, task, machine, how long, progress; Cancel; Free the slot for a cancelled job that still holds one.
- **Held and delayed**: what each waits for; Cancel, Start now for a dated job, Cancel all held.
- **Failed**: why and what next; Retry with its reserve, Remove, Retry all and Remove all; a job with work done since offers Remove only.
- **Queues**: waiting, running, delayed, held, failed; Pause or Resume one queue.
- **Pause everything**: its preview names every queue, what keeps running, the always-on automations it stops and leaves out, the audit name and Undo.
- **Other states**: part paused, everything paused, two Valkeys, Valkey not answering.

**Panels.** `p-wj-active`, `p-wj-held`, `p-wj-failed`, `p-wj-queues`, `p-wj-pause`, `p-wj-sched`, `p-wj-states`.

**The server provides.** The queues in Valkey, each job's record and reason, the hosts' slots, the scheduler, the kill switch and its ticket.

**Why it works this way.** It keeps FleetScreen's jobs, queues, held and failed lists and FleetPartPaused whole, as the Jobs view of Fleet.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
