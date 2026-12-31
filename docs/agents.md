# Agents: what runs a model inside a job

An agent is the program that works in the job's container: it reads the task, asks the model, runs tools and writes the
answer. pi-dispatch is built on [pi](https://github.com/earendil-works/pi), and pi runs every job. This page says what a job can need of its agent, so
that another one can be tried without anything getting lost in silence.

## What each agent can do

The table is this release's own (`worker/src/agents.mjs`). Each word says who makes it true, in the words the
[venues](backends.md) use:

- **enforced**: pi-dispatch builds it around the agent, and a test proves it.
- **asserted**: the agent does it by itself, and pi-dispatch can only see that it does.
- **absent**: it can't.
- **not tried**: nobody measured it, so it counts as absent.

| It can | A job needs it for | pi |
|---|---|---|
| stop at your limit in dollars, or keep to the models you allow | `run.maxCostUsd`, `run.maxSubscriptionUsd`, `run.models`, `run.auxiliaryModels`, a dollar limit of the deployment | enforced |
| count what its helpers spend | `run.maxCostUsd`, `run.maxSubscriptionUsd`, `run.models`, `run.auxiliaryModels`, a dollar limit of the deployment, [model roles](model-roles.md) | enforced |
| start the helpers you set up, each on its own model | [model roles](model-roles.md) | enforced |
| stop at your limit of turns or tokens | `run.maxTurns`, a token limit of the deployment | enforced |
| say what it loaded | nothing: a run's page shows it | enforced |
| leave out tools you forbid | `run.excludeTools`, `run.excludeExtensionTools` | enforced |
| ask you, and go on with the answer | `run.awaitInput`, `run.gates` | enforced |
| take a message while it works | `run.steer` | enforced |
| go on after a crash | `run.recover` | enforced |
| go on in the same talk in a later run | `run.resume`, a fork of a run | enforced |
| show live what it does | `run.progress`, `run.statusComment` | enforced |
| run on a subscription | a login that is a subscription | enforced |
| keep to the rules you set for every job | every job | enforced |
| use your skills | `run.flow`, `run.skillsDir` | asserted |
| run your pi extensions and their commands | `run.command`, `run.excludeExtensions`, `run.excludeExtensionTools`, pi packages on the machine | enforced |
| use pi-dispatch's own tools | `run.progress`, `run.proposeViews`, `run.proposeNotes`, `run.awaitInput`, `run.gates`, `run.main`, a review for a merge grant | enforced |
| use the MCP servers you allow | `run.mcp` | enforced |
| think as hard as you set it to | `run.thinkingLevel` | asserted |

pi leaves two of them to itself: a run says when a skill did not load and goes on, and a level its model lacks becomes the nearest one it has.

Money takes `enforced` and nothing less: a limit that only the agent keeps is one nobody here could hold it to. Everything
else takes `asserted` too.

The rest stands around the agent and is the same for each: the container, the network list, the token of one repository, the
queue, the locks, the hours and the merge rule.

pi-dispatch's own tools are ready for an agent other than pi as one MCP server inside the job: its steps, a question, a To do, an approval, a task that
follows, a verdict, notes and views. They are the tools pi has, with the same words and the same limits. Only a trial starts that server today.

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

**No job runs with it yet**, and no setting changes that. The trial does show that a job could be safe with it. This is how it works there:

- **It is a user of its own, beside the job.** Your repository's scripts and commands run as the job's user, as always. Antigravity, its sign-in, its conversation and its memory belong to another one, in a folder that is closed, also for what Antigravity writes there while it works, such as a renewed sign-in. The
  system itself keeps the two apart, on Docker and on rootless Podman. No process of a job can become that user: the worker starts it from outside.
- **Nothing that a job leaves behind runs as Antigravity.** It runs hooks and servers that it finds in the folders above its own, so its folder stands where no job can write above it. Where a changed image makes that possible, it does not start.
- **It has none of its own tools for commands and files.** They would run beside its sign-in. It gets pi-dispatch's instead, which run as the job's user: read, run a command, change a file, write a file.
- **What it uses is counted**, what it reads from a cache and what it takes to shorten a long conversation too. A command can't start Antigravity and can't speak to it: it may find where it listens, and is refused there. So nothing is asked behind the count. Three gaps stay, and a run
  with one of them says **at least**: it asks its model again as soon as a tool is done, so a run that is stopped, at a limit or at a question, may have paid for up to two answers that nothing tells of; it tells nothing of a long conversation that it tried to shorten and could not; and nothing of a try
  that got no answer. One case can't be seen at all: a try that got no answer while it shortened a conversation, where the next one worked.
- **A limit stops it** within two more answers, also where its answers are empty or another message waits for it. Where it is shortening a long conversation just then, it may ask up to five times for that first.
- **With a sign-in it takes another way to its model** than with a key, and Google says there what its account may load. The trial plays that way too. Where Google leaves pi-dispatch's tools out, a run that tries one of them ends as not done, whatever
  Antigravity says. A run that tries none, and one that was not given your rules, look like any other, so a job has to look for both by itself before it may run.

What is still to come before a job may run: a sign-in for jobs that pi-dispatch keeps, and a check with a real account that it gets pi-dispatch's tools and your rules, stops when a limit is full, and does not go on with paid credits.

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

A machine with Antigravity on it can show [how full its limits are](subscription-auth.md#antigravity-on-a-machine), beside the plans. That starts no job with it.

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

**No job runs with Antigravity yet, and no setting changes that** ([why](#try-another-agent)). So after you choose it:

- a pool draws from its other models, which keep their shares between them
- an automation with [other models in order](triggers.md) goes on with the next one that a plan pays for too. An API key never takes over what began on a plan, so the page counts a model only a key pays for as none. Where it can't read which plans there are, it says that too
- an automation with no such model, or a pool with none left, is refused as [`agent-not-allowed`](reasons.md#agent-not-allowed), before anything is spent. pi does not take it over.

A job that waits in line follows the choice as it is when it starts. A run that began goes on with the agent it had when it is answered, approved or goes on after a crash. In a list it goes on with a next model that a plan pays for, as a new job does, and where there is none its first model stays with pi. One that is tried again keeps pi for the model it worked on, and for no other: a next model in its list follows the choice.
A try that never started, or left no record of its work, counts as no work. A job whose plan ran out as it began stays on a plan: with no other plan in its pool it is refused, and never moved to a key.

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

That run stays with pi, and so do its answers, approvals and follow-ups. pi never takes over by itself, and only an operator can ask for it. Where its pool gives its models to Antigravity alone, give pi a share of one first. A task that pi-dispatch keeps itself runs again on its own page, and a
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
- While no job runs with Antigravity, its part is not drawn, and pi's part is. A pool that gives a model to Antigravity alone does not draw that model, also where pi was chosen above: take the split out for that.
- A job of an automation's own pool keeps the split it was queued with, as it keeps the weights.

It needs `"version": 29`. The console draws the two shares as two boxes, on the pool's own page and wherever an automation has a pool of its own, once Antigravity was tried or the file has a split.

## Keeping one automation with pi

`"agent": "pi"` in a trigger's `run` keeps that automation with pi, also where another agent was chosen for its model. It is the only name that is taken there, and leaving it out means pi as long as nobody chose otherwise. Any other
name refuses the file, one that was tried too. To let the choice reach it again, take the line out, or use Undo.

A worker that runs without a triggers file has no choice to read, and runs every model with pi.

The console shows the table on Fleet, under Venues, and what one automation needs on its Edit tab.
