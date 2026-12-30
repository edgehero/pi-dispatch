# From in the loop to out of the loop

Every job takes the same path. What changes, stage by stage, is how much of it needs you, and pi-dispatch never asks you to trust
more than you have seen. Every screen on this page shows sample data.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="images/explain/one-job-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="images/explain/one-job-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="images/explain/one-job-dark.png?v=2026-11-04">
  <img src="images/explain/one-job.png?v=2026-11-05" alt="An animation of one job in five steps, under the headline: you pay for AI only while the agent works. Something starts it: a schedule, an issue, or you. It waits in line, and nothing runs yet. It is checked: over a limit, it is refused. The agent works in a sealed box, and if it needs you it stops to ask. You decide on a proposed change: you accept it, not pi-dispatch. A strip under the steps shows no AI cost in the first three and the last, and AI cost only where the agent works. A job crosses the strip and it fills only there. A second job is refused at the check.">
</picture>

<sub>On a folder on your own machine there is no proposed change: the job edits that folder directly.</sub>

### 1. In the loop: watch it work and step in

You start a job and follow it live: what it is doing, which step of its plan it is on, what it said. If it heads the
wrong way you tell it, and it reads your message before its next step. You do not have to start over and pay for the
same work twice. ([Steering](steering.md), [chat](chat.md))

**To get here:** start the worker from the checklist. Give it a folder that is a git repository, with your work committed, because
a job on a folder edits it directly. Then open **Runs** in the console and read along.

```bash
./node_modules/.bin/pi-dispatch run ./my-project --task "add type hints" --flow tidy
```

A flow is a short text file of instructions in your project, such as `.pi/skills/tidy/SKILL.md`. The
[`examples/`](../examples/) folder has one to copy.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-run-live-dark.png?v=2026-12-29">
  <img src="images/console/console-run-live.png?v=2026-12-29" alt="A running job in the console: the phases of its plan with the one it is on, what pi does now line by line, the message sent to it, the lines it changed so far, and what it uses">
</picture>

### 2. Near the loop: it comes to you when it needs you

