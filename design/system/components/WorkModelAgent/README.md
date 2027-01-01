Which agent runs a model: what do I gain, what does it lose, and who decides?

**Built (#1778 and #1843, on the table and the trial of #1320).** What runs each model, the choice with how each machine stands, a pool with both agents, what an automation needs, and the jobs themselves. A run and a task that waits stand on WorkAgentTask.

**How a person uses it.**
- **The agent belongs to the model.** It is chosen once, for all models on a login. An automation and a pool go on naming models, and nobody sets an agent for each automation.
- **pi runs everything from the start.** Another agent has to be tried first. Until then no page has a word more than today.
- **The reason to change is a limit.** Each choice shows the limit it draws from, with its bar. Google gives its own agent 5 hours and a week, and apps such as pi a month. So a model with each of its agents can be two lines of one pool.
- **What it can't do stands at the choice**, with the automations that need it, by name. For those a person chooses at the same moment: keep pi there, or leave the model out.
- **What an automation needs** comes from its settings and its skills: a pi extension, messages while it works, an amount in dollars, tools that are left out. It is compared with what a job gets from the agent, which its trial has to show on each machine, and never with what its maker says.
- **Nothing changes agent by itself.** Another agent draws from another limit, so a full or a failing one waits, or its pool draws another line. A job that needs what an agent can't do is refused before it starts, by name.
- **A run says with which agent, from which limit, why this one, and what happens at the limit.** A task that waits says the same, with Run it once with pi.
- **A machine runs it once a person signed in there and its trial passed.** Each machine says how it stands, with the button where a sign-in is missing. Where none can, the page says so before anything is pressed, and names who starts nothing until then.
- **What is around the agent stays the same** for each: the box, the network list, the token and the merge rule.
- **An agent is tried first**, on a stand-in model that costs nothing, and stays at its version until a newer one is tried too.

**Panels.** `p-wag-who`, `p-wag-change`, `p-wag-fits`, `p-wag-run`, `p-wag-pool`, `p-wag-wait`, `p-wag-try`, `p-wag-can`, `p-wag-states`.

**The server provides.** The table of guarantees and the trial (#1320), `run.agent`, the limits of Antigravity (`agy usage --json`), and what each automation needs, from its fields and its skills. How each machine stands is its own word (`agentJobs`). What stands under Antigravity on this card is what a job gets, and sample data.

**Why it works this way.** What it does to a task and to the rest of pi-dispatch is WorkAgentTask. It stands on Models under Who does what, on the Edit tab, on a pool, a run and a waiting task, beside Venues on Fleet, and on Updates. The owner, 29 Dec, about #1778: how to add this to the design, so to use different harnesses based on the model. #1778 asks that a person chooses the agent and that nothing switches silently, so the choice is made for a model, once, and is then the same everywhere.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
