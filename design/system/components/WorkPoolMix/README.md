The mix of a model pool, drawn: the share you gave each model, who draws now, and how much of it runs on plans and on OpenRouter.

**Built (#1683), part of #1675.** On Models, on the page of one pool, on an automation and on a run.

**How a person uses it.**
- **Two bars**: Set is the share a person gave each model, Now is who draws at this moment. The bands between them show who takes the share of a model that is left out.
- **Colour says who pays**, never which model: blue runs on a plan, ink costs dollars on OpenRouter, grey is one of which nobody knows who pays, and a dashed outline is left out now. A model is its name, or its letter where the name has no room.
- **The key is the sum**: how much goes to plans and to OpenRouter now, and what one run may cost there.
- **The order** is the pool's own and never changes, so a model keeps its place in both bars and in the rows under them.
- **Four sizes**: in full on Models; while its weights change, today above and after the change under it; in one line where a pool is only named; and on a run, with the model it drew.
- **No legend of models and no pie**: the names stand on the bar, and two lengths under each other are easier to compare than two pies.
- **It says nothing about what is best.** What each model merged and cost stands in the rows under it.

**Panels.** `p-wpm-full`, `p-wpm-change`, `p-wpm-small`, `p-wpm-fine`, `p-wpm-paid`, `p-wpm-states`.

**The server provides.** A pool's weights and which of its models can run now, as Models reads them today (docs/model-failover.md); for a run, the pool as its record kept it.

**Why it works this way.** The owner asked for it on 27 Dec. A pool mixes plans and OpenRouter, and a table of shares does not show that a model which can't run moves its work to one that costs dollars.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
