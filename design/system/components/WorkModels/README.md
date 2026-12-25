Spend > Models: each automation's pool, what each model delivered on the same work, pi's advice, what cools down, and every model in use.

**Built (#1361, #1313).** In the console at Spend > Models, light and dark, as this card draws it. Everything that changes something is a person's, with a preview and one Confirm; no tool and no agent token can.

**How a person uses it.**
- **Pools**: under the automation that draws from each, since a pool has no name: its models with the plan or key each runs on, its share, its share now that one cannot run, what it can do now, and its draws.
- **Compared by what they delivered** (#1313): one table for each group of the same work, over 30 or 90 days, each number with the count behind it. A pool is randomized; a role and skill is not, and says so. A model with fewer than 10 pull requests merged or closed is grey: too few to compare.
- **A pull request counts for the model that opened it**, with every run that came after, in its cost too. So a weak start pays for its own repairs, whoever makes them.
- **pi's advice**: the two models, their numbers and the bar both passed. Adopt it and Open its weights open the editor with the change filled in. It writes nothing itself.
- **Cooling down** (#1337): why, until when, Clear cooldown, and each job that waits on a model with when it frees.
- **Who does what** and **Models in use**: each role with who uses it, and each model with its price, its caps and its state.

**Panels.** `p-wm2-pools`, `p-wm2-compare`, `p-wm2-advice`, `p-wm2-roles`, `p-wm2-cool`, `p-wm2-plans`, `p-wm2-use`, `p-wm2-states`.

**The server provides.** Pools with their weights and checks (docs/model-failover.md), the outcome records (#1308) joined with every machine's run records, plan windows and the OpenRouter key's free read (docs/subscription-auth.md), roles, cooldowns (#1337).

**Why it works this way.** Two models are only compared on work that went to both. A share without its count, or a winner from six runs, costs money for months, so neither is drawn.

**Changed for #1361.** The card named its pools strong and light; pools have no names. It had one flat table over all work; it is one for each group now. It gained Models in use, the waits, the bar, the ranges and its states.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
