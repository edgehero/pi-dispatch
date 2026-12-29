Spend > Models once a pool has a name: every pool a line, with who draws from it now and which automations use it.

**Built (#1683).** An automation still can keep a pool of its own; a shared one is chosen by its name. It took the place of WorkModelsCalm. What the old page had in full is one click away, on WorkModels.

**How a person uses it.**
- **Pools** lists all of them, the most used first: its name, for which projects, who draws now, how much of that runs on plans and on OpenRouter, what is left out, and who uses it. A line opens the pool (WorkPool). Past 8 pools a line is one row, and the projects stand above the list.
- **One bar a pool**: Now alone, in the colours of WorkPoolMix. The shares a person set stand on the pool's own page.
- **A project's own version** is a line under the common one, with the project's tag. The same name means the same purpose, not the same models.
- **Who uses it** counts automations. A pool that only reviews draw from says reviews.
- **New pool** starts empty, from another pool, or from the pool of an automation. Nothing uses it until an automation picks it.
- **pi suggests** a copy for one automation where a model does worse there than elsewhere, a shared pool for an automation on one paid model, and one pool where two automations have the same. It opens the change filled in, and writes nothing.
- **Who does what** has the roles and the automations on one model. They draw nothing.
- **How full each plan is** (#1746) is WorkPlanUse: a bar for each number that a provider gave, with the time it was read, and words for ChatGPT, which gives none.
- **The models of a pool** are not on this page. Each pool would take a table of its own, and three of them filled two screens.

**Panels.** `p-wpls-look`, `p-wpls-tips`, `p-wpls-pools`, `p-wpls-roles`, `p-wpls-plans`, `p-wpls-new`, `p-wpls-many`, `p-wpls-more`, `p-wpls-help`, `p-wpls-states`.

**The server provides.** `modelPools` in the triggers file, by project; the automations that name each; which models can run now, as Models reads them today; and what each model merged for each automation (#1313).

**Why it works this way.** The owner asked on 27 Dec for pools that many automations can use, and for a design that holds many of them. A list does: a pool more is a line more. A panel for each, as WorkModelsCalm draws them while a pool belongs to one automation, does not.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
