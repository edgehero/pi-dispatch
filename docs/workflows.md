# Workflows: flows, skills, and staged pi extensions

Three different things get called a workflow, and mixing them up is how a deployment ends up running
third-party code it never vetted. This file separates them.

pi-dispatch is the **trigger and the box**. It decides *when* a job runs, *what image* it runs in, and
*what it may spend*. What the agent actually does inside is pi's business, and pi's unit of instruction is
the **skill**. So a workflow here is never a pi-dispatch feature: it is either a skill that calls other
skills, or a pi extension that orchestrates them. The one exception is a **dispatcher workflow**, which is not about
what a job does inside but about how long something is followed: a dispatcher in workflow mode runs a fresh,
bounded job for each step and waits between steps on the host, with no model ([dispatchers](dispatchers.md#workflow-mode)).

| Term | What it is | Who owns it |
|---|---|---|
| **trigger** | one `{ on, run }` entry in `triggers.json`: what fires, and which flow or command it runs | you, in a reviewed file |
| **flow** | the skill a trigger names, at `.pi/skills/<flow>/SKILL.md` on the target repo's **default branch** | the target repo |
| **command trigger** | a trigger whose `run.command` names a registered extension command instead of a flow; the job's whole prompt is the dispatch line `/command args` | you, in a reviewed file |
| **skill** | pi's unit of instruction; a flow is just the entry one. The whole directory travels, not only `SKILL.md` | the target repo, or the overlay |
| **workflow extension** | a pi extension that chains skills into stages, with its own state and routing | a third party, staged by you |
| **staged package** | the pinned directory a workflow extension lives in, inside the global overlay | `import-pi --with-packages` |
| **injected skills** | a directory of skills on the worker host that one trigger's jobs load, via `run.skillsDir` | you, in a reviewed file |
| **dispatcher workflow** | a dispatcher in `mode: "workflow"`: fresh read-only step jobs, each ending in a wait the host keeps, a finish, or a stop for a person | you, in a reviewed file |

## How a workflow gets triggered

Nothing in a workflow fires itself. A pi-dispatch trigger is the only thing that starts work, and it always
produces the same shape:

```text
label / comment / PR / cron        one delivery, one dedup key
        |
        v
one job, one container            one budget slot, one turn budget, one transcript
        |
        v
run.flow | run.command            the skill the trigger names, read from the default branch --
        |                         or the registered command it dispatches, as `/command args`
        v
the skills it calls, or a staged workflow extension
```

Five properties of that chain decide what is possible inside it.

**`run.flow` and `run.command` are the two entry points.** There is still no `run.workflow`: which stages
run is a property of what the entry point does, which the repo changes by merging a skill or you change by
staging an extension, and the trigger stays a reviewed pairing of an event with one name. `run.command` is
worth being precise about in the same way `run.skillsDir` is: it supplies **which registered command
dispatches**, never new code. The extension that registers the command still arrives the way extensions
arrive -- staged into the overlay, committed to the serviced repo, or shipped in the image -- and every
trust gate on that path is unchanged; the trigger picks a command from what the deployment already vetted,
exactly as `run.flow` picks a skill from what the repo already merged. Its arguments are static too: they
come from the reviewed file, and the delivery (which issue, which comment) waits in `/job/event.json` for
the handler to read, so nothing from the event ever rides the dispatch line. That split is the same one the
whole trigger schema rests on: this service decides *when* and *in what box*, the entry point decides
*what*.

**A job is not an interactive session, and a slash command does not need one.** The runner assembles one
prompt, calls pi once, and reads the exit line — and `session.prompt()` dispatches a whole-text `/name`
to the extension handler itself, before any model or auth work, so the one prompt a job gets can *be*
the command. (The obvious counterargument, that an extension's slash command has nobody to type it
inside a job, is wrong at the pin: dispatch happens in `prompt()`, not in a terminal.) `@juicesharp/rpiv-workflow` names the distinction in its own
trigger taxonomy: `command` for a typed `/wf`, `programmatic` for an embedder that calls the API,
`external` for a webhook or cron source. **A pi-dispatch flow job is the programmatic case, and a
`run.command` job is the command case, reached headlessly**: `"command": "wf run nightly"` on a trigger
dispatches the registered command with those exact args, no model turn deciding anything. The two
flow-side routes remain as alternatives:

- the flow's `SKILL.md` tells the agent to use the workflow's skills, which needs nothing but prose, and
  leaves the decision to start a workflow with the model; or
- you stage a second small extension of your own that imports the package and starts a run from a lifecycle
  hook. That is the embedding route the package documents; reach for it only when the dispatch must depend
  on something a reviewed trigger line cannot express — `run.command` covers the static case with no code
  of your own.

**One trigger is one job, one budget slot, and one turn budget.** Every stage runs inside the container that
one delivery produced, so ten stages share the `PI_MAX_TURNS` ceiling and the per-job token budget, and
exhausting either aborts the job as a **policy** refusal that is never retried. A many-stage workflow is
therefore a turn-budget question before it is anything else: raise `PI_MAX_TURNS` for the deployment, or keep
stages coarse. Nothing about a workflow multiplies the daily cap either, which is the one thing an operator
usually wants to hear: a workflow costs one container start, however many stages it has.

**Concurrency is gated for you on local jobs.** Each job is its own container, so two jobs never share
a pi session. What they can share is a **directory**: a `cron` or CLI job bind-mounts your folder
read-write. The worker therefore holds at most **one local job per folder** in flight (within the worker
process; one worker per docker daemon is the supported shape) — always on, no configuration, no off
switch — and defers the rest to the delayed set: a second job targeting the same
folder runs when the first finishes, never concurrently and never dropped. `@juicesharp/rpiv-workflow`
says as much about its own run-name claim, which is atomic per write but holds no cross-process lock;
the mutex is what closes that gap. To bound a scope further (jobs per day/week/month, or a concurrency
ceiling on a repo), see [`docs/scoped-limits.md`](scoped-limits.md). Forge jobs are immune to the
working-tree race by construction, since each one gets its own clone.

**The delivery decides when the job is enqueued; `run.waitFor` decides when it starts.** The one thing the
chain above cannot express is a *dependency*: stage 1 needs the Jira parent accepted, or the deploy window
open, or last night's pipeline green, and none of those is an event a forge will send you.
[`run.waitFor`](wait-for.md) holds the whole job in the delayed set, unstarted and unbilled, until an
instant passes or a check script you wrote exits 0. It is deliberately not a stage inside the container:
a stage that waits burns the turn budget, holds a concurrency slot, and pays for a container to sleep,
while a job held at the gate costs nothing and survives a restart. So the ordering to reach for is a wait
in front of the job, not a sleep inside it — and if the thing you are waiting for is another pi-dispatch
job, prefer a check that reads that job's own output over one that guesses from elapsed time.

## The simple case: a flow that calls skills

Nothing to configure. A flow is a skill, and a skill may call other skills, so a two-stage or five-stage
sequence written as prose in `SKILL.md` is already a working workflow. It costs one job, one container and
one budget slot, and the whole chain is visible in that job's transcript.

Reach for more only when you need what prose cannot give you: typed hand-offs between stages, validation
that a stage produced what the next one expects, resumability, or an audit trail separate from the
transcript.

**The skill's own supporting files come with it.** `references/`, checklists, templates and scripts
committed beside `SKILL.md` are materialised into the container from the same pinned sha, so a stage that
says "follow `references/review-checklist.md`" finds the file. Three things to know: scripts arrive non
executable (everything under `/job` is read only, so use `bash scripts/x.sh`), dotfiles are skipped the
same way pi's own loader skips them, and a directory that ships no `SKILL.md` anywhere beneath it is not
copied at all, because pi would register no skill for it. A skill past the size caps (256 files, 8 MiB)
refuses the job with the cap named, which is deliberate: a partly copied skill is a skill whose
instructions point at files that are not there.

## Say what a skill's steps are

A skill can declare its steps in its own `SKILL.md`, beside `ai-trigger`. The people who follow a run then read "Step 3
of 5: Change the code", in your words, the same on every run:

```yaml
---
name: frontend-fix
description: Fix a frontend bug and open a pull request.
ai-trigger: allow
steps:
  - id: read
    name: Read the issue and the code
  - id: fix
    name: Change the code
  - id: check
    name: Run the browser tests
    uses: playwright-check
---
```

| Field | What it is | Bound |
|---|---|---|
| `steps` | the steps, in order | 1 to 12 |
| `id` | the step's key, which the agent reports | `a-z`, `0-9` and dashes, 1 to 32 characters, each once |
| `name` | what a person reads | 1 to 64 characters |
| `uses` | a skill this step calls, optional | a skill name |

**Steps are labels.** They add no tool, stage or permission, and nothing decides anything from them. The agent may skip,
repeat or reorder them, and its report of where it is can be wrong.

**Where they show.** Before a run, on the project's [Skills page](console.md#a-projects-skills), which names every skill pi
can run there and what to mend, and on the page of each trigger that starts the skill. In a run, on
[its page](console.md#run-progress). And on the [Flows map](graph.md#how-to-read-an-edge), where `uses` is a declared call.

**The form is strict.** pi-dispatch reads this list and nothing looser: the file's first line exactly `---`, `steps:`
alone on its line, each step starting
with two spaces and `- `, its other fields under it at four spaces, and each value as plain text or in one pair of quotes.
Put a name in quotes when it holds `: ` or ` #`, or starts with a quote or a character such as `*`, `[` or `@`. A comment
inside the list, a list on one line, or any other form YAML allows does not read. The steps are then unreadable: the
worker log (`skill_steps_unreadable`) and the run page name the line and what to change on it, and the run reports phases
as the run of a skill with no steps does.

**Text that is not valid YAML costs you the whole skill, not only its steps.** pi skips a `SKILL.md` whose frontmatter it
cannot read, so the agent works without that skill, or with the one of the same name further down the order below. An
unquoted `name: Fix: the bug`, an unquoted name that starts with `@`, a tab, and a field or `steps` given twice are each
such text. So when a run page says "steps unreadable", mend the line before the next run.

**Which file.** The one the job loads, in the order it looks: the repository at the commit the job pins (a folder at its
`HEAD`), the trigger's `run.skillsDir`, the overlay, then the staged packages. The first from which pi loads a skill of
that name is the one read, whether or not it declares steps: a `SKILL.md` that pi skips, for its frontmatter or for a
missing `description`, gives way to the next. It is read before the agent starts, so an agent cannot change the steps of its
own run. Where pi-dispatch cannot tell which file pi will load (an ignore file that may name it, a package that lists its
skills by pattern, frontmatter longer than 64 KiB), it shows no steps and logs `skill_steps_not_known`. The same on a machine
too busy to read the skills, a second for all of them: the log, the run page and the record then say `busy`, "the machine was too busy to read them",
and nothing is wrong with the file. A step's name is shown to viewers as well as operators, so keep to words anyone who may open the console may read.

**To see a run move through them**, its trigger sets [`"progress": true`](triggers.md#optional-run-fields) and its job
image declares `progressSteps`, as the shipped one does ([job image](job-image.md#a-skills-steps)). The prompt then lists
the steps with their ids and the agent reports an id. Without `progress` the run reports none, and its record still holds
what was declared. On an older image the run reports its own phases, and says so.

**They show** on [the task's page](console.md#a-tasks-page) and beside the board ("Step 3 of 5: Change the code", with the
list done, now and not reached), on the [run page](console.md#run-progress), on the page of the trigger that starts the
skill, in the project's [Skills](console.md#a-projects-skills), and as calls on the [Flows map](graph.md). Each says which
file they came from, and a run's the commit it read.

## A standing instruction, and what it is not

`run.instructions` on a forge trigger attaches one line of your own text to every job that trigger
starts. It reaches the prompt above the issue or pull request text, labelled as coming from you, so the
agent can tell it apart from whatever a stranger wrote in the issue.

It is the smallest of three places instructions can live, and picking the right one matters more than the
feature does:

| Where | Scope | Reviewed by | Reach for it when |
|---|---|---|---|
| `run.instructions` | one trigger | your edit to `triggers.json` | a sentence or two, specific to this pairing of event and flow |
| the flow's `SKILL.md` | every job that runs that flow, on that repo | a merge on the target repo | the instructions ARE the procedure |
| the overlay's `APPEND_SYSTEM.md` | every job, every repo, every flow | `import-pi`, at deploy time | house style that outlives any one trigger |

The 2000 character cap is there to keep the first row from quietly becoming the second. If your standing
text no longer fits on a screen, it is a flow, and it belongs in a file someone reviews.

Cron triggers do not take it, and use `task` instead. That is not an omission: a scheduled job's whole
prompt IS its `task`, so a second field would write the same region with no defined order between them.

A command trigger takes neither. Its whole prompt is the dispatch line `/command args`, so there is no
envelope for `instructions` and no task region for `task`, and both are refused when the file loads rather
than accepted where they would do nothing. `"resume": true` is refused at load too — what a resumed
session should do with a re-dispatched command is undesigned, a gap to close rather than a limit — so a
command trigger always starts a fresh session.

## The structured case: stage a workflow extension

**Nothing installs at job time.** Job containers run with `PI_OFFLINE=1` and, on the shipped image, no
package manager reachable path to the registry — a job that tried to `npm install` a workflow package
would fail on every delivery. So third-party pi packages are installed **on the host, once**, into the
global overlay, and mounted into every job read-only. That is what staging is.

There are two ways in, and you probably already used the first. If you ran
`pi install npm:@juicesharp/rpiv-workflow` on your host, `--with-packages` **discovers it** and stages the
exact version you have, with no second declaration anywhere. `pi-packages.json` remains for pinning a
different version than your host runs, and for declaring a package your host does not have:

```jsonc
// pi-packages.json, beside your .env — optional now, and an entry here wins over what your host has
{ "packages": [
  { "name": "@juicesharp/rpiv-workflow", "version": "2.4.0" }
] }
```

```bash
pi-dispatch import-pi --with-packages     # stage your pi packages, plus any pins, into ./pi-global/packages/
pi-dispatch doctor                        # confirms what is staged, what drifted, and that it is credential-free
```

Each package is printed with where it came from, and `--no-host-packages` stages only what the file
declares. A git-sourced package cannot be staged (an exact npm version is the pin, and a ref is not one) and
is skipped by name rather than in silence.

Versions are **exact** — no `^`, `~`, `*` or `latest`, refused at load. A floating range is the worst
failure this project has: an upstream minor lands, every queued job quietly loses a tool, and the queue
still reports success. Pinning turns that into an edit you make on purpose.

What `--with-packages` does, per entry:

1. `npm install <name>@<version>` in a private staging dir, with `--ignore-scripts` (so no lifecycle script
   of the package or of any dependency runs as you, on your host), `--omit=peer`, and a nested install
   strategy.
2. **Asserts the result rather than trusting the flags**: the staged `package.json` must carry the exact
   pinned version, and every declared dependency must sit inside the package directory. A dependency npm
   hoisted out is a refusal, not a warning, because the staged copy could never import it at run time.
3. Renames the staging dir into place as `packages/<dir>`, defaulting to `scope__name`.
4. Writes `packages/packages.json`, the receipt: what is staged, at which version, in which directory, and
   whether it came from your pi setup or from `pi-packages.json`.

**No restart.** The receipt is read at each job start, so `pi install` something, re-run the stager, and the
next job has it. A re-stage that *removes* a package takes effect immediately too, and that is the point of
the per-job read: under a boot-time read, every job after a removing re-stage refuses at container start
with its budget slot already reserved, and keeps doing so until the worker restarts — a daily-cap slot
burned per fire.

Set `PI_GLOBAL_PI_DIR` to the overlay and the staged set lands at `/opt/pi-global/packages/<dir>` in every
container, named by `PI_PACKAGES`. No new mount and no new trust boundary: staged packages ride the same
`:ro` overlay mount the feature already had.

## A worked example, staged and inspected

`@juicesharp/rpiv-workflow@2.4.0` describes itself as chaining skills into typed multi-stage workflows with
audited JSONL state, predicate routing and per-stage output validation. It is a useful example precisely
because pi-dispatch does **nothing special** for it. Staged against this repo's own tooling, the result is:

| What | Result |
|---|---|
| staged directory | `packages/juicesharp__rpiv-workflow`, 8.7 MB |
| `pi` manifest | `{ "extensions": ["./extension.ts"] }`, so it contributes one extension and no skills |
| entry format | TypeScript, which pi loads through jiti; the staged copy carries its own `jiti` |
| dependencies | all three (`@juicesharp/rpiv-config`, `jiti`, `typebox`) nested **inside** the package dir, so the completeness assertion passes and it resolves with no install at job time |
| lifecycle scripts | none beyond `test`, so `--ignore-scripts` left nothing unbuilt |
| peers | `@earendil-works/pi-coding-agent` and `@standard-schema/spec`, both omitted by staging, and both referenced only as `import type` in the package, so nothing imports them at run time |
| `dispatch_*` tools | none, so the recursion guard below leaves it alone |

What that establishes is the **staging and loading path**, which is the part this repo owns. It is not a
claim that the extension's own workflows have been run end to end in a job container here, and it is not an
endorsement: it is third-party code that will load in every job. Read its source, or pin an older version
you have read. The list `import-pi` prints is the vetting step.

Any package with a `pi` manifest works the same way, and one staged directory may contribute **extensions,
skills, prompts and themes** at once.

### Wire it to a trigger

Staged, the extension's `/wf` is dispatchable from any trigger kind via `run.command` — the name without
the leading slash (the runner prepends it), arguments verbatim:

```jsonc
// triggers.json -- a schedule dispatches /wf run nightly, headlessly
{ "on": { "type": "cron", "id": "nightly-workflow", "pattern": "30 3 * * *" },
  "run": { "kind": "local", "folder": "/srv/site", "command": "wf run nightly" } }

// ...or a collaborator's comment dispatches /wf run; the comment itself never rides the
// dispatch line -- it waits in /job/event.json for the handler to read as data
{ "on": { "type": "comment", "phrase": "@pi wf" },
  "run": { "kind": "github", "command": "wf run" } }
```

The job's whole prompt is that `/wf …` line. The runner verifies the command is registered before the
prompt is sent and refuses with `command-unregistered` (exit 2, never retried) when it is not, so a typo
costs nothing beyond what the job's extensions spend while they load. The job image must declare the `commands` capability, and the worker refuses pre-spend when it
does not ([`job-image.md`](job-image.md)). On the graph, a command trigger renders as `/wf` with no flow
edge ([`graph.md`](graph.md)).

## What the loader does with a staged package

| Property | Behaviour | Why it is that way |
|---|---|---|
| **extension order** | staged package extensions load **last**, after the repo's and the overlay's | first-path-wins, so nothing a package ships can shadow something you wrote |
| **skill collisions** | the **repo's** skill wins a name collision against a package's | pi puts package skill paths first, so precedence is re-imposed after the load rather than merely asserted |
| **prompt collisions** | the repo's `.pi/prompts` template wins against a package's, and the overlay's `prompts/` now loads at all | same inversion, same fix: what a `/name` template means stays reviewed content, which also matters because `run.command` dispatches by `/name` |
| **counting** | the `packages_loaded` log line reports extensions, skills, prompts and themes per package, and `commands_registered` reports what each package actually registered | a package that contributed nothing is otherwise indistinguishable from one that worked |
| **the recursion guard** | any extension named like the admin console, or registering a `dispatch_*` tool, is **dropped** and logged | a staged package must not be able to hand the agent the deployment's own control surface |
| **the overlay is `:ro`** | a package that writes beside itself fails | the overlay is deploy-time config mounted into an adversarial-input container |
| **secrets** | the overlay must hold none; `doctor` fails if it does | `:ro` is not confidentiality, and job input is untrusted |
| **per-trigger withdrawal** | `"packages": false` on a trigger withholds the whole staged set from its jobs, but for [the package its Claude login signs in with](global-pi-overlay.md#a-claude-logins-own-package) | changing which flows run third-party code stays a person's act: a reviewed file edit, or the switch on the trigger's [console page](console.md#what-a-triggers-jobs-get) |

`doctor` reports the staged set by `name@version`, fails when a declared directory is missing, fails when a
trigger says `"packages": true` and nothing is staged (that flow would run without its tools and still
exit 0), and fails when a trigger requires packages while `PI_GLOBAL_PI_DIR` is unset. It also prints one
line per trigger flow naming the skill tier that resolves it (a staged package counts, by name), and warns
when a flow resolves in no tier visible on the worker host -- the same silent no-op, caught before the
trigger fires instead of after. Command triggers get a count and one advisory line instead: whether a
command is registered is only knowable inside the container, where the runner refuses an unregistered one
before any model call.

**One knob does not cover this, and the distinction matters.** `PI_GLOBAL_ALLOW_EXTENSIONS=0` makes the
overlay's own `extensions/` directory dormant. It is not the off switch for staged packages: those are
withheld per trigger with `"packages": false`. If you want neither, do both. A Claude login's own package loads all the same.

## Where a workflow's state lives

This is the part that decides whether a multi-job workflow is possible at all, and it depends on the
trigger kind. A workflow extension writes its state relative to the working directory, and in a job that
directory is `/workspace`:

| Trigger kind | `/workspace` is | So state | Watch out for |
|---|---|---|---|
| `cron` / CLI (`local`) | **your folder**, bind-mounted read-write | **persists** between runs, on your host | the agent edits in place, so a state directory shows up in your tree |
| forge (`github`, `gitlab`, `forgejo`, `azure`) | an **ephemeral clone** of the default-branch sha | **dies with the container** | it is untracked, so a flow told to commit everything can commit it into a pull request |

Add the extension's state directory to the repo's `.gitignore` before you arm a forge trigger. For
`@juicesharp/rpiv-workflow` that is `.rpiv/`.

Two supported ways to continue work **across** jobs:

- **`"resume": true`** on the trigger continues the pi session the previous job for the same key produced.
  It persists the whole transcript to host disk, which is a real disclosure and refuses to run at all when
  no store is configured. Read [`sessions.md`](sessions.md) first. Flow triggers only: a command trigger
  refuses `resume` when the file loads (see [the refusal list](#a-standing-instruction-and-what-it-is-not)).
- **Job chaining** through `/outbox`: a finished job may request a follow-up job. It is **local jobs only**
  (a forge parent gets no `/outbox` mount), depth-bounded, and gated on the target flow carrying
  `ai-trigger: allow`; a request naming a `command` is refused outright, with no opt-in.
  The console's [map](console.md#the-map) (Automations > Map) shows the whole picture: configured trigger edges, observed
  chain edges from the run records, and potential ones a skill's text names ([`graph.md`](graph.md)).

## The delivery chain

Work goes from a goal to a merged change through pieces pi-dispatch already has. The **delivery chain** (issue #1310)
names them as one straight line, so an automation's page can show where its tasks are and how each stage did:

```text
plan -> build -> checks -> review -> repair (at most 3 rounds, back to checks) -> land
```

| Stage | What runs | Set by |
|---|---|---|
| plan | a goal of up to 8 tasks for one project, in New task or the Assistant's card, which a person confirms | the person's confirm |
| build | the automation's own job, one container: its label, or drive starting an item in Now | `triggers.json` |
| checks | the repository's own CI on the pull request's head | the repository |
| review | a second agent, read only, with no token, once a head after its checks passed | `run.review`, or under a grant `run.mergeGrant.review`, the same review ([a review after the checks](triggers.md#a-review-after-the-checks)) |
| repair | a follow-up that goes on in the job's session, on its branch | `run.followUp` with `run.resume` ([follow-ups](follow-ups.md)) |
| land | the merge grant, the job itself, or a person | `run.mergeGrant`, `run.mayMerge`, or nothing |

**What it is.** Every stage is a boxed job or a fact of the forge. Nothing runs on the host but the decisions between
them, which pi-dispatch already makes: when the next job runs, in which box, at what spend. The one loop is repair, which
goes back to the checks and is bounded by its rounds, by never sending the same failure twice, and by the task's dollar limit.
Each stage's configuration is a field of the reviewed trigger, so there is no new file and no new trust boundary.

**What it is not: no pipeline engine.** There is no `run.workflow`, no file of stages, no branches, no parallel stages and
no command stages run by pi-dispatch. Deterministic steps are CI's. Stages inside one job are a skill or a staged workflow
extension, as the rest of this page says. A dispatcher's workflow (`mode: "workflow"`) is still read-only and starts no
child job.

**A goal (the plan stage).** In New task, A goal, as several tasks: the goal in your words, one project with a roadmap,
and 1 to 8 tasks in order, each with a title, one of the project's repositories, which earlier tasks it needs first and
its text, which you read before anything is made. Write them by hand, or let pi draft them, a small paid job whose
button names the most it may cost. The Assistant can do it too: its card says the same and has a Confirm of its own.
Confirm keeps the plan for the machine that keeps
the project's roadmap, which:

- opens the issues with pi-dispatch's own forge account, one after the other, each claimed before its forge is asked, so
  no second press, second tab or restart makes two of one task, and an answer that says nothing is never asked again;
- records on each issue's work record who confirmed it (`openedFor`), so its follow-ups stand on that person's confirm
  where the forge names pi-dispatch's account as the author;
- writes what waits on what as a "blocked by" link on Forgejo and within one GitHub repository (measured on github.com on
  2026-12-21, with a user token, not yet with the GitHub App's), and as "Needs #12" in the issue's text on GitLab and Azure
  DevOps (until their labs have, #1661 and #1253), between two GitHub repositories (until the App's token is measured there),
  between two forges, and for an issue whose own id GitHub did not give; a link the forge refused, or one not written because
  the plan changed while its issue was made, is said on the plan's page for you to add by hand;
- places each issue as your own move: the first ones into Now while it has room under the project's Now limit, the rest
  into Next, in order, after what is there;
- starts nothing and adds no label. The roadmap's drive, or a person with the label, starts each. Drive starts one only once
  what it needs has closed: a forge's "blocked by" link, or what the plan says it needs, which drive reads from the plan.

**Keep the goal moving.** While the plan is open, and for 30 days after its confirm at most, each of its issues that
closes lets the next one of it still in Next into Now, as the placement of the person who confirmed it, once Now has room.
Where Now was full at the confirm and none of the plan's issues stands in Now, the first of them goes in once there is
room, once in the plan's life: if you take its issues out of Now again, they stay out until one of them closes. An issue you had and used for one of its tasks
does not count there while a task before it is still in Next. It never goes past the Now limit, only moves an issue it put in Next itself, and one a person moved elsewhere,
dropped or pinned is passed over. Close plan stops it at once, a move the machine was about to make too. A plan is done when
every issue it made has closed, closes by itself after its 30 days, and a person may close it at any time with Close plan,
which moves nothing back, closes no issue and stops no run. Its record, and the mark "from a plan" on each item it placed,
are on the project's Roadmap.

**The review stage.** A second agent reads each head of the pull request once its checks passed (on a repository with no
checks, once the head stayed the same for two looks), so a red build buys no review. Its verdict, with at most 10 findings on a
job image that declares `reviewFindings`, goes on the task's work record, where operators read it on the run page and the board;
no comment is posted on the pull request. Where the task has a finish line, [Done means](work.md#when-a-task-is-done), the review judges by that alone, and what it
finds beside it becomes an issue of its own, or a comment where [the same one is open](work.md#one-that-is-there-already). A rejection with findings is the repair stage's too: one follow-up of the cause `review`,
counting toward the same rounds, and the same findings twice ask a person [how the task should end](follow-ups.md#how-a-task-ends). Under a merge grant the grant's review is this
one, and its approval is one of the grant's conditions; an approval merges nothing by itself.

**On an automation's page.** In full, under Its steps, draws the six stages as this automation's fields set them, a stage that is not
set dashed with the field that would set it, and under each, over the last 30 days, how many passed it, how many went to a
person there and what was paid. Plan counts the plans of the project whose goals the automation works on, and the issues
they opened; Build its own runs, a schedule's included; the rest the work records of the items its runs worked on, a review
by its item: how many heads were reviewed and rejected, the same findings twice that came to a person, and what the reviews
paid. A count that could not be read says so, never 0. Its Edit tab switches its own review, with its skill and what one
may cost.

## What is not supported

- **Installing anything at job time.** No network for the registry, by design.
- **A package that needs a build step.** `--ignore-scripts` means a `prepare`/`postinstall` never ran;
  `import-pi` warns that the staged copy is incomplete, and it may fail at run time. Stage a package that
  publishes its built output.
- **Runtime imports of omitted peers.** pi aliases its own package at load, so a pi peer is fine. Any other
  peer that is imported as a **value** will not resolve in the container. Type-only peers are erased and
  cost nothing.
- **Editing the packages flag from the panel or an AI tool.** Both deliberately refuse: the panel displays
  each trigger's packages state and the staged `name@version` set. A person changes it in the file, or with the switch on
  the trigger's [console page](console.md#what-a-triggers-jobs-get), which no tool reaches.
- **A model starting a command.** Job chaining refuses any `/outbox` request naming a `command`, and
  `dispatch_run` cannot express one -- its parameters speak flows only. A command dispatches from the
  reviewed `triggers.json` alone, and unlike a flow there is no `ai-trigger`-style opt-in to widen that.
- **GitHub Actions, GitLab CI, Azure Pipelines.** pi-dispatch is the trigger and the box; CI stays your
  repo's business. If you meant a CI workflow rather than a pi workflow, nothing here applies.

The overlay itself, including how `import-pi` decides what is safe to copy, is
[`global-pi-overlay.md`](global-pi-overlay.md). The trust posture for third-party code in a job container
is in [`../SECURITY.md`](../SECURITY.md).
