<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:light)" srcset="docs/images/banner-light-still.png?v=2026-11-05">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/banner-still.png?v=2026-11-04b">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.png?v=2026-11-05">
    <img src="docs/images/banner.png?v=2026-11-04b" alt="An animation of the pi-dispatch banner: go from sitting next to one AI coding agent to running many in the background. In the loop, near the loop, out of the loop, dark engineering. On a lit floor you stand beside one agent. As the lights go off, more agents start, and you walk away to the one page that stays lit, whose counts follow the floor. Spending limits that hold, a sealed box for every job, and you decide what ships." width="880">
  </picture>
</p>

https://github.com/user-attachments/assets/129a774b-1dea-4dee-bb4f-3478eff409bc

<sub>One minute, with sound, on what is new in 5.0. The screens show sample data.</sub>

# pi-dispatch

**Go from sitting next to one AI coding agent to running many in the background.**

Working with a coding agent usually means sitting next to it. You type, it works, you check, you type again. That is the
right way to start, but one person can only watch so much. pi-dispatch lets you step back at your own pace, one kind of work
at a time, from in the loop, to near the loop, to out of the loop, until you are looking after a swarm of agents rather than
one.

A dark factory runs with the lights off, because nobody needs to stand on the floor. pi-dispatch brings that idea to software
work: **dark engineering**. It runs the [pi](https://github.com/earendil-works/pi) coding agent for you in the background, on
your own computer or server. Agents start on their own and do the work, and a second agent can review it. Each job happens in
a sealed box that is thrown away afterwards, stops at the spending limit you set, and shows up live on one web page. On a project
on GitHub or GitLab, the work stops by default at a proposed change, so what ships stays a person's decision.
You can [explicitly allow a kind of job to land its change](docs/triggers.md#allowing-a-job-to-land-its-change),
subject to your project's checks and approvals.

It is free and open source. You pay your AI provider for what the agent uses, or use a subscription you already have.

**[Install](#install-in-four-steps)** · **[Open the web page](#open-the-web-page)** · **[How to use it](#how-to-use-it-from-in-the-loop-to-out-of-the-loop)** · **[Manage a swarm](#manage-a-swarm-of-agents)** · **[Common worries](#common-worries)** · **[Words used here](#words-used-here)** · **[For engineers](#for-engineers)**

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/explain/how-close-you-stay-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/explain/how-close-you-stay-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/explain/how-close-you-stay-dark.png?v=2026-11-04">
  <img src="docs/images/explain/how-close-you-stay.png?v=2026-11-04" alt="An animation of one loop of work drawn three times, one above the other, under the headline: decide how closely you watch. In the loop, you are on the track: you watch it work and step in, and a message from you crosses to the agent. Near the loop, you stand just beside it: it works alone and stops to ask when it needs you, and it waits until you answer. Out of the loop, you are far away: it starts without you, a second agent reviews it, and only the change, reviewed by AI, travels to you, and then you decide. At every stage: a spending limit, a sealed box, and the final say stays yours.">
</picture>

<sub>You choose this per kind of work, not once for everything.</sub>

## Install in four steps

**1. Have these ready.** A computer or server that stays on (on a Mac or Windows machine, jobs run only while you are logged in),
[Docker](https://www.docker.com/products/docker-desktop/) and [Node.js](https://nodejs.org) 22.19 or newer, and a key from an AI
provider or a [subscription](docs/subscription-auth.md).

**2. Install it.** If you already use a coding agent, let it do the terminal work with you.

**With Claude Code**, or another coding agent, paste this:

```text
Install pi-dispatch for me: https://github.com/edgehero/pi-dispatch

Use the npm install steps under "By hand" in its README, in a new folder called my-dispatch
in my home folder. First check that Docker is running and Node.js is 22.19 or newer, and tell me
how to fix anything missing. Do not run `pi-dispatch up` yourself, and do not ask me for any key
or password. When you are done, tell me how to run that last command in my own terminal, and
what to expect.
```

That last command is yours to run because it asks before it starts anything on your machine, and it signs you in to the web
page, which should stay out of the chat. Claude Code only does the installing: your jobs run on pi, with your own AI provider key or
subscription.

**With pi**, run this, type `/dispatch` inside pi, and choose **Finish setup in browser**:

```bash
pi install npm:@edgehero/pi-dispatch-admin
```

**In one line**, on a Mac or Linux (from release 5.10.0 on):

```bash
curl -fsSL https://github.com/edgehero/pi-dispatch/releases/latest/download/install.sh | sh
```

It makes one folder, `~/pi-dispatch`, and needs no root. Where Node.js is missing it puts one in that folder. Then it lists what it will do, asks once and
opens your browser, already signed in. [Read it first](install.sh) if you like: its checksum is in the notes of each release. A second machine joins with a line
of its own, from **Fleet > Add a machine** ([how](docs/multi-host.md#add-a-machine)).

**With npx**, the same from a new empty folder, on a Mac or Linux:

```bash
mkdir my-dispatch && cd my-dispatch
npx --yes --ignore-scripts @edgehero/pi-dispatch@5.9.0 up --console
```

It checks the folder first, then lists what it will do and asks once. It installs into that folder and opens your browser, already
signed in. The queue, the network proxy, the worker and the job image start by themselves after that one yes.

**By hand**, install into a folder that will stay there:

```bash
umask 022    # Debian and Ubuntu give 002, and setup refuses files your group could change
mkdir my-dispatch && cd my-dispatch && npm init -y
npm install --save-exact @edgehero/pi-dispatch@5.9.0 @edgehero/pi-dispatch-admin@5.9.0 @earendil-works/pi-coding-agent@1.12.0 --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
./node_modules/.bin/pi-dispatch up --console
```

It asks before it starts anything, then opens your browser on the first question, signed in. Where no browser can open (on a server
you reach from another computer, say) it prints a sign in link that works for 60 seconds instead. Setup in the browser needs a Mac or Linux. On Windows, run
`pi-dispatch up` without `--console`, or choose **Guided setup** in pi, and sign in to the console with a token.

**3. Add a subscription, then answer five questions.** Sign in to Claude, ChatGPT or Google AI Ultra, or give an API key. Your key goes in
here, never in a chat. Then pi asks what it may do for you and where that work lives, and connects GitHub or another git host. You see
everything before it is made, one press makes it, and one press takes it all away again. Prefer to do it yourself? **Do it by hand** has
every step with its button.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-setup-dark.png?v=2026-12-29b">
  <img src="docs/images/console/console-setup.png?v=2026-12-29b" alt="The setup page: one question, which subscription may pi use, with a button to sign in to Claude, ChatGPT and Google AI Ultra, and a small line that says how far the machine is">
</picture>

<details>
<summary>Prefer the terminal? What <code>pi-dispatch doctor</code> checks</summary>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/cli-doctor-light.svg?v=2026-12-01">
  <img src="docs/images/cli-doctor.svg?v=2026-12-01" alt="pi-dispatch doctor before the worker first starts: one line per check, four warnings with their fixes, among them that no worker on this host reports yet, and the verdict that the configuration is checked, with how to start the worker as a service">
</picture>

</details>

**4. Bring your own pi setup, if you have one** ([below](#bring-your-own-pi-setup)), and [run a first job](#how-to-use-it-from-in-the-loop-to-out-of-the-loop). Running it on a
server for good has [its own steps](#set-up-a-host).

## Open the web page

The web page, which the rest of this README calls the console, runs on your own machine at `http://pi-dispatch.localhost:4790`. Bookmark it.
Once you sign in, the browser remembers you: closing it, a restart of the console or days away do not sign you out. (Signing in
with a token instead, leave **Remember this trusted device** ticked under it.) A browser that is not remembered stays signed in
for up to 12 hours, and an hour with nothing happening ends it sooner.

To sign in, or to add another browser:

| Where you are | What to do |
|---|---|
| In a terminal, in the folder you installed into | `./pi-dispatch console` starts the page if it stopped, opens it and signs you in. Where it cannot open a browser it prints a link instead, which works once within 60 seconds |
| In pi, started in that folder | `/dispatch console` opens the page and signs you in, while the page runs |
| In another browser | `./node_modules/.bin/pi-dispatch-console link` prints a link and a short code such as `K7QX-9M2D`. Open the link within 60 seconds, or type the code on the sign-in page within 5 minutes |
| On a server | Forward a port, and make the link on the server ([how](#set-up-a-host)) |
| On Windows | One time links do not work there, so paste a token ([how](docs/console.md#create-the-first-token)) |

**A browser you no longer use?** **Remembered browsers**, the Access tab of Settings in the console, lists every browser that stays
signed in, and removes one. Signing out in a browser also forgets it.

**The page does not load?** The console may have stopped. `./node_modules/.bin/pi-dispatch service status --console` says whether
it runs, and `./node_modules/.bin/pi-dispatch service start --console` starts it ([everything about the console](docs/console.md)).

## How to use it: from in the loop to out of the loop

Every job takes the same path. What changes, stage by stage, is how much of it needs you, and pi-dispatch never asks you to trust
more than you have seen. Every screen on this page shows sample data.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/explain/one-job-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/explain/one-job-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/explain/one-job-dark.png?v=2026-11-04">
  <img src="docs/images/explain/one-job.png?v=2026-11-05" alt="An animation of one job in five steps, under the headline: you pay for AI only while the agent works. Something starts it: a schedule, an issue, or you. It waits in line, and nothing runs yet. It is checked: over a limit, it is refused. The agent works in a sealed box, and if it needs you it stops to ask. You decide on a proposed change: you accept it, not pi-dispatch. A strip under the steps shows no AI cost in the first three and the last, and AI cost only where the agent works. A job crosses the strip and it fills only there. A second job is refused at the check.">
</picture>

<sub>On a folder on your own machine there is no proposed change: the job edits that folder directly.</sub>

### 1. In the loop: watch it work and step in

You start a job and follow it live: what it is doing, which step of its plan it is on, what it said. If it heads the
wrong way you tell it, and it reads your message before its next step. You do not have to start over and pay for the
same work twice. ([Steering](docs/steering.md), [chat](docs/chat.md))

**To get here:** start the worker from the checklist. Give it a folder that is a git repository, with your work committed, because
a job on a folder edits it directly. Then open **Runs** in the console and read along.

```bash
./node_modules/.bin/pi-dispatch run ./my-project --task "add type hints" --flow tidy
```

A flow is a short text file of instructions in your project, such as `.pi/skills/tidy/SKILL.md`. The
[`examples/`](examples/) folder has one to copy.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-run-live-dark.png?v=2026-12-29">
  <img src="docs/images/console/console-run-live.png?v=2026-12-29" alt="A running job in the console: the phases of its plan with the one it is on, what pi does now line by line, the message sent to it, the lines it changed so far, and what it uses">
</picture>

### 2. Near the loop: it comes to you when it needs you

Now it works alone, and you hear from it only when it has a question or needs permission. A job with a question stops
and waits. Nothing runs and no model is paid for while it waits, and your answer picks the work up where it stopped. A
gate can make it ask before a named action, and a rule you write can have an answer drafted for you to read and send. A
question is the agent's own words, so your instructions decide how it asks: what it found, your options, what it recommends.
([Parked questions](docs/sessions.md#parked-jobs-the-agent-asks-then-waits), [approval gates](docs/approval-gates.md),
[answer rules](docs/answer-rules.md))

**To get here:** on **Triggers**, add a rule: every night at three, or whenever an issue gets the label `pi:fix`. Turn on **steer**
in the form, so you can also tell its jobs what to do while they work. To let a job stop and ask you, add `resume` and `awaitInput`
to the rule in `triggers.json`, which is a job for your technical person.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-question-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-question.png?v=2026-12-28" alt="A run that stopped to ask: the question in its own words, what it suggests and why, what waits on it, and the answers to pick from, each with what it does, or your own words">
</picture>

### 3. Out of the loop: you review what comes back

Now the work starts without you: on a schedule, when someone labels an issue or comments on it, or (as a read only
investigation) when an alert comes in. A second job can review a proposed change, and the first can answer what it finds, so
what reaches you has already been read by an AI. That is a review, not an approval: the decision stays yours. You read the
results when it suits you. **Zero touch** tells you how far you have
come: how often runs needed a person, per project, over the last 7, 30 or 90 days.
([Triggers](docs/triggers.md), [watching alerts](docs/watch.md), [Zero touch](docs/zero-touch.md))

A label, comment or review can also start a job in a folder on your machine. Several arriving together can become one job;
more arriving while it works leave at most one follow up. Jobs sharing that folder take turns, including scheduled jobs.
Your technical person sets up [what runs and who may start it](docs/triggers.md#a-forge-event-running-a-local-command).

**To get here:** read **Zero touch** under Runs. It counts per project and repository, not per kind of work, with a goal of zero
and a marker at 5%. When a project rarely needs you, add a job that reviews each proposed change, let it run, and read what comes
back. You are out of the loop for that work, and still in charge of what ships.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/explain/when-to-step-back-dark-still.png?v=2026-11-04b">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/explain/when-to-step-back-still.png?v=2026-11-04b">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/explain/when-to-step-back-dark.png?v=2026-11-04b">
  <img src="docs/images/explain/when-to-step-back.png?v=2026-11-04b" alt="An animation of three projects under the headline: step back when the numbers say you can. Zero touch shows how often runs needed a person, per project, over the last 8 weeks, with a dashed line at 5 percent. This is sample data. The rate for ops falls to 3 percent, which reads under goal. Nothing happens by itself: after a pause the words say your choice, and only then do you step from near the loop to out of the loop. The rate for web falls to 16 percent, above goal, and you stay near the loop. The rate for billing rises to 32 percent, which reads high, and you stay in the loop. Aim for zero. The dashed line at 5 percent is a guide, not permission: you decide.">
</picture>

<sub>Sample data. Nothing moves a project for you: the number tells you, and you decide.</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-zero-touch-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-zero-touch.png?v=2026-12-28" alt="The Zero touch page: the question runs keep asking with the line pi wrote to answer it, how often a run needed a person, whether the last fixes helped, and why they needed one">
</picture>

Out of the loop does not mean out of control. The spending limits hold with nobody watching and every job stays in its
box. By default, a person still merges. You can explicitly [allow a job to land its change](docs/triggers.md#allowing-a-job-to-land-its-change).

## Manage a swarm of agents

Once one kind of work runs without you, you can run many at once, across your projects and machines. That is dark engineering in
practice, and your job changes: you stop watching an agent and start looking after a floor of them.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/explain/many-at-once-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/explain/many-at-once-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/explain/many-at-once-dark.png?v=2026-11-04">
  <img src="docs/images/explain/many-at-once.png?v=2026-11-04" alt="An animation of many agents at once, under the headline: many agents, one place to run them. New work comes from a schedule, an issue or a comment, and waits in line. Two machines hold eight boxes, each with one agent that works, asks or reviews, or open for the next job, under one budget. One page tells you how many need you and how many are running. One switch stops new work: new work waits in line, running jobs finish, and when it is switched back on the line moves again.">
</picture>

- **One line.** Every job from every project waits its turn, and starts only when a machine has room for it.
- **One budget.** Your limits hold across all of them, however many run, with a share per project if you want one
  ([budget split](docs/allocation.md)).
- **One place.** Where every task is, what needs you and what pi is working on, and one click away, what is waiting and why.
- **One switch** that stops new work everywhere. Jobs already running finish, and what is waiting stays in line.
- **One number.** **Zero touch** says how often runs needed a person, per project, so you can see how far the lights have really
  gone out.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-overview-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-overview.png?v=2026-12-28" alt="The console's home page: one question with what pi suggests and the answers to press, two more requests under it, three goals with their days to spare, how many tasks are in each step from in line to done, and what ran today per project">
</picture>

<sub>Home: what needs you, how the goals stand and where the work is. What is waiting and why is one click away.</sub>

**It looks after the swarm, and does not direct it.** pi-dispatch adds no agent of its own, does not plan the work, and does not
have agents talk to each other: each job works alone, in its own box. They work together in the ways you set up: a second job
reviews the first, two jobs race on one issue for you to compare ([replicas](docs/replicas.md)), or a flow plans how one budget is
split across projects ([portfolio manager](docs/portfolio-manager.md)).

## Is this for you?

It works on code: a project on GitHub, GitLab, Forgejo or Azure DevOps, or a folder under git on your own machine. It fits
when the same kind of software work keeps coming back and you would rather not sit through it:

- a nightly job that tidies a code base, updates a report or sorts new issues;
- "label an issue and a proposed fix appears", for small everyday fixes;
- answering review comments on the changes the agent proposed;
- several projects sharing one queue, one budget and one page.

For a one off task on your own machine, plain pi is enough.

## Common worries

**Do I need to be a developer?** To use it day to day, mostly not: the web page is where you read what happened, answer
questions, approve, add a schedule, change limits and choose what each kind of job may use, and you describe a recurring job in plain sentences. To set it up
you need a terminal, and a coding agent or someone comfortable with one can do most of that for you. Now and then a setting the page does not offer needs one too. And what it hands you
is code, so someone should be able to judge it before it ships.

**Can it run up a bill?** You set limits in dollars and in jobs, per day, week and month, for everything or per project. A
job over a limit is refused before it starts, and a job with its own cap is stopped before any model call that could
take it past that cap. Also set a spending limit at your AI provider, as a last line
([costs](docs/costs.md), [limits](docs/scoped-limits.md)).

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/explain/limits-inside-limits-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/explain/limits-inside-limits-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/explain/limits-inside-limits-dark.png?v=2026-11-04">
  <img src="docs/images/explain/limits-inside-limits.png?v=2026-11-04" alt="An animation of limits drawn inside one another, under the headline: a job has to fit inside every limit. Innermost, one job with its own limit, which stops before an AI call that could pass that limit. Around it one project with its own limits, around that all your jobs per day, week and month, and outermost, dashed because you set it with them, your AI provider's limit, your last line of defence. Two jobs go in and the meters rise. A job that does not fit is refused before it starts, at no AI cost.">
</picture>

**Can it break my project?** On GitHub, GitLab, Forgejo or Azure DevOps a job works on a fresh copy and comes back with a
pull request for you to review, and on GitHub pi-dispatch refuses a repository whose default branch is not protected. A job
on a folder on your own machine edits that folder directly, with no undo, so it refuses a folder with uncommitted
changes unless you force it.

**Can it reach my passwords or my other files?** A job sees only its own project, inside its box, and can reach only the
internet addresses you allow. Your GitHub or GitLab token does go in, and the agent can read it, so a narrow token beats your whole
login. For Anthropic, OpenAI and OpenRouter it gets a token that ends with the job instead of your key, once
[the model relay](docs/model-relay.md) runs. Without it, or with another provider, the key goes in too
([`SECURITY.md`](SECURITY.md) says plainly what is and is not defended).

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/explain/in-and-out-of-the-box-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/explain/in-and-out-of-the-box-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/explain/in-and-out-of-the-box-dark.png?v=2026-11-04">
  <img src="docs/images/explain/in-and-out-of-the-box.png?v=2026-11-04" alt="An animation of a sealed box with the agent inside, thrown away afterwards, a fresh one for every job. Going in: your project, and instructions that are read only. Two keys go in too, and it can read them: your AI provider key and a GitHub or GitLab key. Coming out: a proposed change, and what it did and cost. It can reach only addresses you allow, and nothing else. Your other files and your other passwords stay out. The agent can read both keys, so limit what each key can do, so a leak does less harm.">
</picture>

**What if the machine restarts or a job dies?** The queue is kept on disk, so waiting jobs are still there. A job that
was running is lost or started over, unless its trigger opts into continuing from its last checkpoint
([durable runs](docs/durable-runs.md)).

**What does it cost?** pi-dispatch is free, under the MIT license. You pay your AI provider and for the machine it runs on.
There is no typical figure, because a job's cost depends on your model and on the work, so start with a low daily limit and
read what it spent. The console shows what each project, job type, model and day cost, and whether a subscription would
pay off ([insights](docs/insights.md)).

**Can I use a subscription I already pay for?** Yes, if you set it up on purpose: ChatGPT sign in, Claude through a
community bridge (an extension that connects your subscription to pi), or a Google AI Ultra plan. It never falls back to spending an API key behind your
back, and the console shows how much of your subscription's limit is left. Read your provider's terms first: whether they
allow this is theirs to say, not ours ([subscriptions](docs/subscription-auth.md)).

**What if my AI provider is down, or I hit its limit?** You can list fallback models in the order you prefer. A job that
is rate limited, out of quota or hitting an overloaded provider tries the next model on its next attempt, and that model
rests for a while before it is tried again ([fallback models](docs/model-failover.md)). With no fallback, the job waits or
fails with a reason you can read, and nothing is spent on it in the meantime.

## What else it does

**Spend:** today, this week and this month against your limits, and where the money went
([insights](docs/insights.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-spend-dark.png?v=2026-12-25">
  <img src="docs/images/console/console-spend.png?v=2026-12-25" alt="The Spend page: what was paid today and in 7 days, how many changes were merged and what one cost, each day's dollars under the daily limit, what the plans have left, and what each project paid of its share">
</picture>

**Fleet:** every machine and what it is doing, with one switch that stops new work everywhere
([several machines](docs/multi-host.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-fleet-dark.png?v=2026-12-29">
  <img src="docs/images/console/console-fleet.png?v=2026-12-29" alt="The Fleet page: each machine with its slots drawn and the job in each, room for one more where a slot is free, its memory and processor, the one problem that needs a fix with its button, and the switch that pauses everything">
</picture>

**Residents:** an agent that keeps running instead of starting for each job, such as one that sorts new issues all day.
It runs beside the jobs, outside their slots, with a daily budget of its own when it calls a model. Its page in the
console says what it is doing, in its own words and numbers, and it can ask you a question there: your answer goes to
it, and starts nothing that costs money. The switch that stops new work everywhere stops residents too
([residents](docs/residents.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-resident-dark.png?v=2026-12-29">
  <img src="docs/images/console/console-resident.png?v=2026-12-29" alt="An always-on automation's page: its day is spent, with Raise its day; the two questions that wait for you, one with its choices and one to approve or decline; then what it does today as a drawing, with a run that ended coming in, and one message to another automation and two questions to you going out">
</picture>

**Models and fallbacks:** name a job for what it needs (a planner, an editor) and choose the model per project, with fallbacks in
order. The page shows which model is resting and why, and suggests a cheaper model with the numbers to compare.
A **pool** is a mix of models under one name: each run draws one, and a change reaches every automation that uses it
([model roles](docs/model-roles.md), [model pools](docs/model-pools.md), [fallback models](docs/model-failover.md), [canaries](docs/canary.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-models-dark.png?v=2026-12-24">
  <img src="docs/images/console/console-models.png?v=2026-12-24" alt="The Models page: pi's advice with how many pull requests each model merged and what each cost, every role with its model and its fallbacks in order, two models cooling down with the jobs that wait for them, and what the plan and the key have left">
</picture>

**Your subscription's limits:** how much of its five hour and seven day windows is used, and when each resets
([subscriptions](docs/subscription-auth.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-subscription-dark.png?v=2026-12-24">
  <img src="docs/images/console/console-subscription.png?v=2026-12-24" alt="A subscription on the Change models page: the account windows, how much of each is used and when it resets, and that jobs wait or draw again among the other plans, never onto a key">
</picture>

**Approvals:** a job can ask permission before a named action, such as spending more. It stops and costs nothing until you decide
([approval gates](docs/approval-gates.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-approval-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-approval.png?v=2026-12-28" alt="A task that asks to raise its limit from 5 to 8 dollars: what is left and what it holds up on the left, and on the right four ways to answer (approve, decline, ship what works, ask a question back), each with what it does, and why pi suggests the first">
</picture>

**Drafted answers:** a rule you write can have the agent draft an answer to a question from sources it read. You read it, and only
you send it ([answer rules](docs/answer-rules.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-draft-dark.png?v=2026-12-29">
  <img src="docs/images/console/console-draft.png?v=2026-12-29" alt="A question on its task with an answer drafted for it: the sources it cites, why the rule let it draft, and buttons to open the draft, write your own answer or drop it">
</picture>

**Picking up where it stopped:** if a machine restarts or a job's box dies, a job that opted in continues from its last checkpoint
instead of paying for everything again ([durable runs](docs/durable-runs.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-recovery-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-recovery.png?v=2026-12-28" alt="A run that lost its first attempt and goes on as a recovery job: the marks of the checkpoints it had written, the attempt that failed and what it cost, and the recovery at work">
</picture>

**Trying it yourself:** reopen a finished job's workspace in a fresh box with no keys, or prepare one from scratch, and open it in your
own terminal or your browser. The page says what pi can load there, which is only what the project holds
([sandboxes](docs/sandbox.md), [browser terminal](docs/sandbox-gateway.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-sandboxes-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-sandboxes.png?v=2026-12-28" alt="The Sandboxes page: one kept workspace opened up, with its image, its network and how long it is kept, a button to attach in your terminal, and a port to publish">
</picture>

**Updates:** which version of pi and which extensions your jobs run, what is newer, a capped trial on a real job, and Adopt. Nothing
updates by itself ([updates](docs/console.md#updates)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-updates-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-updates.png?v=2026-12-28" alt="The Updates page: what is newer, a line each with the button for its next step, and how an update gets in, in four steps">
</picture>

**Projects:** group your repositories into a project, with its own limits, share of the budget and history, and see
[what its runs loaded](#what-a-job-gets) on each machine ([projects](docs/projects.md), [budget split](docs/allocation.md)). Its page says what
it works toward and by which day, what it merged and what that cost, whether its main branch is green, and what waits for you
([goals](docs/goals.md), [health targets](docs/watch.md#health-targets), [what a project knows](docs/knowledge.md), [views](docs/project-views.md), [progress week by week](docs/progress.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-project-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-project.png?v=2026-12-28" alt="One project's Settings: three things that need a look (jobs that hold twice the memory they need, a target that could not be measured, a machine that loads something else), what pi may do here as five switches, what it may spend, what pi does not ask again, and the other settings with how each stands">
</picture>

**An automation:** what it did in 30 days and what that cost, what each of its models merged, when it may run and its limits. Its tabs have every
setting with the value that holds, its runs, what it may merge, and [what its jobs get](#what-a-job-gets) on each machine. A schedule also gets a
button that fires it now ([triggers](docs/triggers.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-trigger-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-trigger.png?v=2026-12-28" alt="One automation: an approval that waits for a person with what pi suggests, 18 pull requests merged in 30 days with what each cost and a bar for each week, the pool it draws its models from as it is set and as it draws now with what each model merged, and its week with its limits">
</picture>

**Your phone:** every page fits, for answering a question from wherever you are. The console listens only on its own machine
unless you set it up otherwise, so reaching it from a phone takes a private tunnel
([from another machine](docs/console.md#from-another-machine)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-overview-phone-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-overview-phone.png?v=2026-12-28" alt="The home page on a phone, one column, with what needs you at the top and the goals under it" width="320">
</picture>

## Bring your own pi setup

Already use pi? Your models, skills, persona and extensions come along, so jobs work the way your own sessions do. Run this in the
folder you installed into, whenever your setup changes:

```bash
./node_modules/.bin/pi-dispatch import-pi --with-packages
# then, in that folder's .env, point at the copy it made:
PI_GLOBAL_PI_DIR=/absolute/path/to/my-dispatch/pi-global
./node_modules/.bin/pi-dispatch doctor     # checks that the copy holds no credential
```

| What comes along | What never does |
|---|---|
| Your custom models, as definitions only | `auth.json`, and any key written into a file (the import refuses it) |
| Your skills and persona | Your sessions, themes and settings |
| Your extensions, each listed by name as it copies them | The `/dispatch` extension itself, and any extension you have turned off in pi |
| The packages you installed with `pi install`, pinned at the version you have | Anything a project asks to install: only you choose what gets installed |
| Your MCP servers, with credentials as references only | Secrets of any kind: the copy is read by jobs, so it holds none |

**Read the list it prints.** An extension is code, and it runs in every job, beside work that may come from a stranger's issue text. Skip
extensions with `--no-extensions`. To keep all your packages, or one package or extension, out of one trigger's jobs, use the switches on that trigger's page
(`"packages": false` and `"excludeExtensions"` in the triggers file).

Your projects still win. A job layers your setup under the project's own `.pi/` folder, so a project's skill replaces yours of the same
name, and a small safety floor sits under both, which neither can remove. To add a language or a system tool rather than a pi setting, build
your own [job image](docs/job-image.md). The details are in [`docs/global-pi-overlay.md`](docs/global-pi-overlay.md), and each run says what it
really got ([What a job gets](#what-a-job-gets)).

## What a job gets

A job starts with four things: your setup on the machine it runs on, what the repository holds, what its trigger says, and
the box it runs in. Each changes on its own: one machine misses an update, or someone removes a skill from the repository. So
two jobs of one trigger can start differently.

**A job that starts keeps a list of what it had:** the version of pi, the model, its extra instructions, its skills, its extensions, the outside systems
(MCP servers) it connected to, and its tools. The run's page shows that list and says plainly when something is missing, so you
can check a job you did not watch before you accept its work.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-run-loaded-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-run-loaded.png?v=2026-12-28" alt="What it loaded, on the page of a finished run that had no flow: it says so at the top, with buttons to where it is fixed, then pi, the model, extensions, skills, outside systems and tools, one line each" width="480">
</picture>

**A clean finish can still be missing something:** a job that finishes without its instructions reads **Completed, without
its flow**, and one with an extension that failed to load reads **Completed, with a failed extension**. The Runs list says the
same, so it does not read as fine. A project's page says when its runs differ from machine to machine.

**What the list holds:** the names of what you set up, the tools those brought, and how many of everything else. It keeps no text from an issue, which a
stranger may have written, and a repository's own skills and extensions are only counted: to see them, open the repository. A run that
ended before it could report, or one from an older release, says its list was not recorded ([what the card can say, and what to do](docs/console.md#what-a-run-loaded)).

**You can change what a trigger's jobs get from its page.** The further out of the loop you go, the more this matters, because it is how you
decide what a job may use without watching it. Its **What its jobs get** card has a line for each thing: the model and the most
one job may spend (its job cap), the flow, your packages, the outside systems, the tools. Each machine gets a label saying whether its jobs would
start with the same things as on your other machines, and one that has not told the console what it has is marked unknown, so silence never passes for a
match. Under each line is what a recent run really had, so a setting and what it did sit together. Nothing is saved while you click: your changes collect
at the foot of the card, and you can discard them.

**You can turn off one thing and keep the rest.** On a trigger's page you can turn off one of your packages or extensions for that trigger's jobs alone, and those
jobs no longer load it. You can also turn off a tool one of them adds: the tool is gone, and the rest of that extension still runs. A tool has a switch while the newest run that says what it
loaded lists it, or while your triggers file names it.

This limits what a job starts with, not what its agent can do next. An agent that can run commands, write files or edit files can bring back what you turned off. If code must not run
in a trigger's jobs, also turn off the tools that do those things: `bash` and `powershell` run commands, `write` writes files and `edit` edits them
([what this does not stop](docs/exclude-tools.md#what-exclusion-does-not-stop)).

Every running machine must run a release that can read these settings. The [upgrade notes](docs/upgrading.md#what-a-fleet-needs-before-a-trigger-leaves-something-out)
say which release, and what to do until then.

**You see it in words first, and press once more.** **Preview the change** says in at most four lines when the change counts, whether it gives
jobs more than they had, and how to undo it. **Every detail** opens the rest: each change in a sentence, which jobs already in line would be
refused, and what would stop these jobs on the machine the console runs on. **Change** saves it, the console records who did, and **Undo** puts it
back, or says what to edit by hand where it cannot.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-trigger-change-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-trigger-change.png?v=2026-12-28" alt="The preview of that change: when it counts, that a machine with its own copy needs it too, that its jobs may do more than now, that Undo puts the old values back, one Change button, and Every detail for the rest">
</picture>

**Some changes that would only fail later are refused before they cost you anything.** A job cap can only lower the limit you set for all jobs. If a trigger's model is too
expensive for even one request under its cap, the page refuses the change and names the amount a short task needs, rather than letting a job start and fail.
If the page is out of date, it asks you to reload rather than write over someone else's change.

**Some of this only a person sets.** The commands pi-dispatch gives an AI cannot set a trigger's job cap, its subscription allowance, the list of models its jobs may use, its fallback models, random model pools,
its outside systems, which tools its jobs lose (pi's own or those your extensions add), whether they load your packages, or which of your packages and extensions
they leave out. A command that tries is refused, and you are never asked to confirm it. You set those on the page,
or your technical person sets them in the triggers file ([what the card can say, and what it refuses](docs/console.md#what-a-triggers-jobs-get)).
Those commands can still move a trigger's flow, provider and model, and only after you confirm.

## Words used here

| Word | What it means |
|---|---|
| **Agent** | A program that uses an AI model to read code, change it and run it |
| **Swarm** | Many agents working at the same time, each on its own job |
| **Token** | A password-like key: one signs you in to the console, and another lets a job reach your code |
| **`.env`** | A small settings file in the folder you installed into |
| **Dark engineering** | Software work that runs with nobody watching it, the way a dark factory runs with the lights off |
| **pi** | The open source coding agent that does the work here. pi-dispatch runs it, and adds no agent of its own |
| **Job**, or **run** | One piece of work, from start to finish |
| **Trigger** | A rule for what starts a job: a schedule, a label, a comment |
| **Triggers file** | `triggers.json`, the file on a machine that holds your triggers. The console edits it for you |
| **Flow** | A short text file in your project with the standing instructions for a kind of job |
| **Skill** | A short text file that teaches the agent one kind of task. A job's flow is one of them |
| **Extension** | An add-on for pi, which can give the agent new tools |
| **Overlay** | The console's word for your setup on one machine, which jobs there start with |
| **Host** | The console's word for a machine that runs jobs |
| **MCP server** | An outside system a job can connect to |
| **Package** | An add-on you installed with `pi install`, which can bring extensions, skills and tools |
| **Tool** | One thing the agent can do, such as read a file |
| **Container** | The sealed box a job runs in, thrown away afterwards |
| **Forge** | The place your code lives: GitHub, GitLab, Forgejo or Azure DevOps |
| **Repository** | A project's code and its history, on a forge or in a folder (a "git repository") |
| **Base commit** | The version of a repository a job started from |
| **Staged** | Set up on a machine, ready for its jobs to load |
| **Job cap** | The most one job may spend, in dollars. A trigger can only lower the limit you set for all jobs |
| **Fallback model** | The model a job tries on its next attempt when the one before it is rate limited or out of quota |
| **Doctor** | pi-dispatch's own check of a machine's setup, which also says what that machine's jobs can load |
| **Pull request** | A proposed change to a repository, for a person to review |
| **Merge** | Accepting a pull request into the project. pi-dispatch never does this |
| **Issue**, **label** | A note about work to do on a forge, and a tag you can put on it |
| **Worker** | The part of pi-dispatch that takes jobs from the queue and runs them |
| **Terminal** | The window where a developer types commands |
| **Provider key** | The password-like key your AI provider gives you, which pays for what the agent uses |
| **Console** | The web page shown here |
| **Panel** | The same information inside pi, as `/dispatch` |

## For engineers

Everything above in the terms you would run it by. pi has no job queue, no concurrency control, no spend limit and, by its
own README, no permission system. pi-dispatch adds exactly that layer and nothing else. It is not another agent to
compare with the one you use: it is the queue, the budget and the box around the pi you already run, steered by the
`.pi/` setup your repo already has.

> **Naming heads up.** The published packages are scoped: `@edgehero/pi-dispatch` (the `pi-dispatch` command). The bare npm
> name `pi-dispatch` belongs to an unrelated package (see [License](#license)), so outside a checkout always use the scoped
> name.

## Where it can run

pi-dispatch is a long running worker that starts containers, so it runs on a machine where it can do both: Node 22.19 or
newer beside a container runtime, on the same host.

| Where | Works? |
|---|---|
| A Linux server or VM you control (a VPS, a cloud VM, a home server) | **Yes.** The main target. Run the worker as a service ([Run as a service](#run-as-a-service)). |
| Your own Mac or Windows machine with Docker Desktop | **Yes**, while you are logged in, because Docker Desktop is. |
| Several machines sharing one queue | **Yes** ([`docs/multi-host.md`](docs/multi-host.md)). |
| Serverless and app platforms (Vercel functions, Netlify, Cloudflare Workers, a PaaS without a container runtime) | **No.** There is no container runtime to start jobs in, and nowhere for a worker that never stops. |
| Hosted sandbox services as the place jobs run (Vercel Sandbox, E2B, Modal, Daytona and similar) | **Not yet.** A new venue needs an adapter, and [`docs/backends.md`](docs/backends.md) is the contract it would implement. |
| A Docker or Podman daemon on another machine (`DOCKER_HOST=ssh://...`) | **No.** Job files are mounted from the worker's own disk, which that machine does not have, and it would receive every job's provider key and forge token. |

Only the receiver needs to be reachable from the internet, and only for webhooks. Behind a firewall, use the receiver's
`poll` mode instead, which needs no public URL ([`docs/polling.md`](docs/polling.md)).

- **`local`**, the default: the Docker daemon, or rootful Podman through its Docker API. Easiest to set up, and the only
  choice on macOS and Windows. The worker needs the daemon's socket, and that access is equivalent to root on the host.
- **`podman`**: rootless Podman as the worker's own account, on Linux. No daemon runs as root, each job runs as the
  worker's own uid, and Valkey, the egress proxy and the worker run as systemd user units. Pick it for a shared or security
  sensitive server ([`docs/podman.md`](docs/podman.md)).
- **`openshell`**: one NVIDIA OpenShell sandbox per job on a gateway on this host, in copy mode, so nothing of the job is
  mounted into the sandbox. The gateway's policy is the egress control, so no egress proxy starts. A provider made for each job
  holds its secrets, one per endpoint, so the agent sees placeholders rather than the values, with no secrets manager
  needed. `openshell-bind` runs the same policy with the job's folders bind mounted. `pi-dispatch doctor --openshell` checks the gateway first, and both
  [`up`](docs/backends.md#the-openshell-venue) and `service install` set it up. Pinned to OpenShell 0.1.4, since its
  interfaces are marked experimental.

Each job gets the memory and CPUs its project's row sets (4 GB and 2 CPUs by default), and starts only when its size fits
beside what already runs on that machine ([`docs/sizing.md`](docs/sizing.md)).

## Set up a host

A machine that runs jobs for good, rather than while you watch. As an ordinary account, not root, with Docker or rootless Podman and Node
22.19 or newer installed, install into a folder that stays ([step 2 of Install](#install-in-four-steps)), under `umask 022` as shown there, then:

```bash
./node_modules/.bin/pi-dispatch up --console     # lists each action and asks first: job image, Valkey, egress proxy, config, the console's service
./node_modules/.bin/pi-dispatch doctor --live    # checks the setup and reads its isolation back from real containers
./node_modules/.bin/pi-dispatch service install  # keeps the worker running, restarted at boot
sudo loginctl enable-linger "$USER"              # on Linux: user services start with no one logged in
```

**Reach the console from your own machine.** It listens on the host's loopback only. Forward a port, and make a sign in link for that port on
the host ([more](docs/console.md#from-another-machine)):

```bash
ssh -L 4790:127.0.0.1:4790 yourhost              # on your own machine; then, on the host:
./node_modules/.bin/pi-dispatch-console link --name operator --port 4790
```

**Connect a forge.** `pi-dispatch setup github --webhook-url '<receiver URL>'` creates a GitHub App in one browser click, or `--no-webhook`
if the host has no public address, and `pi-dispatch service install --receiver` keeps the receiver running. GitLab, Forgejo and Azure DevOps
have a [setup page each](#other-forges).

**Before it runs unattended:**

- Set a spend limit at your provider, and caps here ([costs](docs/costs.md)).
- Protect the default branch of every repository it may touch: the worker refuses a GitHub repository without it.
- On a shared server, prefer `PI_BACKENDS=podman`: access to the Docker socket is equivalent to root ([Podman](docs/podman.md)).
- List the hosts jobs may reach, since everything else is denied ([egress](docs/egress.md)).
- Use the GitHub App rather than the default `gh` source, which forwards your whole login ([GitHub](docs/github.md)).
- Take the [backup](docs/backup.md) seriously, and read [`SECURITY.md`](SECURITY.md).

**Add a second machine.** Point it at the same Valkey and give every worker a name with `PI_WORKER_NAME`. Each host keeps its own logs, jobs and
sandbox folders ([several machines](docs/multi-host.md)). Run one worker per container daemon.

**Keep it working.** `pi-dispatch service restart --drain` restarts after this host's running jobs finish, and `/settings/updates` in the console shows
what is newer ([service](docs/service.md)).

## Providers and models

**pi-dispatch itself needs no AI key.** The queue, the caps, the containers, the console and the panel run no model. The key
is for pi, inside each job. pi-dispatch works with most providers pi supports. Pick the default in `.env`:

```bash
PI_PROVIDER=anthropic
# an exact model version keeps cost predictable
PI_MODEL=claude-sonnet-5-5
ANTHROPIC_API_KEY=...
```

Override them for one job with `--provider` and `--model`. The worker asks pi which variable your provider reads, and
`doctor` checks that it is set. If you are logged into pi with an API key, leave it blank: the worker reads it from
`~/.pi/agent/auth.json`. Providers without a single key variable (an AWS profile for Bedrock, for example) are refused before anything is
spent. A trigger's `run.models`, or `PI_ALLOWED_MODELS`, names the models a job may call, and the job is stopped before it calls another.

### Subscriptions

A subscription you already pay for works through an explicit connection in `PI_AUTH_CONNECTIONS_FILE`, one per provider:

- **OpenAI** through Sign in with ChatGPT (`openai-chatgpt`), on the direct Responses route.
- **Claude** through a community bridge you select and stage: `pi-anthropic-oauth@0.3.6` or `@gotgenes/pi-anthropic-auth@3.4.3`, each pinned and
  checked against its published source. These are community extensions with tested compatibility, not vendor endorsed. Anthropic's
  [terms](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) separate native applications from third party
  integrations, so read them first. Whether they permit your deployment is not something this project can tell you.
- **Google AI Ultra** through pi's own plan sign in (`google-ai-ultra`), on the plan's Gemini models. The connection names its Google
  client and accepts Google's Unpaid Services terms, under which Google may log and review prompts and responses, and someone signs in again
  every week. **Settings > Connections** shows which client you chose, the terms and when to sign in again. Its jobs need a job
  image that declares `googleAiUltraAuth`. pi prices the plan at $0, so a trigger's
  `run.maxSubscriptionUsd` and a resident's day hold count each plan call at the Gemini API list price of the same model.

```bash
pi-dispatch auth login chatgpt-main    # on the owning host: the browser sign in, and the worker keeps the renewal
pi-dispatch auth status
pi-dispatch auth usage chatgpt-main
```

The owning host keeps the refresh credentials, and a job gets only a short lived access credential. A binding owns its provider: when it is
disconnected or exhausted it never silently spends an API key, picks another account or changes the billing route. A known exhausted window holds
jobs until its reset, and the Models page shows each window. Subscription jobs need a finite `models` list and do not run on OpenShell
([`docs/subscription-auth.md`](docs/subscription-auth.md)).

### Roles and fallback models

A **role** is a name a trigger selects (`planner`, `editor`), which you map to a model per project in `triggers.json`, so moving a project to another
model is one reviewed edit ([`docs/model-roles.md`](docs/model-roles.md)). A **shared pool** is a mix of models under a name:
each run draws one of them by weight, and one edit reaches every trigger that names it ([`docs/model-pools.md`](docs/model-pools.md)).

```json
{ "run": { "kind": "github", "flow": "fix", "provider": "anthropic", "model": "claude-sonnet-5-5",
           "models": ["anthropic/claude-sonnet-5-5", "openai/gpt-4o"],
           "fallbackModels": ["openai/gpt-4o"] } }
```

On a trigger's page in the console, a person can change its `model`, `models` and `fallbackModels` with one preview and one Confirm. No `dispatch_*` tool
can set the list or the fallbacks ([what a trigger's jobs get](docs/console.md#what-a-triggers-jobs-get)).

**Fallbacks** are tried in order on the job's next attempt when a provider is rate limited, out of quota or overloaded. Each is chosen at pickup,
before a credential is minted, a repository cloned or budget reserved, and must pass the same checks as the primary: on `run.models`, in the pinned
catalog with a cost bound and a credential, allowed by egress, with endpoint room. A failed model cools down for a while. An attempt may call only
its selected model, so a flow that means to use several keeps its own setup ([`docs/model-failover.md`](docs/model-failover.md)).

**Proposals and canaries.** Doctor suggests a change, `pi-dispatch canary` replays up to three retained jobs on the candidate in disposable workspaces
under one cap, and the Models page shows the comparison. A person adopts it, and no model can ([`docs/model-proposals.md`](docs/model-proposals.md),
[`docs/canary.md`](docs/canary.md)).

## Triggers

**A trigger is what starts a job.** All standing triggers live in one `triggers.json`, which the worker, the receiver and the
poller read live, and which the console and the panel can edit, or you by hand. Each entry is an `{ on, run }` pair: **`on` says what fires it**, and
**`run` says what it runs**.

```jsonc
{ "triggers": [
  { "on": { "type": "cron", "id": "nightly", "pattern": "0 3 * * *" },
    "run": { "kind": "local", "folder": "/srv/site", "flow": "tidy", "task": "run the nightly tidy" } },
  { "on": { "type": "label", "any": ["pi:frontend"] },              "run": { "kind": "github", "flow": "frontend-fix" } },
  { "on": { "type": "comment", "phrase": "@pi" },                   "run": { "kind": "github", "flow": "fix" } },
  { "on": { "type": "pull_request", "action": ["labeled"], "any": ["pi:review"] }, "run": { "kind": "github", "flow": "review" } },
  { "on": { "type": "label", "any": ["pi:fix"] },                   "run": { "kind": "gitlab", "flow": "fix" } }
] }
```

| `on.type` | Fires when | The agent's task |
|---|---|---|
| `cron` | your schedule | `run.task` from the file |
| `label` | a label is added to an issue (or an Azure work item) | the issue title and body |
| `comment` | a comment contains your phrase, such as `@pi` | the comment plus the issue |
| `pull_request` | a PR or MR event, a submitted GitHub review, or a close | the PR title and body |
| `issue` | an issue closes | the issue title and body |

`run` names a `flow` or a registered pi `command`. **Who may fire a trigger follows your forge's permission checks**, with an
optional reviewed grant for local review listeners below. [`SECURITY.md`](SECURITY.md) states each forge's rule. Each optional `run` field, in a line:

- `steer`: a running job takes messages ([steering](docs/steering.md)).
- `resume`, `awaitInput`: follow up jobs continue the session, and the agent can ask and wait ([sessions](docs/sessions.md)).
- `recover`: a lost run continues from its last checkpoint ([durable runs](docs/durable-runs.md)).
- `progress`, `statusComment`: the agent names its phase, and one comment on the issue keeps the numbers ([triggers](docs/triggers.md#optional-run-fields)).
- `image`: this trigger's own job image ([job image](docs/job-image.md)).
- `secrets`, `secretsProfile`, `secretBundle`: vault references, and a project's one shared environment ([secrets](docs/secrets.md#recipe-d-one-environment-for-a-whole-project)).
- `mcp`, `forge`: MCP servers for its jobs ([MCP](docs/mcp.md)).
- `packages`: opts out of the staged pi packages ([workflows](docs/workflows.md)).
- `excludeTools`: removes named tools of pi's own or an MCP server's ([excluded tools](docs/exclude-tools.md)).
- `excludeExtensions`: leaves named staged packages and overlay extensions out of its jobs ([leaving one out](docs/exclude-tools.md#leaving-an-extension-out-runexcludeextensions)).
- `excludeExtensionTools`: removes named tools an extension adds. If no staged package or overlay extension brought a name, the job can stop before its agent starts ([an extension's tools](docs/exclude-tools.md#an-extensions-tools-runexcludeextensiontools)).
- `provider`, `model`: the model its jobs run on ([choosing the model](docs/triggers.md#choosing-the-model-and-the-turn-limit)).
- `modelSelection`: choose one model at random from a reviewed list, keeping its choice through retries ([random model pools](docs/triggers.md#choosing-randomly-from-a-reviewed-pool)).
- `models`, `fallbackModels`, `maxCostUsd`: the models a job may call, the ones to try when one is rate limited, and its own dollar cap ([limiting models](docs/triggers.md#limiting-which-models-a-job-may-call), [fallback models](docs/model-failover.md), [a dollar cap](docs/triggers.md#a-dollar-cap-per-job)).
- `maxSubscriptionUsd`: how much its subscription calls may use, counted at list price, since those calls leave the dollar cap ([a subscription allowance](docs/triggers.md#a-subscription-allowance-per-job)).
- `replicas`: races independent sandboxes on one event ([replicas](docs/replicas.md)).
- `waitFor`: holds a job, unstarted and unbilled, until a time or your own check ([waiting](docs/wait-for.md)).
- `locks`: the jobs of every trigger that names the same lock run one at a time, on any host ([named locks](docs/locks.md)).
- `instructions`, `skillsDir`, `github`, `portfolio`: the rest are in [`docs/triggers.md`](docs/triggers.md#optional-run-fields).

On a trigger's page in the console, a person changes `flow`, `provider`, `model`, `maxCostUsd`, `maxSubscriptionUsd`, `models`, `fallbackModels`, `modelSelection`, `mcp`, `packages`, `excludeTools`, `excludeExtensions` and
`excludeExtensionTools` with one preview and one Confirm ([what a trigger's jobs get](docs/console.md#what-a-triggers-jobs-get)). The page writes this host's file,
so on a fleet where each host keeps its own, a host keeps what it has until its copy changes. A few others have the page's Edit form. The rest change in the file, and editing the file works as it always has.

`excludeExtensions` keeps an extension's code from loading in a job, though its files stay readable. `excludeExtensionTools` removes only the tool, so the rest of that extension still runs. Neither stops what an
agent that can run commands, write files or edit files can reach ([what exclusion does not stop](docs/exclude-tools.md#what-exclusion-does-not-stop)). A file that uses either needs
`"version": 2`, so every worker, receiver and console must run a release that can read both. A release that cannot ignores them and runs the job with what the file turned off. The [upgrade notes](docs/upgrading.md#what-a-fleet-needs-before-a-trigger-leaves-something-out) say which release, and what to do until then. While a running
worker cannot read them, the page refuses the change and names it.

A whole project can get one environment from your secrets manager, granted once and read fresh at each job start. Quiet
hours pause a repo or folder by weekday and timezone ([`docs/pause-windows.md`](docs/pause-windows.md)). The
portfolio manager example plans a budget split for the week and reports what it asked for
([`docs/portfolio-manager.md`](docs/portfolio-manager.md)).

### Start a local command from a forge event

A forge event can start a registered pi extension command in a local folder, inside the same job container as a scheduled
command. For example, run your installed `sweep` command when a GitHub review is submitted:

```json
{
  "version": 5,
  "triggers": [{
    "on": { "type": "pull_request", "forge": "github", "id": "pr-sweep",
      "action": ["review_submitted"], "debounceSeconds": 10, "reviewAuthors": ["review-app[bot]"] },
    "run": { "kind": "local", "worker": "runner-a", "folder": "/srv/automation", "command": "sweep" }
  }]
}
```

Set `PI_WORKER_NAME=runner-a` on the owning worker. Matching events coalesce for ten quiet seconds, capped at five minutes;
events during a run leave at most one pending follow up. Jobs using the same actual folder run one at a time. Give a paired
cron rule the same `run.worker` and `run.folder`.

The command receives no event text or actor identity, including in `/job/event.json`; it reads the current state it needs itself.
The optional `reviewAuthors` list admits those exact GitHub logins, including Apps, alongside the usual collaborator check.
The service's own identity stays refused. This grants permission to start the command; [merge permission remains a separate
option for forge flows](docs/triggers.md#allowing-a-job-to-land-its-change).
Upgrade the worker, receiver and console before using this version 5 rule. See the [full setup and matching rules](docs/triggers.md#a-forge-event-running-a-local-command).

## Flows: the custom prompt a trigger runs

A **flow** is a pi skill, a Markdown instruction file, committed to the target repo at `.pi/skills/<flow>/SKILL.md`. That file
is the prompt. A trigger only names the flow, so each repo can define the same flow name its own way.

```markdown
<!-- .pi/skills/tidy/SKILL.md -->
---
name: tidy
description: Format, fix lint, and tighten types across the repo.
ai-trigger: allow        # opt-in for AI-INITIATED runs only (the dispatch_run tool, job chaining). Default deny.
---

Run the formatter and linter and fix what they report; tighten obvious type holes.
Keep the diff minimal and open a PR titled "tidy: <what changed>". Do not change behavior.
```

The flow holds the standing instructions. The **task** is the one off request: your `--task`, a trigger's `task`, or the issue
or comment text. Flows are read from the **default branch**, so a flow must be merged before a trigger can use it. That merge
is the repo's consent. `ai-trigger` only decides which flows a model may start. It does not decide who may fire a job: a cron
or forge trigger in your reviewed `triggers.json` runs its flow either way
([flows in detail](docs/triggers.md#flows-in-detail), [multi stage workflows](docs/workflows.md)).

## What runs, and what protects you

```mermaid
flowchart LR
  CLI["pi-dispatch run"] -->|enqueue| Q
  CRON["a schedule"] -->|enqueue| Q
  FORGE["GitHub, GitLab, Forgejo, Azure"] --> R["receiver: webhook or poll"] -->|enqueue| Q
  Q[("Valkey + BullMQ<br/>the queue")] --> B{"under every cap,<br/>the project's share<br/>and the turn budget?"}
  B -->|no| STOP["refused before any spend"]
  B -->|yes| C["one container, removed after the job<br/>all capabilities dropped, non-root, no-new-privileges<br/>/job read-only"]
  C --> PI["pi + git + gh + Playwright<br/>guardrails + your .pi/"]
  PI --> OUT[("your folder, or a pull request")]
  PI -->|"checkpoints, when recover is on"| DISK[("disk, up to 7 days")]
  PI -->|"progress and live transcript"| Q
  Q --> CON["console and /dispatch panel<br/>watch, steer, answer, approve"]
  CON -->|"a person's message"| PI
```

Every trigger takes this path: spend is checked before the container starts, and nothing is dropped. Read
[`SECURITY.md`](SECURITY.md) before you rely on it.

- **Network egress is denied by default.** Each job gets its own network behind an allowlist proxy, and a job the policy cannot
  serve is refused before it spends. The allowed hosts are yours to list ([`docs/egress.md`](docs/egress.md)).
- **Token and cost records cover the whole job**, including subagent sessions and `pi` child processes, and the per job token
  budget is enforced against that same total ([`docs/costs.md`](docs/costs.md#pi-child-processes)).
- **The container runtime is a named backend** that declares what it guarantees. `pi-dispatch doctor` prints the declaration, and
  `pi-dispatch doctor --live` reads eight of those properties back from real containers ([`docs/backends.md`](docs/backends.md)).
- **Credentials.** On Docker and Podman the forge token goes in as an environment value, and so does the provider key where no
  [model relay](docs/model-relay.md) holds it back, and **the agent can read both**. The
  guardrails tell it never to print or send them, but that is prompt text, not enforcement. Bound the key with a **spend limit at
  your provider**. On GitHub the token is one hour for one repo with the App, or **your whole login, full scope and never
  expiring**, with the default `gh` source. Anything in `PI_FORWARD_ENV` has the same exposure. The limit is on the damage, not
  on the leak. None of these have to sit in a file ([`docs/secrets.md`](docs/secrets.md)).

## Costs, projects and capacity

**Costs.** A turn limit per job, job and token caps for the whole deployment, dollar caps per day, week and month, and a dollar
cap per job. Caps can apply per repo, folder, model or project. Every job writes a durable record of ids and the names you configured,
never issue or comment text, with a usage ledger per model that Spend prices ([`docs/costs.md`](docs/costs.md),
[`docs/insights.md`](docs/insights.md)). What the job loaded is on that record: the names and versions of what you staged and configured,
the tools those brought, and counts for what the repo holds. A repo's own extension runs in the process that reports this, so the
worker checks each name against what it knows and holds a tool's name to one narrow shape
([what a run loaded](docs/console.md#what-a-run-loaded)). A zero rate run with no declared plan reads `$0 (unrated)`, never "free".

**Projects and split.** Group repos and folders into projects and cap each as one. Set a dollar total with a floor per project, and a
flow can move money between projects inside it, never above the total or below a floor. Every move is logged and can be reverted
([`docs/projects.md`](docs/projects.md), [`docs/allocation.md`](docs/allocation.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-budget-split-dark.png?v=2026-12-25">
  <img src="docs/images/console/console-budget-split.png?v=2026-12-25" alt="The Budget split page: the weekly total, and for each project its floor, weight, share and spend, what it merged in 30 days, what one merged change cost, and what is on its roadmap">
</picture>

**Capacity.** Each machine keeps its own memory and CPU budget, and room is kept for a waiting big job so small ones cannot starve it.
The console, `pi-dispatch capacity` and `doctor` report how busy each host was. They count jobs only: a machine busy with other work
reads as idle ([`docs/sizing.md`](docs/sizing.md), [`docs/insights.md`](docs/insights.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-capacity-dark.png?v=2026-12-25">
  <img src="docs/images/console/console-capacity.png?v=2026-12-25" alt="The Capacity page: how busy the machines are, the most jobs at once against the slots, the wait for a slot, and a chart of each machine's day">
</picture>

**Map.** Which rule starts which skill, what chained to what, and what each paid in 30 days ([`docs/graph.md`](docs/graph.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-flows-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-flows.png?v=2026-12-28" alt="The map: a line for each rule from what starts it to its skill and what that chains to, with its runs and what they paid in 30 days, grouped by forge and folder">
</picture>

The console also has [Models](docs/console.md#the-screens), [Watch](docs/watch.md), an [audit log](docs/console.md#the-audit-log)
of every write, and Settings. Each write shows a short preview first, and its button says what it does and the most it may cost.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-steer-confirm-dark.png?v=2026-12-29">
  <img src="docs/images/console/console-steer-confirm.png?v=2026-12-29" alt="The preview of a message to a run: pi reads it before its next step, the run's own limit pays, Withdraw takes it back until pi has read it, and one Send button">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-watch-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-watch.png?v=2026-12-28" alt="The Watch page: what came in today, what was found, the rules, and who decides">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-audit-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-audit.png?v=2026-12-28" alt="The audit log: a sentence for each thing people and agents did, and that nothing was changed after the fact">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-config-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-config.png?v=2026-12-28" alt="Defaults for every job: what a job gets, what all jobs share, when nothing starts and who has a limit of its own">
</picture>

## Reuse your existing pi setup

[Above](#bring-your-own-pi-setup) is how. Below it, four trust levels layer, most trusted first: the image's baked safety floor, the global overlay
(mounted read only at `/opt/pi-global`) with its staged packages and a trigger's `run.skillsDir`, the repo's `.pi/`, and the task text, which is never
instructions ([`docs/global-pi-overlay.md`](docs/global-pi-overlay.md)).

- **Nothing installs at job time.** Every job runs with `PI_OFFLINE=1`, so pi's resolver cannot shell out to npm. A package is staged on the host, at an
  exact version, always with `--ignore-scripts` ([`docs/workflows.md`](docs/workflows.md)).
- **A repo's own `.pi/extensions` do run**, because the checkout is the default branch and merging is the gate. Nothing installs packages because a repo asks. On a run's
  record they are counts, and a failed one's button opens the commit that ran ([what a run loaded](docs/console.md#what-a-run-loaded)).
- **MCP servers are yours, not the repo's.** A repo's `.pi/mcp.json` is never read for a job, and a trigger names the servers its jobs connect:
  in the file, or by a person on its page in the console, never by a `dispatch_*` tool ([`docs/mcp.md`](docs/mcp.md)).
- **Sessions save the full transcript to disk**, which is a real disclosure: read [`docs/sessions.md`](docs/sessions.md) before you turn them on.

## Run as a service

```bash
pi-dispatch service render    # show the unit it would install, with the real paths
pi-dispatch service install   # LaunchAgent (macOS), systemctl --user (Linux), nssm (Windows, a machine service)
pi-dispatch service status    # which unit exists, where, and whether it runs
pi-dispatch service restart --drain   # pause this host's queues, wait for their running jobs, restart, resume
```

`install` renders the [`deploy/`](deploy/) templates without sudo (`--system` on Linux prints the sudo commands instead, for a manual
`sudo cp`). `--receiver` and `--console` install those units instead, and `--env-setup <path>` wraps the worker in your secrets
manager's setup script. Run one worker per container daemon. The details, and the limits on macOS and Windows, are in
[`docs/service.md`](docs/service.md).

### Control the worker

From any terminal: `pi-dispatch pause` stops taking new jobs and survives restarts, `resume` takes them again, `status` prints counts,
`cancel <jobId>` stops one job in any state, `run --trigger <id>` runs one cron trigger now, and `capacity` says how busy each host was.
These read only what they need, so a broken forge setting cannot stand between you and the stop
([`docs/service.md`](docs/service.md#control-the-worker)).

Upgrading to a new release follows one order (pause, the job image, every worker, the receivers, the console and
`/dispatch`, then resume), and [`docs/upgrading.md`](docs/upgrading.md) gives it, with what each release changed in
what it stores and how to roll back.

## The pi panel

`/dispatch` is the same information inside your own pi session, as a **pi extension**: no daemon, no network port. Install it with
`pi install npm:@edgehero/pi-dispatch-admin`. It writes a small pointer file, paths only and never credentials, so the panel finds
your deployment from any directory.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/dispatch-dashboard-light.svg?v=2026-11-05">
  <img src="docs/images/dispatch-dashboard.svg?v=2026-11-03" alt="The /dispatch panel: live queue state, job meters, the dollar windows, triggers, pause windows, scoped limits, and the runs list, in one framed terminal view">
</picture>

Its keys, its plain commands and the `operate-pi-dispatch` skill, which lets you ask your assistant in plain words with every change
confirmed by you in a prompt the model cannot answer, are in [`docs/panel.md`](docs/panel.md).

## GitHub automation

Label an issue, and a container works on a fresh clone, opens a PR and comments back.

- **Only a collaborator's label, `@pi` comment or formal review starts a job.** A PR from a stranger's fork never starts a job on its
  own. A review is gated on the **reviewer**, so a collaborator reviewing that fork PR does start one.
- **The token can merge.** GitHub puts push and merge behind the same permission, so under every auth source the job's token could
  merge. The harness never calls merge, and a job may do so only with explicit trigger permission. **Branch protection on your default branch is the real control**. The worker refuses a repo
  without it, before any spend.
- **Which token a job holds depends on the auth source.** The GitHub App mints one per job, for one repo, valid for an hour. The default
  `gh` source forwards **your own login, full scope and never expiring**, and `pi-dispatch doctor` warns about that.
- **The checkout is always the base repo at its default branch**, never a PR branch. A commit that lands on your default branch can run
  code in a job. Issue and comment text never can; it stays data.

`pi-dispatch setup github` creates a GitHub App in one browser click, shows every `.env` line before you agree, and never prints a secret.
Run the part that takes in forge events as a webhook receiver on the host or in a container, or in `poll` mode with no public URL
([`docs/github.md`](docs/github.md), [`docs/polling.md`](docs/polling.md)).

## Other forges

| Forge | Webhook | Who may fire a job | Doc |
|---|---|---|---|
| GitLab, 17.4 or newer, self hosted through `GITLAB_URL` | `/gitlab` | Developer or higher, checked on every trigger | [`docs/gitlab.md`](docs/gitlab.md) |
| Forgejo and Gitea | `/forgejo` | Permission on that repository, read with a separate token no job sees | [`docs/forgejo.md`](docs/forgejo.md) |
| Azure DevOps | `/azure`, a Service Hook | The weakest transport of the four (no HMAC signature, no signed timestamp), so read the doc first | [`docs/azure-devops.md`](docs/azure-devops.md) |

These forges have one auth source each, a token you create, so setting theirs to `app` gets a clear refusal at boot.

## Docs

**Getting started and running it:** [console](docs/console.md), [panel](docs/panel.md), [service](docs/service.md),
[backup](docs/backup.md), [upgrading](docs/upgrading.md), [multi host](docs/multi-host.md), [polling](docs/polling.md),
[notifications](docs/notifications.md).

**Watching and steering:** [steering](docs/steering.md), [chat](docs/chat.md), [sessions](docs/sessions.md),
[durable runs](docs/durable-runs.md), [questions](docs/questions.md), [approval gates](docs/approval-gates.md), [answer rules](docs/answer-rules.md), [what a project knows](docs/knowledge.md),
[councils](docs/council.md), [Zero touch](docs/zero-touch.md), [outcomes](docs/outcomes.md), [watch](docs/watch.md), [watch decisions](docs/watch-decisions.md), [dispatchers](docs/dispatchers.md),
[reasons](docs/reasons.md), [job limits](docs/job-limits.md), [artifacts](docs/artifacts.md), [lifecycle feed](docs/lifecycle-feed.md),
[metrics file](docs/metrics.md),
[residents](docs/residents.md), [Assistant](docs/fleet-chat.md), [starters](docs/starters.md).

**Triggers and flows:** [triggers](docs/triggers.md), [workflows](docs/workflows.md), [wait for](docs/wait-for.md), [named locks](docs/locks.md),
[pause windows](docs/pause-windows.md), [replicas](docs/replicas.md), [canary](docs/canary.md),
[excluded tools and extensions](docs/exclude-tools.md), [MCP](docs/mcp.md), [global pi overlay](docs/global-pi-overlay.md),
[merge grants](docs/merge-grant.md), [work items](docs/work.md), [follow-ups](docs/follow-ups.md).

**Money and machines:** [costs](docs/costs.md), [insights](docs/insights.md), [graph](docs/graph.md),
[scoped limits](docs/scoped-limits.md), [projects](docs/projects.md), [allocation](docs/allocation.md),
[portfolio manager](docs/portfolio-manager.md), [goals](docs/goals.md), [roadmaps](docs/roadmaps.md), [project views](docs/project-views.md), [progress](docs/progress.md), [sizing](docs/sizing.md).

**Models and keys:** [provider keys](docs/provider-keys.md), [model relay](docs/model-relay.md), [subscription auth](docs/subscription-auth.md),
[model roles](docs/model-roles.md), [model pools](docs/model-pools.md), [model failover](docs/model-failover.md), [model proposals](docs/model-proposals.md),
[secrets](docs/secrets.md).

**Isolation:** [backends](docs/backends.md), [agents](docs/agents.md), [Podman](docs/podman.md), [egress](docs/egress.md),
[job image](docs/job-image.md), [sandbox](docs/sandbox.md), [sandbox gateway](docs/sandbox-gateway.md).

**Forges:** [GitHub](docs/github.md), [GitLab](docs/gitlab.md), [Forgejo](docs/forgejo.md),
[Azure DevOps](docs/azure-devops.md).

## How it compares

**vs the Claude Code GitHub Action**: for GitHub only automation the
[action](https://github.com/anthropics/claude-code-action) handles label triggered issues with a tenth of the setup. pi-dispatch is for
running pi on your own hardware with a real queue, a container boundary, and flows against **local folders** as well as repos.

**vs hosted routines and `/loop`**: for "run a prompt on a schedule" they are simpler, with nothing to host. pi-dispatch's cron trigger is
for recurring work that needs a project's exact toolchain, or the built in Playwright and Chromium that let a flow build a frontend and
check how it renders.

## Status

Everything on this page is built and running, on all four forges and on Docker and Podman.

The design lives in [`specs/`](specs/), and the specs are the source of truth, not a summary of the code. Start with
[`specs/constitution.md`](specs/constitution.md) for the rules that never bend, [`specs/design.md`](specs/design.md) for the decisions and
what was rejected, and [`specs/interfaces.md`](specs/interfaces.md) for the file and container contracts. Every spec file ends with a
revision history, corrections included.

## For developers

To work on pi-dispatch itself, or to build a custom job image:

```bash
git clone https://github.com/edgehero/pi-dispatch && cd pi-dispatch
npm ci
node admin/build.mjs                                # the panel and console bundle, gitignored
valkey-server --port 6379 --save '' --daemonize yes
VALKEY_TEST_URL=redis://127.0.0.1:6379 PI_DISPATCH_REQUIRE_LOADER_TESTS=1 PI_DISPATCH_REQUIRE_WORKER_TESTS=1 \
  PI_DISPATCH_REQUIRE_RECEIVER_TESTS=1 npm test
```

Run the tests with an empty `HOME` outside the temp folder and a short `TMPDIR`: some load the real `~/.pi` setup, and unix sockets have a path limit.
They use `node:test` with hand written, injected fakes, and no network or Docker. A job image comes from `docker build -f image/Dockerfile -t pi-job:latest .`.
Jobs start with `--pull=never`, so build or pull every image first ([job image](docs/job-image.md)).

| Path | What it is |
|---|---|
| `worker/` | the queue consumer, the CLI (`pi-dispatch`), the forge hosts, doctor, the service installer |
| `receiver/` | the always on trigger edge (`pi-dispatch-receiver`): webhook routes and the poller |
| `admin/` | the `/dispatch` panel and the web console (`pi-dispatch-console`) |
| `gateway/` | the optional browser terminal for a sandbox |
| `image/` | the job image, and the runner inside it |
| `deploy/` | service units, wrappers and the compose file |
| `specs/` | constitution, requirements, design and interfaces: the source of truth |
| `docs/` | the operator's reference, one file per feature or forge |
| `design/` | the console's design system: `system/` the cards and tokens, `tools/` the generators that build them |
| `launch/` | the recipes that render every image here |

**What a change needs.** The specs change in the same pull request as the code, with a revision row. A pull request that breaks a `CONST-*` entry is
asked to justify changing the rule first, not the code. pi and its packages stay on exact pins. The harness never calls a merge or approval API, and CI greps
for those calls. A reviewed trigger can explicitly permit its job's agent to land its own change through the forge's checks and approvals.
Sign off your commits with `git commit -s`: this project uses the [DCO](https://developercertificate.org/), not a CLA.

**The look.** A change to the console lands in `design/` first and is pasted into the console by hash. `python3 design/tools/build.py` rebuilds and checks
the cards, and `node launch/render-images.mjs --console --only <golden>` draws any state of any page, so you can look at it. [`AGENTS.md`](AGENTS.md) is the
short version of what matters here.

## License

MIT. See [LICENSE](LICENSE). Built on [pi](https://github.com/earendil-works/pi) by Mario Zechner, which does the actual hard part.

> **Not affiliated with** the unrelated npm package `pi-dispatch`, a pi extension for rotating ChatGPT Codex OAuth accounts. Same name,
> different thing. This project publishes scoped packages only:
> [`@edgehero/pi-dispatch`](https://www.npmjs.com/package/@edgehero/pi-dispatch) (worker and CLI),
> [`@edgehero/pi-dispatch-receiver`](https://www.npmjs.com/package/@edgehero/pi-dispatch-receiver),
> [`@edgehero/pi-dispatch-admin`](https://www.npmjs.com/package/@edgehero/pi-dispatch-admin) (the console and the panel), and the optional
> [`@edgehero/pi-dispatch-sandbox-gateway`](https://www.npmjs.com/package/@edgehero/pi-dispatch-sandbox-gateway). The bare name is theirs.
