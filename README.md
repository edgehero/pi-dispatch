<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:light)" srcset="docs/images/banner-light-still.png?v=2026-11-05">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/banner-still.png?v=2026-11-04b">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.png?v=2026-11-05">
    <img src="docs/images/banner.png?v=2026-11-04b" alt="An animation of the pi-dispatch banner: go from sitting next to one AI coding agent to running many in the background. In the loop, near the loop, out of the loop, dark engineering. On a lit floor you stand beside one agent. As the lights go off, more agents start, and you walk away to the one page that stays lit, whose counts follow the floor. Spending limits that hold, a sealed box for every job, and you decide what ships." width="880">
  </picture>
</p>

# pi-dispatch

**Go from sitting next to one AI coding agent to running many in the background.**

pi-dispatch runs the [pi](https://github.com/earendil-works/pi) coding agent for you, on your own computer or server. You say
what starts a job: a schedule, a label on an issue, a comment, or you. An agent does the work on its own, a second one can
review it, and you get a proposed change to look at.

- **You hold the money.** Set limits per day, week and month, and per job. A job over a limit is refused before it starts.
- **Every job gets a sealed box**, thrown away afterwards. It sees its own project, and reaches only the internet addresses you allow.
- **You decide what ships.** On GitHub or GitLab the work stops at a proposed change, unless you
  [let a kind of job put its change in by itself](docs/triggers.md#allowing-a-job-to-land-its-change).
- **One web page** shows what needs you, what runs and what it cost.

It is free and open source. You pay your AI provider for what the agent uses, or use a subscription you already have.

**[Install](#install)** · **[Open the web page](#open-the-web-page)** · **[How you work with it](#how-you-work-with-it)** · **[Many agents](#many-agents-at-once)** · **[Is this for you?](#is-this-for-you)** · **[For engineers](#for-engineers)** · **[All docs](docs/README.md)**

## Install

**1. Have these ready.** A computer or server that stays on (on a Mac or Windows machine, jobs run only while you are logged in),
[Docker](https://www.docker.com/products/docker-desktop/) and [Node.js](https://nodejs.org) 22.19 or newer, and a key from an AI
provider or a [subscription](docs/subscription-auth.md).

**2. Install it**, in one of these ways. New to this? Let a coding agent do it. At home in a terminal? Take **With npx**.

**With Claude Code**, or another coding agent, paste this:

```text
Install pi-dispatch for me: https://github.com/edgehero/pi-dispatch

Use the npm install steps under "By hand" in its README, in a new folder called my-dispatch
in my home folder. First check that Docker is running and Node.js is 22.19 or newer, and tell me
how to fix anything missing. Do not run `pi-dispatch up` yourself, and do not ask me for any key
or password. When you are done, tell me how to run that last command in my own terminal, and
what to expect.
```

That last command is yours to run: it asks before it starts anything on your machine, and it signs you in to the web page, which
should stay out of the chat. Claude Code only does the installing: your jobs run on pi, with your own key or subscription.

**In one line**, on a Mac or Linux (from release 5.10.0 on):

```bash
curl -fsSL https://github.com/edgehero/pi-dispatch/releases/latest/download/install.sh | sh
```

It makes one folder, `~/pi-dispatch`, needs no root, and brings Node.js along where it is missing. [Read it first](install.sh) if
you like: its checksum is in the notes of each release.

**With npx**, the same from a new empty folder, on a Mac or Linux:

```bash
mkdir my-dispatch && cd my-dispatch
npx --yes --ignore-scripts @edgehero/pi-dispatch@5.9.0 up --console
```

**By hand**, install into a folder that will stay there:

```bash
umask 022    # Debian and Ubuntu give 002, and setup refuses files your group could change
mkdir my-dispatch && cd my-dispatch && npm init -y
npm install --save-exact @edgehero/pi-dispatch@5.9.0 @edgehero/pi-dispatch-admin@5.9.0 @earendil-works/pi-coding-agent@1.12.0 --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
./node_modules/.bin/pi-dispatch up --console
```

On Windows, run `pi-dispatch up` without `--console`, or choose **Guided setup** in pi, and sign in to the web page with a [token](docs/console.md#create-the-first-token).

**With pi**, if you use it already, run this, type `/dispatch` inside pi, and choose **Finish setup in browser**:

```bash
pi install npm:@edgehero/pi-dispatch-admin
```

Each way lists what it will do and asks before it starts anything. On a Mac or Linux your browser then opens, signed in. Where no
browser can open, you get a sign in link that works for 60 seconds.

**3. Add a subscription, then answer five questions.** Sign in to Claude, ChatGPT or Google AI Ultra, or give an API key. Your key
goes in here, never in a chat. Then pi asks what it may do for you and where that work lives, and connects GitHub or another git
host. You see everything before it is made, one press makes it, and one press takes it all away again.

**Then** [run a first job](docs/stepping-back.md#1-in-the-loop-watch-it-work-and-step-in), bring [your own pi setup](docs/global-pi-overlay.md#bring-your-own-pi-setup)
if you have one, or put it on [a server that stays on](docs/hosting.md#set-up-a-host). Something looks wrong?
`./node_modules/.bin/pi-dispatch doctor` checks your setup and says what to do about each problem.

## Open the web page

The web page, which these docs call the console, runs on your own machine at `http://pi-dispatch.localhost:4790`. Bookmark it.
Once you sign in, the browser remembers you, also after a restart. (Signing in with a token instead, leave
**Remember this trusted device** ticked under it.)

| Where you are | What to do |
|---|---|
| In a terminal, in the folder you installed into | `./pi-dispatch console` starts the page if it stopped, opens it and signs you in. Where it cannot open a browser it prints a link instead, which works once within 60 seconds |
| In pi, started in that folder | `/dispatch console` opens the page and signs you in, while the page runs |
| In another browser | `./node_modules/.bin/pi-dispatch-console link` prints a link and a short code such as `K7QX-9M2D`. Open the link within 60 seconds, or type the code on the sign-in page within 5 minutes |
| On a server | Two commands, one on your own machine and one on the server ([how](docs/hosting.md#set-up-a-host)) |
| On Windows | One time links do not work there, so paste a token ([how](docs/console.md#create-the-first-token)) |

**A browser you no longer use?** **Remembered browsers**, the Access tab of Settings, lists every browser that stays signed in, and
removes one. Signing out in a browser also forgets it.

**The page does not load?** `./node_modules/.bin/pi-dispatch service status --console` says whether it runs, and
`./node_modules/.bin/pi-dispatch service start --console` starts it. Everything about the page is in [the console's doc](docs/console.md),
and [a tour](docs/tour.md) has a picture of each part.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-overview-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-overview.png?v=2026-12-28" alt="The console's home page: one question with what pi suggests and the answers to press, two more requests under it, three goals with their days to spare, how many tasks are in each step from in line to done, and what ran today per project">
</picture>

<sub>Home: what needs you, how your goals stand and where the work is. Every screen on this page shows sample data.</sub>

## How you work with it

You start close and step back when you have seen enough, one kind of work at a time. pi-dispatch never asks you to trust more
than you have seen.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/explain/how-close-you-stay-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/explain/how-close-you-stay-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/explain/how-close-you-stay-dark.png?v=2026-11-04">
  <img src="docs/images/explain/how-close-you-stay.png?v=2026-11-04" alt="An animation of one loop of work drawn three times, one above the other, under the headline: decide how closely you watch. In the loop, you are on the track: you watch it work and step in, and a message from you crosses to the agent. Near the loop, you stand just beside it: it works alone and stops to ask when it needs you, and it waits until you answer. Out of the loop, you are far away: it starts without you, a second agent reviews it, and only the change, reviewed by AI, travels to you, and then you decide. At every stage: a spending limit, a sealed box, and the final say stays yours.">
</picture>

<sub>You choose this per kind of work, not once for everything.</sub>

### 1. In the loop: watch it work and step in

Start a job and read along while it works:

```bash
./node_modules/.bin/pi-dispatch run ./my-project --task "add type hints" --flow tidy
```

A flow is a short text file with your instructions, in your project. The [`examples/`](examples/) folder has one to copy. A job on
a folder edits that folder directly, so commit your work first.

An **automation** is a rule that starts work by itself, on a schedule or on a label. A job it starts can also take messages, once
you turn on [**steer**](docs/steering.md) for it. If it heads the wrong way you tell it, and it reads that before its next step, so
you do not pay for the same work twice.

### 2. Near the loop: it comes to you when it needs you

Now it works alone. An automation that [may ask](docs/sessions.md#parked-jobs-the-agent-asks-then-waits) stops when it has a
question. While that waits, nothing runs and no AI is paid for. Your answer, from your computer or your phone, picks the work up
where it stopped.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-question-dark.png?v=2026-12-28">
  <img src="docs/images/console/console-question.png?v=2026-12-28" alt="A run that stopped to ask: the question in its own words, what it suggests and why, what waits on it, and the answers to pick from, each with what it does, or your own words">
</picture>

### 3. Out of the loop: you review what comes back

Work starts by itself: every night, or when someone labels an issue. A second agent can read each proposed change before you do.
**Zero touch** counts how often each project still needed you, so you know when you can step back further. The limits, the sealed
box and your final say stay.

**How to get to each stage** is in [From in the loop to out of the loop](docs/stepping-back.md), with a picture of each.

## Many agents at once

Once one kind of work runs without you, you can run many, across your projects and machines. We call that **dark engineering**, after
the factories that run with the lights off because nobody needs to be there.

- **One line.** Every job waits its turn, and starts when a machine has room for it.
- **One budget** holds across all of them, with [a share per project](docs/allocation.md) if you want one.
- **One switch** stops new work everywhere. Jobs already running finish, and what waits stays in line.
- **More machines** can share the same line. **Fleet > Add a machine** shows how each one joins
  ([more](docs/multi-host.md#add-a-machine)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console/console-spend-dark.png?v=2026-12-25">
  <img src="docs/images/console/console-spend.png?v=2026-12-25" alt="The Spend page: what was paid today and in 7 days, how many changes were merged and what one cost, each day's dollars under the daily limit, what the plans have left, and what each project paid of its share">
</picture>

<sub>Spend: what was paid, what it brought, and what is left of each limit and plan.</sub>

pi-dispatch looks after the agents and does not direct them: it adds no agent of its own, does not plan the work, and does not have
agents talk to each other. You set up how they work together: a second job reviews the first, or
[two jobs race](docs/replicas.md) on one issue for you to compare.

## Is this for you?

It works on code: a project on GitHub, GitLab, Forgejo or Azure DevOps, or a folder under git on your own machine. It fits when the
same kind of work keeps coming back:

- a nightly job that tidies a code base, updates a report or sorts new issues;
- "label an issue and a proposed fix appears", for small everyday fixes;
- answering review comments on the changes the agent proposed;
- several projects sharing one queue, one budget and one page.

For a one off task on your own machine, plain pi is enough.

### Common worries

**Do I need to be a developer?** To use it day to day, mostly not. To set it up you need a terminal, and a coding agent can do most
of that for you. What it hands you is code, so someone should be able to judge it before it ships.

**Can it run up a bill?** A job over a limit is refused before it starts, and a job with its own cap is stopped before any model
call that could take it past that cap. Also set a spending limit at your AI provider, as a last line ([costs](docs/costs.md)).

**Can it break my project?** On GitHub and the others it works on a fresh copy and hands you a proposed change. In a folder on
your own machine it edits that folder directly, so it refuses one with uncommitted changes unless you force it.

**Can it reach my passwords or my other files?** It sees only its own project. The key for your code does go into the box and the
agent can read it, and so does your AI key. For Anthropic, OpenAI and OpenRouter, [the model relay](docs/model-relay.md) can keep that
key out and give each job a token that ends with it. So give it keys that can do little ([`SECURITY.md`](SECURITY.md) says plainly
what is and is not defended).

**What does it cost?** pi-dispatch costs nothing, under the MIT license. Your AI provider and your machine do. Start with a low daily
limit and read what it spent.

More answers, on restarts, subscriptions and a provider that is down, are in [common worries](docs/common-worries.md). New to a
word? [Words used here](docs/glossary.md).

## For engineers

pi has no job queue, no concurrency control, no spend limit and, by its own README, no permission system. pi-dispatch adds exactly
that layer and nothing else. It is not another agent: it is the queue, the budget and the box around the pi you already run,
steered by the `.pi/` setup your repo already has.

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

Every trigger takes this path: spend is checked before the container starts, and nothing is dropped.

### Triggers

**A trigger is what starts a job.** All standing triggers live in one `triggers.json`, which the worker and the receiver read live,
and which you edit in the console, the panel or by hand. `on` says what fires it, and `run` says what it runs.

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

`run` also takes a model, a dollar cap, fallback models, a lock, MCP servers and more: [each field in a line](docs/triggers.md#each-run-field-in-a-line).
Who may fire a trigger follows your forge's own permissions: on GitHub, a collaborator's label, comment or review, and the accounts
a rule [names itself](docs/triggers.md#a-forge-event-running-a-local-command).

### Flows: the custom prompt a trigger runs

A **flow** is a pi skill, a Markdown file committed to the target repo at `.pi/skills/<flow>/SKILL.md`. That file is the prompt:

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

Flows are read from the **default branch**, so a flow must be merged before a trigger can use it. That merge is the repo's consent
([flows in detail](docs/triggers.md#flows-in-detail), [multi stage workflows](docs/workflows.md)).

### What protects you

Read [`SECURITY.md`](SECURITY.md) before you rely on it.

- **Network egress is denied by default.** Each job has its own network behind an allowlist proxy ([egress](docs/egress.md)).
- **The container drops all capabilities**, runs as non-root, and gets `/job` read only. `pi-dispatch doctor --live` reads eight
  declared properties back from real containers ([backends](docs/backends.md)).
- **Token and cost records cover the whole job**, including subagent sessions and `pi` child processes ([costs](docs/costs.md#pi-child-processes)).
- **On Docker and Podman the agent can read the credentials it gets**: the forge token, and the provider key where no
  [model relay](docs/model-relay.md) holds it back. The guardrails tell it never to print or send them, but that is prompt text,
  not enforcement. Bound the key with a **spend limit at your provider**. The limit is on the damage, not on the leak.
- **The token can merge**, because GitHub puts push and merge behind one permission. The harness never calls merge, and **branch
  protection on your default branch is the real control**: the worker refuses a GitHub repo without it. The GitHub App's token is for
  one repo and one hour. The default `gh` source forwards **your own login, full scope** ([GitHub](docs/github.md)).

### Where it can run

| Where | Works? |
|---|---|
| A Linux server or VM you control | **Yes.** The main target, as [a service](docs/service.md) |
| Your own Mac or Windows machine with Docker Desktop | **Yes**, while you are logged in |
| Several machines sharing one queue | **Yes** ([several machines](docs/multi-host.md)) |
| Serverless and app platforms, hosted sandbox services, a Docker daemon on another machine | **No**, or not yet ([why](docs/hosting.md#where-it-can-run)) |

Everything on this page is built and running, on all four forges. Jobs run on Docker, on rootless [Podman](docs/podman.md) (Linux)
or in [NVIDIA OpenShell](docs/backends.md#the-openshell-venue) (Mac or Linux). Forge events come in through a webhook, or by
[polling](docs/polling.md) where there is no public URL. pi-dispatch itself needs no AI key: that is for pi, inside each job
([providers and models](docs/providers-and-models.md)).

### How it compares

- **The Claude Code GitHub Action**: for GitHub only automation the [action](https://github.com/anthropics/claude-code-action) handles
  label triggered issues with a tenth of the setup. pi-dispatch runs pi on your own hardware with a real queue, a container boundary, and flows
  against **local folders** as well as repos.
- **Hosted routines and `/loop`**: for "run a prompt on a schedule" they are simpler, with nothing to host. pi-dispatch's cron trigger is for
  recurring work that needs a project's exact toolchain, or the built in Playwright and Chromium that let a flow build a frontend and check how
  it renders.

## Docs

| To | Read |
|---|---|
| see every part of the web page | [A tour](docs/tour.md), [the console](docs/console.md) |
| choose what starts a job | [Triggers](docs/triggers.md), [workflows](docs/workflows.md) |
| connect your code | [GitHub](docs/github.md), [GitLab](docs/gitlab.md), [Forgejo](docs/forgejo.md), [Azure DevOps](docs/azure-devops.md) |
| choose models and use a subscription | [Providers and models](docs/providers-and-models.md), [subscriptions](docs/subscription-auth.md) |
| know what a job had, and limit it | [What a job gets](docs/what-a-job-gets.md) |
| keep spending in hand | [Costs](docs/costs.md), [budget split](docs/allocation.md), [portfolio manager](docs/portfolio-manager.md) |
| run it for good, and upgrade it | [Set up a host](docs/hosting.md#set-up-a-host), [service](docs/service.md), [upgrading](docs/upgrading.md) |

**[All docs](docs/README.md)** lists every page. The design lives in [`specs/`](specs/): the specs are the source of truth, and start with
[`specs/constitution.md`](specs/constitution.md), the rules that never bend.

## Development

```bash
git clone https://github.com/edgehero/pi-dispatch && cd pi-dispatch
npm ci
node admin/build.mjs    # the panel and console bundle, gitignored
```

[Working on pi-dispatch](docs/development.md) has the tests, the folders and what a change needs. Sign off your commits with
`git commit -s`: this project uses the [DCO](https://developercertificate.org/), not a CLA.

## License

MIT. See [LICENSE](LICENSE). Built on [pi](https://github.com/earendil-works/pi) by Mario Zechner, which does the actual hard part.

> **Not affiliated with** the unrelated npm package `pi-dispatch`, a pi extension for rotating ChatGPT Codex OAuth accounts. Same name,
> different thing. This project publishes scoped packages only:
> [`@edgehero/pi-dispatch`](https://www.npmjs.com/package/@edgehero/pi-dispatch) (worker and CLI),
> [`@edgehero/pi-dispatch-receiver`](https://www.npmjs.com/package/@edgehero/pi-dispatch-receiver),
> [`@edgehero/pi-dispatch-admin`](https://www.npmjs.com/package/@edgehero/pi-dispatch-admin) (the console and the panel), and the optional
> [`@edgehero/pi-dispatch-sandbox-gateway`](https://www.npmjs.com/package/@edgehero/pi-dispatch-sandbox-gateway). The bare name is theirs.
