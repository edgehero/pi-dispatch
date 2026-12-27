System > Fleet: the machines with their health, slots, labels and version, and what waits in line with the one action that would start each.

**Built (#1361, part of #1352).** Add a machine and Upgrade have their own pages (WorkHostAdd, WorkUpgrade).

**How a person uses it.**
- **Which machines**: four filters, by label, venue, state and version, kept in the address, so a filtered list can be sent to someone. They filter the machines, never what waits.
- **Machines**: health in words, what it is and where it runs jobs, slots, memory and CPU, the labels an automation can ask for (#1321), its version, doctor's counts, and how many jobs wait for it.
- **One problem, one action**: a machine names the one thing to put right first, in this order: no work taken, late, disk nearly full, a failed check, an older release, a paused queue, a slot held, no name, its model relay (#1311), a person's own GitHub login, a stale result, a warning. The rest is on its page.
- **In line**: each waiting task says why in words, with its lever: Start now for a dated job (#1336), the task it waits for, the size it needs against the machine's slot (#1338), the newer release that queued it (#1339), a job no machine can run, and each model a pool tried with when it frees. Cancel takes one out of the line.
- **Pause everything** stops new work on every machine, with its preview.
- **Changes to the fleet** (`p-wf-changes`): an upgrade that is open, a machine that is being renamed or retired, and how a retirement of the last day ended, each with its page. The page draws it first, and only while there is one.

**Panels.** `p-wf-filter`, `p-wf-machines`, `p-wf-line`, `p-wf-changes`, `p-wf-states`.

**The server provides.** The host registry, slots, doctor results, labels, descriptions and versions, each machine's disk hold (#1422); each waiting job's reason and its fields (#1298, #1336, #1338, #1339).

**Why it works this way.** A waiting task's reason and its fix sit on one row. A machine that holds new work because its disk is nearly full says so in those words, never that a person paused it. `p-wf-states` is the card's: the page draws each state in place, on the machine it holds for.

**Added for #1361.** Cancel on every waiting row; doctor's counts and the late machine with its queue's Pause; the filters and each state a machine can be in; a machine with no name; a wait on models; the viewer.
