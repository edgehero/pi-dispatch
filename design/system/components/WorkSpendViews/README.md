Spend's Budget split, Capacity and Breakdown views.

**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed.

**How a person uses it.**
- **Budget split**: the envelope, what is allocated and spent, the plan in force; per project its allocation, spend and floor; Set priorities and History.
- **Capacity**: busy, peak, wait for a slot, memory promised, per machine, by window; memory always-on automations reserve.
- **Breakdown**: by automation, repository, model and skill, with metered, estimated and floor marks.

**Panels.** `p-wsv-split`, `p-wsv-capacity`, `p-wsv-breakdown`.

**The server provides.** The allocation envelope and plans, capacity per host, the spend ledger by flow, trigger, repository and model.

**Why it works this way.** It keeps SpendBudgetSplit, SpendCapacity and SpendBreakdown whole as Spend's views.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
