System > Fleet > Locks: each named lock, the automations that name it, who holds it, who waits oldest first, how one is set, and every state around a lock.

**Built (#1394, in the one layout by #1361).** `/fleet/locks`. A waiting run says its lock where every wait is said, and One at a time with is a box on an automation's Edit tab. A lock kept by a run that waits for an answer (#1567) says so, with the way to its question and Free it now.

**How a person uses it.**
- **Locks**: name, the automations that name it, the holder, how many wait.
- **Who waits**: oldest first by when the job was made, how long, when it gives up; Cancel. A waiting job holds no project slot.
- **Held now**: the holder, its machine, what the hold covers, its claim.
- **Held while its job waits for an answer** (#1567): the same card, with the question and the way to it, since when, until when, and Free it now, which closes the sandbox and leaves the question open. A lock that is given back meanwhile is free, and its job stands in line for it once the answer is there.
- **How a lock is set**: One at a time with, in an automation's form (`run.locks`, up to 4 names); the wait limit, 2h by default and changeable in Settings.
- **Every state**: free, held, its machine stopped, container not confirmed gone, gave up waiting (`lock-wait-expired`), holder not known, an older worker, held or given back while its job waits for an answer.

**Panels.** `p-wlk-list`, `p-wlk-line`, `p-wlk-held`, `p-wlk-asks`, `p-wlk-how`, `p-wlk-states`.

**The server provides.** `run.locks` on the trigger, the scope gate at pickup with the scope lease (`slot:s:<hash>`), an ordered waiter set per lock, the `lock-busy` deferral with its holder, `lock-wait-expired`.

**Why it works this way.** A lock is one more hold in the scope gate, so it shows where jobs already show: here, in Held and delayed, on a run that waits, and in an automation's form. `p-wlk-asks` is the card's: the page has one Held now, in the form its lock is in.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
