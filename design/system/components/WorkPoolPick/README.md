A shared pool on an automation: choosing one, several in one automation, sharing one it has, and where a pool is only named.

**Planned (#1683).** Not built. Today a pool belongs to one automation: its models and weights are written in that automation, and a second one that wants the same mix has a copy.

**How a person uses it.**
- **Its model, on Edit**, takes the place of One model, In order and Drawn from a pool there: one model, a role, a shared pool, or a pool of its own. A shared pool is chosen by its name, with its models, its mix and who uses it.
- **What a run may cost** stands under it, because it belongs to the automation: on a plan, on OpenRouter, or No limit. A pool that costs dollars can't be saved without one.
- **Several pools in one automation**: the work draws from one and its review from another. A repair goes on with the model it drew. Without a pool of its own a review uses the pool of the work, as today.
- **Changing a pool from an automation** always asks for whom: for all that use it, or for this one as its own copy.
- **Share it** gives the pool of one automation a name. That automation then uses it by the name.
- **Where it is only named**, on an automation, a step, a job in line and a run, it is its name and its mix in one line (WorkPoolMix). A run keeps the pool as it was then.

**Panels.** `p-wpp-choose`, `p-wpp-steps`, `p-wpp-shared`, `p-wpp-named`, `p-wpp-share`, `p-wpp-states`.

**The server provides.** The pools an automation's project can use, `run.modelSelection` with a pool's name, `run.review` with one of its own, the automation's two limits, and the pool as the run's record kept it.

**Why it works this way.** An automation is where a person chooses, and where a shared pool can surprise: a change made here reaches others. So it says who they are, and asks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
