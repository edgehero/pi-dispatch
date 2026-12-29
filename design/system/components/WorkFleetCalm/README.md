Fleet, calm: which machine has room, and what would start what waits?

**Built (#1714, part of #1675).** It took the place of WorkFleet, on the same address. Every machine's card stands in one part, `p-wfc-machines`, the row of choices is `p-wfc-show`, and what is being changed stands in `p-wfc-state`, above the machines.

**How a person uses it.**
- **A machine is a card**: its name, its state in words with the one button that helps, its slots with what runs in each, its memory and CPU as bars, its labels and release.
- **In line, and what would start it**: each job with its reason and its button.
- **The filters** narrow the machines: needs a fix, older release, has room. More filters has labels, venue, state and version.
- **The rest of it**: the network, the disk, locks, kept sandboxes, the last 7 days, and the upgrade of all.
- **Up to 3 machines** each is a card. From 4 on the first two are, what is wrong first, and the others a line each with its slots as squares. From 7 on all are lines.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wfc-build3`, `p-wfc-mini1`, `p-wfc-mini2`, `p-wfc-line`, `p-wfc-rest`, `p-wfc-filter`, `p-wfc-all`, `p-wfc-changes`, `p-wfc-each`, `p-wfc-states`.

**The server provides.** As before: the machine registry, slots, doctor results, labels, versions, disk holds, and why each job waits. New here: the job in each slot as a machine's own page draws it (WorkHostCalm).

**Why it works this way.** The table said how many slots were busy, and not with what.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
