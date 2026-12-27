Spend > Models, calm: what needs a look, what pi suggests, and for each kind of work which models do it, what they deliver and whether they can run.

**Planned (#1675).** Not built. It takes the place of WorkModels once it is, on the same address, and that card goes.

**How a person uses it.**
- **Needs a look** and **pi suggests** lead, side by side: each says why, and has one button. A suggestion says the numbers of both models. It opens the change filled in, and writes nothing itself.
- **A pool** is a panel, called Pool of and its automation, with Change its weights. It leads with its mix (WorkPoolMix): the share you set, who draws now, how much goes to plans and to OpenRouter, and what a run may cost there. Under it a line for each model: the plan or key it runs on, why it is left out, how often it was drawn in 7 days, what it merged with the count behind it, and what each merged pull request paid. A share stands in the mix only.
- **Paid and list price** stand apart and are never one sum. On a plan paid is $0.00, with the list price under it.
- **A pool without pull requests** has its draws alone.
- **Who does what**: each role with its model, what follows when that can't run, and who uses it.
- **Used of each plan and key**: a bar for each, in its own unit. They are never added up.
- **A model opened** has all that is known of it in one place: what it runs on, where it is used, what it delivered on each kind of work, and its own limit.
- **The rest of it** is a line each: a new pool, every model, the comparison in full, trying a model first, models that retire, and when pi suggests something. The forms are on Change models (WorkModelsEdit).
- **On a phone** a model is its letter in the mix, its name and its price, with what it merged under it.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wmdc-look`, `p-wmdc-tips`, `p-wmdc-pool`, `p-wmdc-talk`, `p-wmdc-roles`, `p-wmdc-plans`, `p-wmdc-one`, `p-wmdc-weights`, `p-wmdc-more`, `p-wmdc-help`, `p-wmdc-full`, `p-wmdc-states`.

**The server provides.** What Models has today, and the models that retire (`model-proposals.json`), which stand on Change models today.

**Why it works this way.** The page had six tables, and the same model stood in up to four of them. To decide on one, a person had to find it again in each. Two models can only be compared on the same work, so the work is the panel and the models are its lines.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
