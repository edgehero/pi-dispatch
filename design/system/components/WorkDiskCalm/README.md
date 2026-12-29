A machine's disk, calm: will it get full, and what can go?

**Built (#1715, part of #1675).** It took the place of WorkDisk. It is a page of its own now, at `/fleet/host/disk`, behind What fills it on the machine's page.

**How a person uses it.**
- **What can go** leads, as the name of the first panel, with Free space now.
- **One bar** for the whole disk, and one for each thing: dark stays, grey can go. Under each name stands why the rest stays. Purple is not used here.
- **What it does by itself** is a scale with the free space on it: green, yellow, red.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wdkc-now`, `p-wdkc-alone`, `p-wdkc-xpreview`, `p-wdkc-xwhen`, `p-wdkc-xstates`.

**The server provides.** As before: each machine's free space where pi-dispatch writes and where Docker does, the split by kind with what may go, and whether it holds new jobs back (#1422).

**Why it works this way.** It was a table of four columns, and its bar was purple while nothing needed a person.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
