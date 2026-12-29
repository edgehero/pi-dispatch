System > Fleet > a machine > Settings, calm: how is it set, and is what runs on it well?

**Built (#1715, part of #1675).** It took the place of WorkHostSettings, on the same address. When its disk is cleaned is set on the disk's own page (WorkDiskCalm). A form opens on the page, at an address of its own.

**How a person uses it.**
- **What runs on it** leads: each service with its state and its button.
- **What it is, How much it takes, What it keeps, What it holds**: a line for each setting with its value. Bold is set here, grey is as it comes. A line opens its field and its preview.
- **Asked of it**: what the console asked its worker, and what came of it (#1293).
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-whsc-run`, `p-whsc-id`, `p-whsc-asked`, `p-whsc-room`, `p-whsc-keep`, `p-whsc-hold`, `p-whsc-f1`, `p-whsc-f2`, `p-whsc-f3`, `p-whsc-f4`, `p-whsc-f5`, `p-whsc-f6`, `p-whsc-f7`, `p-whsc-f8`, `p-whsc-f9`, `p-whsc-f10`, `p-whsc-f11`, `p-whsc-f12`, `p-whsc-states`, `p-whsc-alone`.

**The server provides.** As before: the machine's own settings and .env, read and written by its worker on request, its registry row, doctor's result and the last requests to it.

**Why it works this way.** Fourteen forms, each with a field and a button, for values that are read far more often than changed.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
