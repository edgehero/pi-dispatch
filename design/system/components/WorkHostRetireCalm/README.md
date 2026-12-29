System > Fleet > a machine > Rename or retire, calm: what holds it, and what happens then?

**Built (#1715, part of #1675).** It took the place of WorkHostRetire, on the same address. Move them moves the jobs in line while the machine stays, by a preview of its own. `p-whrc-state` stands on top where the machine is not simply live, or where neither can start now. Retire is not locked while something is bound: its preview is refused, and says by what.

**How a person uses it.**
- **Settle this first**: each thing that holds the machine, with the button that settles it. A retirement is refused until it is empty.
- **Retire it** says it in four steps, and what stays on the machine.
- **Or give it another name**: one field, and what keeps the old name.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-whrc-bound`, `p-whrc-retire`, `p-whrc-rename`, `p-whrc-all`, `p-whrc-steps`, `p-whrc-renamef`, `p-whrc-now`, `p-whrc-states`.

**The server provides.** As before: Valkey and this console's own triggers file, the machine's registry row, the always-on automations, the sign-ins and the record of a retirement. What only the machine's own files hold is asked in the preview.

**Why it works this way.** A table with ids and field names stood before the two things a person can do.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
