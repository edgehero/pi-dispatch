Spend > Models > one shared pool: its mix, the automations that draw from it, and what each model does for each of them.

**Planned (#1683).** Not built. Today a pool belongs to one automation: its models and weights are written in that automation, and a second one that wants the same mix has a copy.

**How a person uses it.**
- **Its mix** is WorkPoolMix in full: what you set, who draws now, and the split over plans and OpenRouter. It has no limit in it, because a pool has none.
- **What it merges for each automation**: a line for each, with what a run of it may cost on a plan and on OpenRouter, and what each model merged there with the count behind it. Read along a line. Two models are only compared on the same work, so there is no total for the pool.
- **Under 10 pull requests** a model has its count and no bar. An automation that opens none has how often each was drawn.
- **Change it** shows the mix today and after, while you type. The preview says who draws by it from then on, how many jobs in line use the new pool, and which retries can't go on. It offers the change for all of them, or for one automation as a copy.
- **The first OpenRouter model** in a pool needs a limit on each automation that has none. They stand in the preview, each with a box and No limit, and the change waits for them.
- **A version for one project** has the same name. Its automations change nothing.
- **Delete** is refused while something draws from it, and says what. It offers to move them, or to give each its own copy.
- **Only a person** changes a pool.

**Panels.** `p-wpl-mix`, `p-wpl-used`, `p-wpl-models`, `p-wpl-tips`, `p-wpl-change`, `p-wpl-reach`, `p-wpl-paid`, `p-wpl-project`, `p-wpl-delete`, `p-wpl-more`, `p-wpl-states`.

**The server provides.** The pool and its versions from `modelPools`; the automations that name it, with their limits; deliveries by model and automation (#1313); the jobs in line that draw from it, asked of the worker's own pickup check; and the audit log for the last change.

**Why it works this way.** A shared pool changes many automations at once. So the page leads with who they are and how it does for each, and every change says whom it reaches before it is saved.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
