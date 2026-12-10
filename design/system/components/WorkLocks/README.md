System > Fleet > Locks: each named lock, the automations that name it, who holds it, who waits oldest first, how one is set, and every state around a lock.

**Planned in the one layout; built on today's pages (#1394).** Fleet's Locks tab (`/fleet/locks`) draws `p-wlk-list`, `p-wlk-line`, `p-wlk-how` and `p-wlk-states`; Held now is a column of the list. A waiting run says its lock where every wait is said, and One at a time with is a box on a trigger's page. Named locks in the one layout of #1352: declared on a trigger as `run.locks`, enforced at pickup as one more hold in the scope gate, fleet-wide through the scope lease.

**How a person uses it.**
- **Locks**: name, the automations that name it, the holder, how many wait.
- **Who waits**: oldest first by when the job was made, how long, when it gives up; Cancel. A waiting job holds no project slot.
- **Held now**: the holder, its machine, what the hold covers, its claim.
- **How a lock is set**: One at a time with, in an automation's form (`run.locks`, up to 4 names); the wait limit, 2h by default and changeable in Settings.
- **Every state**: free, held, its machine stopped, container not confirmed gone, gave up waiting (`lock-wait-expired`), holder not known, an older worker.

**Panels.** `p-wlk-list`, `p-wlk-line`, `p-wlk-held`, `p-wlk-how`, `p-wlk-states`.

**The server provides.** `run.locks` on the trigger, the scope gate at pickup with the scope lease (`slot:s:<hash>`), an ordered waiter set per lock, the `lock-busy` deferral with its holder, `lock-wait-expired`.

**Why it works this way.** A lock is one more hold in the scope gate, so it shows where jobs already show: here, in Held and delayed, on a run that waits, and in an automation's form.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
