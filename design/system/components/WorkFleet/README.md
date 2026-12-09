System > Fleet: the machines with their health, slots, labels and version, and what waits in line with the one action that would start each.

**Proposed (#1352).** Not built. It draws this page in the Work first shell, with what the open issues named below add to it.

**How a person uses it.**
- **Machines**: health in words, slots, labels jobs can require (#1321), and the pi-dispatch version. Upgrade a host from here (#1293).
- **In line**: each waiting task says why in words, with its lever: Start now for a dated job (#1336), the task it waits for, the size it needs against the host's slot (#1338), and the newer release that queued it (#1339).
- **Pause everything** stops new work on every machine.

**Panels.** `p-wf-machines`, `p-wf-line`.

**The server provides.** The host registry, slots, doctor results, labels and versions; each waiting job's reason and its fields (#1298, #1336, #1338, #1339).

**Why it works this way.** A waiting task's reason and its fix sit on one row.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
