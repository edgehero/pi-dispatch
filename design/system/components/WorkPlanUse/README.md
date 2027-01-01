How full each plan is: can work go on on this plan, and how do I know?

**Built by #1746 and #1751**, part of #1675, on Subscriptions, Connections, Models, Models in full, Change models, Spend and in the terminal. Google's number is confirmed on a live account for a month that was used up (`OQ-064`), and stops no job. What pays for the next job stands on Subscriptions, When one is full, and on Spend, in Included credit.

**How a person uses it.**
- **A bar is a number that the provider gave.** pi-dispatch works out none itself, and its own runs are never drawn as a part of a plan.
- **When it was read** stands beside each plan. A number of more than 5 minutes ago is grey. Opening the page asks for a new one, at most once in 5 minutes for a login, and that costs nothing.
- **Claude** has 5 hours and a week, and a limit for the Fable models where the plan has one. It stands there by the name Anthropic gives it.
- **When only that one is full (#1751)** the other Claude models go on. Fable goes on with the credit that came with the plan, and waits once that is used up.
- **What pays for the next job** is one row on every page, always in the same order: its plan, its credit, the next login, wait. The credit goes first of what is not the plan, since it costs nothing more and is gone at the end of its month.
- **Paid extra usage goes last**, after the next login, since it is money on the bill. It is a step of the row only where a person turned it on. A plan that fills up during a run is the exception: the provider bills the rest of that run by itself, up to its own limit.
- **Google AI Ultra** has its month, with the day it starts again as Google says it, and which part of what was used went to each model (#1874). It is the allowance for apps such as pi, apart from what a person uses in Gemini.
- **Antigravity**, Google's own agent, has limits of its own (#1778): 5 hours and a week on Google AI Pro and Ultra, a week alone on the free plan and Plus. It stands by its machine and never in the row of a login, since it does not say which account it is signed in to. Whether it goes on with paid credits is always said.
- **Jobs with Antigravity** have a sign-in of their own on each machine, apart from a person's own program there (#1870). Each machine has its line, with Sign in or Sign out, also where that program is not there.
- **ChatGPT** has no bar. OpenAI gives apps no number, and asks them to open Usage in ChatGPT. So the line says that, with what ran on it from here, when it last worked and when it was last full. It never says has room. In ChatGPT a person can set what part of the week pi-dispatch may take, from 10% to 100%.
- **A full ChatGPT** can be the plan, or the part of it that you gave pi-dispatch in ChatGPT. OpenAI does not say which, and neither does the page.
- **An OpenRouter key** is in dollars, and stands apart from what was paid and from the plans. They are never one sum.
- **Each model of a pool** says what it draws now, with the share you gave it under that. Can it run? is answered by its last run that worked, which costs nothing. The paid check is only for a model that never ran.
- **A provider that stops on a day**, as Google's pilot does on 9 January, is in Needs a look two weeks before, with what uses it.

**Panels.** `p-wplu-each`, `p-wplu-chat`, `p-wplu-google`, `p-wplu-agent`, `p-wplu-where`, `p-wplu-family`, `p-wplu-extra`, `p-wplu-model`, `p-wplu-states`.

**The server provides.** Claude's read (`auth usage`, issue #1340) with its limits for one family of models, Google's read, the last run that worked for each model, and when a plan was last full (`docs/subscription-auth.md`, How full each plan is).

**Why it works this way.** WorkLoginsCalm, WorkConnectionsCalm, WorkPools and WorkSpendCalm draw their plans with these functions (`planuse.py`), so they can't disagree. The owner, 29 Dec, with a line of Models: look if the plans will show accurately, and also for OpenAI and Google.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
