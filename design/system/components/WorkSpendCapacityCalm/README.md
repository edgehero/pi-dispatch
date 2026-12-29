Spend > Capacity, calm: do I have enough machines?

**Built (#1716, part of #1675).** It took the place of WorkSpendCapacity, on the same address. The size is of the machine that keeps most of its CPU. All were full is said only where the most at once is every slot there is; how often that was is not counted. A bar joins as many hours as the range needs.

**How a person uses it.**
- **The answer** leads in words, with three numbers under it.
- **Each machine** has a line of seven days: how many jobs at once, dark when every slot was in use, grey where there is no data. The numbers are behind In numbers.
- **Jobs keep more than they use**: what is promised beside what is used, with the setting that changes it.
- **Who used it**: the projects.
- **The rest of it**: what is counted, and what an always-on automation keeps.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wcpc-top`, `p-wcpc-each`, `p-wcpc-size`, `p-wcpc-who`, `p-wcpc-rest`, `p-wcpc-sum`, `p-wcpc-hosts`, `p-wcpc-count`, `p-wcpc-key`, `p-wcpc-states`.

**The server provides.** As before (#1361): the capacity report over every machine's runs. New: what jobs keep and use, as numbers of one machine. mini1 has 4 slots, build3 has 3 and mini2 has 2, as on Fleet.

**Why it works this way.** It had the same eight facts for each machine, and no line said whether that is enough.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
