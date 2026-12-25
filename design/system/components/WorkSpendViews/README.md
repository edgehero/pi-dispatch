Spend's Budget split, Capacity and Breakdown views.

**Built by #1361**, part of #1352, each view on its own address. WorkSpendSplit, WorkSpendCapacity and WorkSpendBreakdown draw the rest of each.

**How a person uses it.**
- **Budget split**: the envelope, what is allocated and spent, the plan in force; per project its allocation, spend and floor; Set priorities and History.
- **Capacity**: busy, peak, wait for a slot, memory promised, per machine, by window; memory always-on automations reserve.
- **Breakdown**: by automation, repository, model and skill, with metered, estimated and floor marks.

**Panels.** `p-wsv-split`, `p-wsv-capacity`, `p-wsv-breakdown`.

**The server provides.** The allocation envelope and plans, capacity per host, the spend ledger by flow, trigger, repository and model.

**Why it works this way.** It keeps SpendBudgetSplit, SpendCapacity and SpendBreakdown whole as Spend's views.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
