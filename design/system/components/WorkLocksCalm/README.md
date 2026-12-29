System > Fleet > Locks, calm: who holds what, and who waits for it?

**Built (#1714, part of #1675).** It took the place of WorkLocks, on the same address.

**How a person uses it.**
- **A lock that waits for you** leads, with its question and how long pi still keeps the lock (#1567).
- **Who holds what**: a row for each lock. The job that holds it, and behind it who waits, the oldest first. Purple waits for you, dashed is free.
- **How a lock works**: where it is set, how long a job waits, and how long it is held while it asks.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wlc-asks`, `p-wlc-list`, `p-wlc-how`, `p-wlc-all`, `p-wlc-line`, `p-wlc-held`, `p-wlc-waits`, `p-wlc-set`, `p-wlc-states`.

**The server provides.** As before: the locks an automation names, who holds each and since when, who waits in what order, and until when a job that asks keeps its lock.

**Why it works this way.** The order was a table on its own, under the list of locks.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
