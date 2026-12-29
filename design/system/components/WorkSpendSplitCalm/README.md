System > Spend > Budget split, calm: who gets what, and is it enough?

**Built (#1716, part of #1675).** It took the place of WorkSpendSplit, on the same address. A viewer reads the shares and no word of the plan's reasons.

**How a person uses it.**
- **Who gets what**: a row for each project. The grey bar is its share, the blue one what it paid, red is over. The black line is what it always gets.
- **Who writes the plan**: the portfolio manager and you, each a switch. Stop every plan brings the default back.
- **Before this one**: the plans before, with Go back to it.
- **Why the plan says so** in the words of who wrote it, and **The envelope** with its rules, a line each.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wsbs-share`, `p-wsbs-who`, `p-wsbs-hist`, `p-wsbs-why`, `p-wsbs-env`, `p-wsbs-prio`, `p-wsbs-envall`, `p-wsbs-manager`, `p-wsbs-on`, `p-wsbs-histall`, `p-wsbs-counts`, `p-wsbs-reasons`, `p-wsbs-table`, `p-wsbs-states`.

**The server provides.** As before: the envelope file, the split and its log in Valkey, the last snapshot and the triggers file.

**Why it works this way.** A table of eight columns, and five forms open under it.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
