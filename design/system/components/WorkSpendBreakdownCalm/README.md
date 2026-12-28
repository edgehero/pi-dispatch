System > Spend > Breakdown, calm: what did the money go to?

**Planned (#1675).** Not built. It takes the place of WorkSpendBreakdown once it is, on the same address, and that card goes.

**How a person uses it.**
- **What it went to**: by automation, repository, model, plan or skill. Each row has two bars: blue is paid, grey is what plans carried at list price. They stand beside each other and are never one sum.
- **By skill**, and **Is a plan worth it?**, which compares a plan's price with the same runs at list price.
- **2 runs could not be priced** says so in words, since the sum is then at least that.
- **The rest of it**: what if for one skill, where the numbers come from, and each day.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wsbk-by`, `p-wsbk-skill`, `p-wsbk-plan`, `p-wsbk-note`, `p-wsbk-rest`, `p-wsbk-rows`, `p-wsbk-plans`, `p-wsbk-flowday`, `p-wsbk-daily`, `p-wsbk-ifflow`, `p-wsbk-legend`, `p-wsbk-from`, `p-wsbk-sums`, `p-wsbk-states`.

**The server provides.** What WorkSpendBreakdown has today.

**Why it works this way.** Five tables of four columns, and a legend for the signs in them.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