Now it works alone, and you hear from it only when it has a question or needs permission. A job with a question stops
and waits. Nothing runs and no model is paid for while it waits, and your answer picks the work up where it stopped. A
gate can make it ask before a named action, and a rule you write can have an answer drafted for you to read and send. A
question is the agent's own words, so your instructions decide how it asks: what it found, your options, what it recommends.
([Parked questions](sessions.md#parked-jobs-the-agent-asks-then-waits), [approval gates](approval-gates.md),
[answer rules](answer-rules.md))

**To get here:** on **Triggers**, add a rule: every night at three, or whenever an issue gets the label `pi:fix`. Turn on **steer**
in the form, so you can also tell its jobs what to do while they work. To let a job stop and ask you, add `resume` and `awaitInput`
to the rule in `triggers.json`, which is a job for your technical person.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-question-dark.png?v=2026-12-28">
  <img src="images/console/console-question.png?v=2026-12-28" alt="A run that stopped to ask: the question in its own words, what it suggests and why, what waits on it, and the answers to pick from, each with what it does, or your own words">
</picture>

### 3. Out of the loop: you review what comes back

Now the work starts without you: on a schedule, when someone labels an issue or comments on it, or (as a read only
investigation) when an alert comes in. A second job can review a proposed change, and the first can answer what it finds, so
what reaches you has already been read by an AI. That is a review, not an approval: the decision stays yours. You read the
results when it suits you. **Zero touch** tells you how far you have
come: how often runs needed a person, per project, over the last 7, 30 or 90 days.
([Triggers](triggers.md), [watching alerts](watch.md), [Zero touch](zero-touch.md))

A label, comment or review can also start a job in a folder on your machine. Several arriving together can become one job;
more arriving while it works leave at most one follow up. Jobs sharing that folder take turns, including scheduled jobs.
Your technical person sets up [what runs and who may start it](triggers.md#a-forge-event-running-a-local-command).

**To get here:** read **Zero touch** under Runs. It counts per project and repository, not per kind of work, with a goal of zero
and a marker at 5%. When a project rarely needs you, add a job that reviews each proposed change, let it run, and read what comes
back. You are out of the loop for that work, and still in charge of what ships.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="images/explain/when-to-step-back-dark-still.png?v=2026-11-04b">
  <source media="(prefers-reduced-motion: reduce)" srcset="images/explain/when-to-step-back-still.png?v=2026-11-04b">
  <source media="(prefers-color-scheme: dark)" srcset="images/explain/when-to-step-back-dark.png?v=2026-11-04b">
  <img src="images/explain/when-to-step-back.png?v=2026-11-04b" alt="An animation of three projects under the headline: step back when the numbers say you can. Zero touch shows how often runs needed a person, per project, over the last 8 weeks, with a dashed line at 5 percent. This is sample data. The rate for ops falls to 3 percent, which reads under goal. Nothing happens by itself: after a pause the words say your choice, and only then do you step from near the loop to out of the loop. The rate for web falls to 16 percent, above goal, and you stay near the loop. The rate for billing rises to 32 percent, which reads high, and you stay in the loop. Aim for zero. The dashed line at 5 percent is a guide, not permission: you decide.">
</picture>

<sub>Sample data. Nothing moves a project for you: the number tells you, and you decide.</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-zero-touch-dark.png?v=2026-12-28">
  <img src="images/console/console-zero-touch.png?v=2026-12-28" alt="The Zero touch page: the question runs keep asking with the line pi wrote to answer it, how often a run needed a person, whether the last fixes helped, and why they needed one">
</picture>

Out of the loop does not mean out of control. The spending limits hold with nobody watching and every job stays in its
box. By default, a person still merges. You can explicitly [allow a job to land its change](triggers.md#allowing-a-job-to-land-its-change).

## Manage a swarm of agents

Once one kind of work runs without you, you can run many at once, across your projects and machines. That is dark engineering in
practice, and your job changes: you stop watching an agent and start looking after a floor of them.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="images/explain/many-at-once-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="images/explain/many-at-once-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="images/explain/many-at-once-dark.png?v=2026-11-04">
  <img src="images/explain/many-at-once.png?v=2026-11-04" alt="An animation of many agents at once, under the headline: many agents, one place to run them. New work comes from a schedule, an issue or a comment, and waits in line. Two machines hold eight boxes, each with one agent that works, asks or reviews, or open for the next job, under one budget. One page tells you how many need you and how many are running. One switch stops new work: new work waits in line, running jobs finish, and when it is switched back on the line moves again.">
</picture>

- **One line.** Every job from every project waits its turn, and starts only when a machine has room for it.
- **One budget.** Your limits hold across all of them, however many run, with a share per project if you want one
  ([budget split](allocation.md)).
- **One place.** Where every task is, what needs you and what pi is working on, and one click away, what is waiting and why.
- **One switch** that stops new work everywhere. Jobs already running finish, and what is waiting stays in line.
- **One number.** **Zero touch** says how often runs needed a person, per project, so you can see how far the lights have really
  gone out.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-overview-dark.png?v=2026-12-28">
  <img src="images/console/console-overview.png?v=2026-12-28" alt="The console's home page: one question with what pi suggests and the answers to press, two more requests under it, three goals with their days to spare, how many tasks are in each step from in line to done, and what ran today per project">
</picture>

<sub>Home: what needs you, how the goals stand and where the work is. What is waiting and why is one click away.</sub>

**It looks after the swarm, and does not direct it.** pi-dispatch adds no agent of its own, does not plan the work, and does not
have agents talk to each other: each job works alone, in its own box. They work together in the ways you set up: a second job
reviews the first, two jobs race on one issue for you to compare ([replicas](replicas.md)), or a flow plans how one budget is
split across projects ([portfolio manager](portfolio-manager.md)).
