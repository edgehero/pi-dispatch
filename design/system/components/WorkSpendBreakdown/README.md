Breakdown: what was paid by day, by automation, repository and model, what each plan is worth, and where the numbers come from.

**Built by #1361.** A part of Spend, so the console gains no page.

**How a person uses it.**
- **Two columns of money** in every table: what was paid, and what plans carried at list price. They are never added up.
- **Plans** are compared with their price for this range, and are added, changed and removed here.
- **Full paths** shows an operator a folder's whole path. A viewer sees its last part.
- **Where these numbers come from** counts the runs that could not be priced whole.

**Panels.** `p-wsv-breakdown`, `p-daily`, `p-daily-flow`, `p-breakdown`, `p-whatif-flow`, `p-plans`, `p-money-legend`, `p-provenance`, `p-bk-states`.

**The server provides.** The fleet's run records, the triggers file, projects.json, subscriptions.json and pi's list prices.

**Why it works this way.** A total answers what; this page answers why. A plan is worth its price only against the same work at list price, so both stand in one bar.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
