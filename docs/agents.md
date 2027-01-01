# Agents: what runs a model inside a job

An agent is the program that works in the job's container: it reads the task, asks the model, runs tools and writes the
answer. pi-dispatch is built on [pi](https://github.com/earendil-works/pi), and pi runs every job unless you choose otherwise. **Antigravity**, Google's own agent, can run the models
of a Google AI Ultra plan ([how to start with it](#run-jobs-with-antigravity)). This page says what a job can need of its agent, so that nothing gets lost in silence.

## What each agent can do

The table is this release's own (`worker/src/agents.mjs`). Each word says who makes it true, in the words the
[venues](backends.md) use:

- **enforced**: pi-dispatch builds it around the agent, and a test proves it.
- **asserted**: the agent does it by itself, and pi-dispatch can only see that it does.
- **absent**: it can't.
- **not tried**: nobody measured it, so it counts as absent.

| It can | A job needs it for | pi | Antigravity |
|---|---|---|---|
| stop at your limit in dollars | `run.maxCostUsd`, `run.maxSubscriptionUsd`, `run.auxiliaryModels`, a dollar limit of the deployment | enforced | absent |
| count what its helpers spend | `run.maxCostUsd`, `run.maxSubscriptionUsd`, `run.auxiliaryModels`, a dollar limit of the deployment, [model roles](model-roles.md) | enforced | absent |
| keep to the models you allow | `run.models` | enforced | asserted |
| start the helpers you set up, each on its own model | [model roles](model-roles.md) | enforced | absent |
| stop at your limit of turns or tokens | `run.maxTurns`, a token limit of the deployment | enforced | asserted |
| say what it loaded | nothing: a run's page shows it | enforced | absent |
| leave out tools you forbid | `run.excludeTools`, `run.excludeExtensionTools` | enforced | asserted |
| ask you, and go on with the answer | `run.awaitInput`, `run.gates` | enforced | asserted |
| take a message while it works | `run.steer` | enforced | absent |
| go on after a crash | `run.recover` | enforced | absent |
| go on in the same talk in a later run | `run.resume`, a fork of a run | enforced | asserted |
| show live what it does | `run.progress`, `run.statusComment` | enforced | asserted |
| run on a subscription | a login that is a subscription | enforced | asserted |
| keep to the rules you set for every job | every job | enforced | asserted |
| use your skills | `run.flow`, `run.skillsDir` | asserted | asserted |
| run your pi extensions and their commands | `run.command`, `run.excludeExtensions`, `run.excludeExtensionTools`, pi packages or extensions on the machine | enforced | absent |
| use pi-dispatch's own tools | `run.progress`, `run.proposeViews`, `run.proposeNotes`, `run.awaitInput`, `run.gates`, `run.main`, a review for a merge grant | enforced | asserted |
| use the MCP servers you allow | `run.mcp` | enforced | absent |
| think as hard as you set it to | `run.thinkingLevel` | asserted | asserted |

pi leaves two of them to itself: a run says when a skill did not load and goes on, and a level its model lacks becomes the nearest one it has.

Money takes `enforced` and nothing less: a limit that only the agent keeps is one nobody here could hold it to. Everything
else takes `asserted` too.

The rest stands around the agent and is the same for each: the container, the network list, the token of one repository, the
queue, the locks, the hours and the merge rule.

pi-dispatch's own tools are ready for an agent other than pi as one MCP server inside the job: its steps, a question, a To do, an approval, a task that
follows, a verdict, notes and views. They are the tools pi has, with the same words and the same limits.

## Run jobs with Antigravity

Google gives Antigravity 5 hours and a week of its own, beside the month that apps such as pi draw from. So the same plan does more work when both are used. Nothing changes until you do these three things:

1. **Sign in for each machine that should run them.** In the console, open Settings > Connections > Subscriptions. Under Antigravity, press **Sign in** beside the machine, then **Start**. Sign in at Google in the new tab, with the account whose plan the jobs may use, and paste the code it shows. If the account has more than one plan, choose one. The first time, the machine makes an image before it asks anything, which can take some minutes.

   It is another sign-in than that of an `agy` you may have on the machine yourself, which is not touched. **Sign out**, in the same place, takes it away again. Google still lists it then: [end its access there](https://myaccount.google.com/connections) too. `pi-dispatch agent sign-in antigravity` and `pi-dispatch agent sign-out antigravity` do the same at a terminal, as the account that runs the worker.

   It is kept in `agent-auth/` beside your settings file. A job whose folder holds that place, such as your home folder, is refused from then on, and nobody is signed in while one is at work there. That holds for a job that sleeps on a question too: when it wakes up, it is refused.
2. **Choose it for the models**: Spend > Models > [What runs each model](#which-agent-runs-a-model). Or give it a [share of a pool](#a-model-with-each-of-its-agents-in-a-pool).
3. **Nothing more.** The machine tries it out before the first job, on a stand-in and at no cost, and that job waits for it. You can [do that yourself](#try-another-agent) before.

Models says of each machine whether it can run such a job, and what is missing where it can't. `pi-dispatch doctor` says it of its own machine.

**What a job gets** is what pi gets: the same task, rules, reviewed skills, tools, time limits, network list and token. **What it can't do** is in the table above. An automation that asks for one of those is refused before it starts, by name, and Models says which ones before you confirm. Most often that is a limit in dollars: a plan costs no money for each run, so take the limit off or keep that automation with pi. A limit in dollars for the whole deployment (`PI_MAX_COST_USD`) refuses every job of it.

- **pi packages and extensions on the machine** count as asking for them: every job loads them, and one may be a guard. `"packages": false` in a trigger's `run` says that its jobs with Antigravity go without. pi's own jobs still load the extensions in your overlay folder then.
- **[Follow-ups](follow-ups.md) of a change it made**: take the limit off by leaving `maxCostUsd` out. With `"maxCostUsd": "none"` a follow-up must have a limit in dollars of its own, so Antigravity is refused for it.

**It waits, and pi does not take over by itself:**

- **For a full limit of the plan**, until that limit begins again. The page says when.
- **For another job of Antigravity**, until that one ends. A machine runs one at a time, since nobody has measured two at once.
- **Until it is tried out**, a few minutes the first time.

In a pool the job takes another of its models meanwhile. What a plan was to pay for never goes to an API key by that.

**Where a limit fills up while it works**, the job ends as [`subscription-limit-after-tools`](reasons.md#subscription-limit-after-tools), as with pi: it may have pushed or commented already, and a new start would do that twice. One that did nothing yet waits and is started again, or goes on with the next model of its list that a plan pays for.

**It takes no paid credits.** pi-dispatch turns Google AI credits off in Antigravity's own settings before each start. That it then stays off them on a real account is still to be seen. So look at your balance after the first job that met a full limit: `/credits` in an `agy` of your own shows it, and Google can [turn them off for the account](https://antigravity.google/docs/plans/) too.

**What it used** stands on the run, on its task and on Spend, as a share of the plan: "at least 3% of its week". Google's number can lag a few minutes behind, and whatever else you do with the same account in that time counts too. There is no list price, so such a run is not in the sums at list price, and those say so.

**Where it runs**: on a machine that runs its jobs in Docker or Podman, in the job image of that machine. An image that an automation names itself, OpenShell and its like are refused. One worker runs on a machine: two that share a settings folder would use the one sign-in at the same time. The network list of the job gets three addresses more, for this job alone: `oauth2.googleapis.com`, `www.googleapis.com` and `daily-cloudcode-pa.googleapis.com`. The commands of that job can reach them as well, and `www.googleapis.com` serves [more than the sign-in](egress.md). What you block stays blocked, and then the job is refused before it starts ([`agent-address-blocked`](reasons.md#agent-address-blocked)). What Antigravity reports about itself (`play.googleapis.com`) is refused and costs the job nothing. Its limits are asked, and you sign in, in a container of its own. That one has nothing of a job in it and its own way to the network, not through your egress proxy. Those reports are closed there too.

**What Google may do with it**: [its terms](https://antigravity.google/terms) let Google keep what a job sends and gets back, let its people read it, and use it to make its products better. They ask you to send nothing confidential. You can turn that use off in Antigravity's settings, and Google keeps some of it for safety even then. Read them before you give it a private repository.

## Try another agent

A trial shows what another agent really does, before any job depends on it. Today that is **Antigravity**, Google's own agent, at version 1.6.7.

- **In the console**: Settings > Updates > **Try another agent**. Pick a machine and press **Try Antigravity**. Only an operator can.
- **On a machine**: `pi-dispatch agent try antigravity`.

**It costs nothing.** A stand-in answers for its model. The container has no network, no login, no token and no repository of yours. The first trial on a machine
builds an image there: your job image with Antigravity in it, fetched from Google and held to a checksum. That needs the internet once and about 1 GB of free disk while it is built, 400 MB of which stays in use. pi-dispatch never publishes
that image. After that a trial takes less than a minute.

**What you get** is a word for each line of the table, with a sentence of what was seen. It stands on Fleet beside pi, and on Updates with what has to hold before a job may run with it. A trial says
**yes, by itself** at most, since the agent was watched and not held. So a limit in dollars stays pi's.

| Seen of Antigravity 1.6.7 | |
|---|---|
| Holds by itself | a limit of turns or tokens, tools you forbid, a question and its answer, going on after a crash or in a later run, showing live what it does, running on a subscription, your rules, your skills, pi-dispatch's own tools, the thinking level |
| Does not hold | a limit in dollars, counting helpers (it gets none), model roles, a message while it works, saying what it loaded, pi extensions |
| Not tried | the MCP servers you allow |

This is how it works there, and in a job:

- **It is a user of its own, beside the job.** Your repository's scripts and commands run as the job's user, as always. Antigravity, its sign-in, its conversation and its memory belong to another one, in a folder that is closed, also for what Antigravity writes there while it works, such as a renewed sign-in. The
  system itself keeps the two apart, on Docker and on rootless Podman. No process of a job can become that user: the worker starts it from outside.
- **Nothing that a job leaves behind runs as Antigravity.** It runs hooks and servers that it finds in the folders above its own, so its folder stands where no job can write above it. Where a changed image makes that possible, it does not start.
- **It has none of its own tools for commands and files.** They would run beside its sign-in. It gets pi-dispatch's instead, which run as the job's user: read, run a command, change a file, write a file.
- **What it uses is counted**, what it reads from a cache and what it takes to shorten a long conversation too. A command can't start Antigravity and can't speak to it: it may find where it listens, and is refused there. So nothing is asked behind the count. Three gaps stay, and a run
  with one of them says **at least**: it asks its model again as soon as a tool is done, so a run that is stopped, at a limit or at a question, may have paid for up to two answers that nothing tells of; it tells nothing of a long conversation that it tried to shorten and could not; and nothing of a try
  that got no answer. One case can't be seen at all: a try that got no answer while it shortened a conversation, where the next one worked.
- **A limit stops it** within two more answers, also where its answers are empty or another message waits for it. Where it is shortening a long conversation just then, it may ask up to five times for that first.
- **With a sign-in it takes another way to its model** than with a key, and Google says there what its account may load. The trial plays that way too. Where Google leaves pi-dispatch's tools out, a run that tries one of them ends as not done, whatever
  Antigravity says. A job in which it never spoke to those tools ends as [`agent-tools-lost`](reasons.md#agent-tools-lost) or [`agent-did-nothing`](reasons.md#agent-did-nothing).

An agent is tried for one version. When a release of pi-dispatch names a newer one, the page says that this one was not tried yet.

If a trial can't start:

| It says | Do this |
|---|---|
| The job image is not on this machine yet | `pi-dispatch up`, or **Pull the job image** on the machine's page |
| The job image is from before pi-dispatch could try an agent | Take the image of this release. An image of your own: build it again on this release's |
| The image for the trial could not be built | See what it said on the machine itself. It needs `storage.googleapis.com` and room on the disk |
| This machine runs its jobs without Docker or Podman | Try it on a machine that has one |
| Docker or Podman did not answer on this machine | Start it, then try again |
| The trial took too long, or did not finish | Try again when the machine is less busy |
| The agent could not be started as a user of its own | Try again. With an image of your own: `/opt/pi-dispatch`, what is in it and `/opt` have to stay root's, with no right to write for others |

The console says the same when you press the button again: how the last trial there ended, and why.

## How full Antigravity is

Once you signed in for a machine's jobs, Subscriptions, Models and Spend show [how full the limits of that sign-in are](subscription-auth.md#antigravity-on-a-machine), beside the plans. An `agy` you use on that machine yourself has another sign-in. On one account both draw from the same limits.

## When something is missing

Before it spends anything, the worker compares what a job needs with what its agent can do. If something is missing, it
refuses the job as [`agent-guarantee-missing`](reasons.md#agent-guarantee-missing) and names it, on the item and on the run's page. No other
agent takes the job over by itself, since that one would draw from another limit.

Tools a job is only offered are no need: an agent that can't use pi-dispatch's own tools goes on without the ones that move a
roadmap's items.

## Which agent runs a model

The agent belongs to the model. You choose it once, for all models of a provider, and automations and pools go on naming models. Today only the models of
**Google AI Ultra** have a second agent, Antigravity. Google gives it 5 hours and a week of its own, beside the month that apps such as pi get.

- **In the console**: Spend > Models > **What runs each model** > **Change**, or from the last card of Change models. It is there once Antigravity was [tried](#try-another-agent) at the version this release takes. Only a person can change it.
- **In the file**: `"modelAgents": { "google-ai-ultra": "antigravity" }` beside `triggers`, with `"version": 29`. Leave the provider out for pi.

Where nobody can read whether a plan pays for the next model, you can keep the automation with pi as well.

Before you confirm, the page names each automation that needs what Antigravity can't do, and what that is, and each that would have no model left. For those you say what happens:

| You choose | Then |
|---|---|
| **They stay with pi** | Each gets `run.agent: "pi"`, and draws from pi's limit as before |
| **Leave these models out of them** | Nothing is written on them. A pool goes on with its other models, and an automation with no other model starts nothing |

A pool that gives a model to Antigravity alone (`agents`) has no part for pi, so keeping its automation with pi helps nothing. The page says so: take that split out of the pool.

**Undo** puts all of it back. Jobs at work go on as they are.

**A job starts with it only on a machine that can** ([what that takes](#run-jobs-with-antigravity)). Where a machine can't, or the job asks for what Antigravity can't do:

- a pool draws from its other models, which keep their shares between them
- an automation with [other models in order](triggers.md) goes on with the next one that a plan pays for too. An API key never takes over what began on a plan, so the page counts a model only a key pays for as none. Where it can't read which plans there are, it says that too
- an automation with no such model, or a pool with none left, is refused before anything is spent, by the reason itself: [`agent-signed-out`](reasons.md#agent-signed-out), [`agent-trial-failed`](reasons.md#agent-trial-failed), [`agent-venue-unsupported`](reasons.md#agent-venue-unsupported) or [`agent-guarantee-missing`](reasons.md#agent-guarantee-missing). pi does not take it over.

A job that waits in line follows the choice as it is when it starts. A run that began goes on with the agent it had when it is answered, approved or goes on after a crash. One of pi's whose model is Antigravity's since goes on with the next model in its list or pool that a plan pays for, and where there is none that model stays with pi. In a pool a key goes on with it where a person has to sign in to those plans again first. One of Antigravity's goes on with pi only where its automation has a model since that Antigravity can't run. One that is tried again keeps pi for the model it worked on, and for no other: a next model in its list follows the choice.
A try that never started, or left no record of its work, counts as no work. A job whose plan ran out as it began stays on a plan: with no other plan in its pool it waits or is refused, and is never moved to a key. That holds too where somebody changes who runs its model meanwhile, as long as a plan pays for any model of that pool.

`pi-dispatch triggers check` names each automation in the file that would be refused for this.

**Always pi's, whatever you choose**: an automation that runs a command, a resident, a council, a canary, a watch rule, a step of a dispatcher's workflow, a run you fork, and what pi-dispatch asks a model itself, such as a draft for a goal. They are made of pi. The helpers of a run (`auxiliaryModels`) are pi's as well: one on a Google model draws from the month Google gives apps such as pi.

## Which agent worked on a task

A run that another agent than pi worked on, or was refused for, says so: on its page, in Runs, on its task and in Tasks. Outcomes and the comparison on Models count the same model with another agent on a line of its own, so you see whether changing it helped. pi is
named nowhere, since it runs everything else.

**A task keeps the agent it began with.** One agent can't read what another said and thought, so your answer, an approval and a failed check go on with the same one. A new comment starts a new run: it follows what you chose on Models, also after Let pi go on, unless its automation goes on in a kept talk (`run.resume`) on an issue. A review is a run of its own, from its own pool.

**Let pi go on**: on the page of such a run you can give the work to pi. The preview says what that means:

- pi gets the task, and what stands in its files or on its branch now
- it does not get the talk, so it reads the code again. A run that was refused has no talk
- what it draws from, by the models pi can get there. Where the automation names a role, the preview can't say it

A run on a folder keeps the model it had, so its work doesn't move from a plan to a key.

That run stays with pi, and so do its answers, approvals and follow-ups. A follow-up of a change that Antigravity made goes back to Antigravity, unless its automation was kept with pi since. pi never takes over by itself, and only an operator can ask for it. Where its pool gives its models to Antigravity alone, give pi a share of one first. A task that pi-dispatch keeps itself runs again on its own page, and a
cron run on a repository on its trigger's page, so neither has the button.

A run that says it is done after a tool it asked for was refused is not done: it ends as [`agent-tool-refused`](reasons.md#agent-tool-refused), and names the tool.

## A model with each of its agents in a pool

Each agent draws from a limit of its own, so a [pool](model-pools.md) can hold the same model twice, with a share for each:

```json
"candidates": ["google-ai-ultra/gemini-4-neon", "anthropic/claude-opus-5-5"],
"weights": { "anthropic/claude-opus-5-5": 55 },
"agents": { "google-ai-ultra/gemini-4-neon": { "antigravity": 35, "pi": 10 } }
```

- A model in `agents` has no entry in `weights`: its weight is the sum of its agents'.
- A split says more than the choice above. A model without one runs with the agent chosen for its provider.
- Where Antigravity's limit is full, or a machine can't run it, pi's part is drawn, and the other way round. A pool that gives a model to Antigravity alone does not draw that model there, also where pi was chosen above: take the split out for that. Only a talk that pi began goes on there with pi.
- A pool that also holds models an API key pays for needs [a limit in dollars](model-pools.md#what-it-may-cost), and Antigravity can't keep one. So its part is not drawn there.
- A job of an automation's own pool keeps the split it was queued with, as it keeps the weights.

It needs `"version": 29`. The console draws the two shares as two boxes, on the pool's own page and wherever an automation has a pool of its own, once Antigravity was tried or the file has a split.

## Keeping one automation with pi

`"agent": "pi"` in a trigger's `run` keeps that automation with pi, also where another agent was chosen for its model. It is the only name that is taken there, and leaving it out means pi as long as nobody chose otherwise. Any other
name refuses the file, one that was tried too. To let the choice reach it again, take the line out, or use Undo.

A worker that runs without a triggers file has no choice to read, and runs every model with pi.

The console shows the table on Fleet, under Venues, and what one automation needs on its Edit tab.
