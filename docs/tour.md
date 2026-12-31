# A tour of the console

What each page of the web page is for, with a picture. Every screen shows sample data. [The operator console](console.md) has every page in full, and
[From in the loop to out of the loop](stepping-back.md) shows Home, a live run, a question and Zero touch.

**Set up:** which subscription pi may use, then five questions on what it may do for you and where that work lives. You see everything before it is
made. Prefer to do it yourself? **Do it by hand** has every step with its button ([first run](console.md#first-run)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-setup-dark.png?v=2026-12-29b">
  <img src="images/console/console-setup.png?v=2026-12-29b" alt="The setup page: one question, which subscription may pi use, with a button to sign in to Claude, ChatGPT and Google AI Ultra, and a small line that says how far the machine is">
</picture>

**Spend:** today, this week and this month against your limits, and where the money went
([insights](insights.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-spend-dark.png?v=2026-12-25">
  <img src="images/console/console-spend.png?v=2026-12-25" alt="The Spend page: what was paid today and in 7 days, how many changes were merged and what one cost, each day's dollars under the daily limit, what the plans have left, and what each project paid of its share">
</picture>

**Fleet:** every machine and what it is doing, with one switch that stops new work everywhere
([several machines](multi-host.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-fleet-dark.png?v=2026-12-29">
  <img src="images/console/console-fleet.png?v=2026-12-29" alt="The Fleet page: each machine with its slots drawn and the job in each, room for one more where a slot is free, its memory and processor, the one problem that needs a fix with its button, and the switch that pauses everything">
</picture>

**Residents:** an agent that keeps running instead of starting for each job, such as one that sorts new issues all day.
It runs beside the jobs, outside their slots, with a daily budget of its own when it calls a model. Its page in the
console says what it is doing, in its own words and numbers, and it can ask you a question there: your answer goes to
it, and starts nothing that costs money. The switch that stops new work everywhere stops residents too
([residents](residents.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-resident-dark.png?v=2026-12-29">
  <img src="images/console/console-resident.png?v=2026-12-29" alt="An always-on automation's page: its day is spent, with Raise its day; the two questions that wait for you, one with its choices and one to approve or decline; then what it does today as a drawing, with a run that ended coming in, and one message to another automation and two questions to you going out">
</picture>

**Models and fallbacks:** name a job for what it needs (a planner, an editor) and choose the model per project, with fallbacks in
order. The page shows which model is resting and why, and suggests a cheaper model with the numbers to compare.
A **pool** is a mix of models under one name: each run draws one, and a change reaches every automation that uses it
([model roles](model-roles.md), [model pools](model-pools.md), [fallback models](model-failover.md), [canaries](canary.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-models-dark.png?v=2026-12-24">
  <img src="images/console/console-models.png?v=2026-12-24" alt="The Models page: pi's advice with how many pull requests each model merged and what each cost, every role with its model and its fallbacks in order, two models cooling down with the jobs that wait for them, and what the plan and the key have left">
</picture>

**Your subscription's limits:** how much of its five hour and seven day windows is used, and when each resets
([subscriptions](subscription-auth.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-subscription-dark.png?v=2026-12-24">
  <img src="images/console/console-subscription.png?v=2026-12-24" alt="A subscription on the Change models page: the account windows, how much of each is used and when it resets, and that jobs wait or draw again among the other plans, never onto a key">
</picture>

**Approvals:** a job can ask permission before a named action, such as spending more. It stops and costs nothing until you decide
([approval gates](approval-gates.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-approval-dark.png?v=2026-12-28">
  <img src="images/console/console-approval.png?v=2026-12-28" alt="A task that asks to raise its limit from 5 to 8 dollars: what is left and what it holds up on the left, and on the right four ways to answer (approve, decline, ship what works, ask a question back), each with what it does, and why pi suggests the first">
</picture>

**Drafted answers:** a rule you write can have the agent draft an answer to a question from sources it read. You read it, and only
you send it ([answer rules](answer-rules.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-draft-dark.png?v=2026-12-29">
  <img src="images/console/console-draft.png?v=2026-12-29" alt="A question on its task with an answer drafted for it: the sources it cites, why the rule let it draft, and buttons to open the draft, write your own answer or drop it">
</picture>

**Picking up where it stopped:** if a machine restarts or a job's box dies, a job that opted in continues from its last checkpoint
instead of paying for everything again ([durable runs](durable-runs.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-recovery-dark.png?v=2026-12-28">
  <img src="images/console/console-recovery.png?v=2026-12-28" alt="A run that lost its first attempt and goes on as a recovery job: the marks of the checkpoints it had written, the attempt that failed and what it cost, and the recovery at work">
</picture>

**Trying it yourself:** reopen a finished job's workspace in a fresh box with no keys, or prepare one from scratch, and open it in your
own terminal or your browser. The page says what pi can load there, which is only what the project holds
([sandboxes](sandbox.md), [browser terminal](sandbox-gateway.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-sandboxes-dark.png?v=2026-12-28">
  <img src="images/console/console-sandboxes.png?v=2026-12-28" alt="The Sandboxes page: one kept workspace opened up, with its image, its network and how long it is kept, a button to attach in your terminal, and a port to publish">
</picture>

**Updates:** which version of pi and which extensions your jobs run, what is newer, a capped trial on a real job, and Adopt. Nothing
updates by itself ([updates](console.md#updates)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-updates-dark.png?v=2026-12-28">
  <img src="images/console/console-updates.png?v=2026-12-28" alt="The Updates page: what is newer, a line each with the button for its next step, and how an update gets in, in four steps">
</picture>

**Projects:** group your repositories into a project, with its own limits, share of the budget and history, and see
[what its runs loaded](what-a-job-gets.md) on each machine ([projects](projects.md), [budget split](allocation.md)). Its page says what
it works toward and by which day, what it merged and what that cost, whether its main branch is green, and what waits for you
([goals](goals.md), [health targets](watch.md#health-targets), [what a project knows](knowledge.md), [views](project-views.md), [progress week by week](progress.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-project-dark.png?v=2026-12-28">
  <img src="images/console/console-project.png?v=2026-12-28" alt="One project's Settings: three things that need a look (jobs that hold twice the memory they need, a target that could not be measured, a machine that loads something else), what pi may do here as five switches, what it may spend, what pi does not ask again, and the other settings with how each stands">
</picture>

**An automation:** what it did in 30 days and what that cost, what each of its models merged, when it may run and its limits. Its tabs have every
setting with the value that holds, its runs, what it may merge, and [what its jobs get](what-a-job-gets.md) on each machine. A schedule also gets a
button that fires it now ([triggers](triggers.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-trigger-dark.png?v=2026-12-28">
  <img src="images/console/console-trigger.png?v=2026-12-28" alt="One automation: an approval that waits for a person with what pi suggests, 18 pull requests merged in 30 days with what each cost and a bar for each week, the pool it draws its models from as it is set and as it draws now with what each model merged, and its week with its limits">
</picture>

**Your phone:** every page fits, for answering a question from wherever you are. The console listens only on its own machine
unless you set it up otherwise, so reaching it from a phone takes a private tunnel
([from another machine](console.md#from-another-machine)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-overview-phone-dark.png?v=2026-12-28">
  <img src="images/console/console-overview-phone.png?v=2026-12-28" alt="The home page on a phone, one column, with what needs you at the top and the goals under it" width="320">
</picture>

## Costs, projects and capacity

**Costs.** A turn limit per job, job and token caps for the whole deployment, dollar caps per day, week and month, and a dollar
cap per job. Caps can apply per repo, folder, model or project. Every job writes a durable record of ids and the names you configured,
never issue or comment text, with a usage ledger per model that Spend prices ([`costs.md`](costs.md),
[`insights.md`](insights.md)). What the job loaded is on that record: the names and versions of what you staged and configured,
the tools those brought, and counts for what the repo holds. A repo's own extension runs in the process that reports this, so the
worker checks each name against what it knows and holds a tool's name to one narrow shape
([what a run loaded](console.md#what-a-run-loaded)). A zero rate run with no declared plan reads `$0 (unrated)`, never "free".

**Projects and split.** Group repos and folders into projects and cap each as one. Set a dollar total with a floor per project, and a
flow can move money between projects inside it, never above the total or below a floor. Every move is logged and can be reverted
([`projects.md`](projects.md), [`allocation.md`](allocation.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-budget-split-dark.png?v=2026-12-25">
  <img src="images/console/console-budget-split.png?v=2026-12-25" alt="The Budget split page: the weekly total, and for each project its floor, weight, share and spend, what it merged in 30 days, what one merged change cost, and what is on its roadmap">
</picture>

**Capacity.** Each machine keeps its own memory and CPU budget, and room is kept for a waiting big job so small ones cannot starve it.
The console, `pi-dispatch capacity` and `doctor` report how busy each host was. They count jobs only: a machine busy with other work
reads as idle ([`sizing.md`](sizing.md), [`insights.md`](insights.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-capacity-dark.png?v=2026-12-25">
  <img src="images/console/console-capacity.png?v=2026-12-25" alt="The Capacity page: how busy the machines are, the most jobs at once against the slots, the wait for a slot, and a chart of each machine's day">
</picture>

**Map.** Which rule starts which skill, what chained to what, and what each paid in 30 days ([`graph.md`](graph.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-flows-dark.png?v=2026-12-28">
  <img src="images/console/console-flows.png?v=2026-12-28" alt="The map: a line for each rule from what starts it to its skill and what that chains to, with its runs and what they paid in 30 days, grouped by forge and folder">
</picture>

The console also has [Models](console.md#the-screens), [Watch](watch.md), an [audit log](console.md#the-audit-log)
of every write, and Settings. Each write shows a short preview first, and its button says what it does and the most it may cost.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-steer-confirm-dark.png?v=2026-12-29">
  <img src="images/console/console-steer-confirm.png?v=2026-12-29" alt="The preview of a message to a run: pi reads it before its next step, the run's own limit pays, Withdraw takes it back until pi has read it, and one Send button">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-watch-dark.png?v=2026-12-28">
  <img src="images/console/console-watch.png?v=2026-12-28" alt="The Watch page: what came in today, what was found, the rules, and who decides">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-audit-dark.png?v=2026-12-28">
  <img src="images/console/console-audit.png?v=2026-12-28" alt="The audit log: a sentence for each thing people and agents did, and that nothing was changed after the fact">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-config-dark.png?v=2026-12-28">
  <img src="images/console/console-config.png?v=2026-12-28" alt="Defaults for every job: what a job gets, what all jobs share, when nothing starts and who has a limit of its own">
</picture>
