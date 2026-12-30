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

A trial shows what another agent really does, before any job depends on it. Today that is **Antigravity**, Google's own agent, at version 1.6.5.

- **In the console**: Settings > Updates > **Try another agent**. Pick a machine and press **Try Antigravity**. Only an operator can.
- **On a machine**: `pi-dispatch agent try antigravity`.

**It costs nothing.** A stand-in answers for its model. The container has no network, no login, no token and no repository of yours. The first trial on a machine
builds an image there: your job image with Antigravity in it, fetched from Google and held to a checksum. That needs the internet once and about 1 GB of free disk while it is built, 400 MB of which stays in use. pi-dispatch never publishes
that image. After that a trial takes less than a minute.

**What you get** is a word for each line of the table, with a sentence of what was seen. It stands on Fleet beside pi, and on Updates with what has to hold before a job may run with it. A trial says
**yes, by itself** at most, since the agent was watched and not held. So a limit in dollars stays pi's.

| Seen of Antigravity 1.6.5 | |
|---|---|
| Holds by itself | tools you forbid, a question and its answer, going on after a crash or in a later run, showing live what it does, your rules, your skills, pi-dispatch's own tools, the thinking level |
| Does not hold | a limit in dollars, a limit of turns or tokens, counting its helpers, model roles, a message while it works, saying what it loaded, keeping its sign-in from what it runs, pi extensions |
| Not tried | the MCP servers you allow |

**No job runs with it**, for two reasons:

- **Its sign-in**: what Antigravity runs, a repository's own script too, can read it. Antigravity itself does run on a Google plan, with limits of its own beside the ones pi has there. That is why *run on a subscription* says no: a job would give the sign-in away.
- **A second conversation**: a command it runs can use its model by itself, start another conversation with it, or start the program once more. None of that shows in what Antigravity reports, so no limit counts it and no page shows it.

Until both are solved, a real job with it is refused, and no setting changes that.

A command can also change the conversation that Antigravity keeps, your own words too, before its next run reads it. pi's can be changed in the same way.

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

The console says the same when you press the button again: how the last trial there ended, and why.

## How full Antigravity is

A machine with Antigravity on it can show [how full its limits are](subscription-auth.md#antigravity-on-a-machine), beside the plans. That starts no job with it.

## When something is missing

Before it spends anything, the worker compares what a job needs with what its agent can do. If something is missing, it
refuses the job as [`agent-guarantee-missing`](reasons.md#agent-guarantee-missing) and names it, on the item and on the run's page. No other
agent takes the job over by itself, since that one would draw from another limit.

Tools a job is only offered are no need: an agent that can't use pi-dispatch's own tools goes on without the ones that move a
roadmap's items.

## Choosing one

`run.agent` in a trigger names its agent. This release takes only `"pi"`, which is also what leaving it out means, so there is
nothing to set yet. Any other name refuses the file, one that was tried too.

The console shows the table on Fleet, under Venues, and what one automation needs on its Edit tab.
