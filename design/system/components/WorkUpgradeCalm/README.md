System > Fleet > Upgrade, calm: how far is it, and why does it stand still?

**Built (#1715, part of #1675).** It took the place of WorkUpgrade, on the same address. Each machine's bar says when it began and how long it took, which an upgrade of an earlier release does not know.

**How a person uses it.**
- **It stands still at build3** leads, with the reason and Open it, Go on, or End it and resume. It is not there while the upgrade goes on.
- **One after the other**: a bar for each machine, from which release to which.
- **Back to how it was** and **Yours to do**.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wupc-stop`, `p-wupc-order`, `p-wupc-back`, `p-wupc-yours`, `p-wupc-start`, `p-wupc-full`, `p-wupc-after`, `p-wupc-what`, `p-wupc-backs`, `p-wupc-left`, `p-wupc-states`.

**The server provides.** As before: the upgrade's record in Valkey, the machine registry, each machine's worker, doctor and the run records. New in the record: when each machine began and when it was done.

**Why it works this way.** The reason stood in one paragraph with the way on.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
