# Dispatchers

A dispatcher reads the events your watch rules admit. It runs in one of two modes:

- **Shadow mode** decides each event with a decision model and writes down what it would have done. It starts no job,
  files no issue and proposes nothing. Its journal shows how often it would act, and on what, before you let it act.
- **Workflow mode** follows something that takes longer than one job: a deployment until its errors settle, say. Each
  event starts a workflow, or wakes one waiting for it. Each step is a fresh read-only job of at most 30 minutes that
  ends by saying when it wants to look again. Between steps nothing runs: the host waits and wakes it
  ([workflow mode](#workflow-mode)).

Starting other jobs and proposing rules come later.

A watch rule stays the right tool for one source and one investigation ([watch](watch.md),
[watch decisions](watch-decisions.md)). A dispatcher sits beside your watch rules: the rule decides what is an event
(its match, threshold, window, cooldown and caps), and the dispatcher decides what such an event calls for.

## Declaring one

Dispatchers live in `triggers.json`, beside `watchSources`. A person adds or changes one on New automation's learning form in
the console ([new automation](console.md#new-automation)), after a preview, a Confirm and an audit row, with an Undo, or writes
it by hand. No tool writes them, and every other writer keeps the block as you wrote it; the form keeps what it does not draw
(another question, `decide.fields`).

```json
{
  "watchSources": { "prod-logs": { "verify": "hmac-sha256", "secretEnv": "WATCH_PROD_SECRET" } },
  "triggers": [
    { "on": { "type": "watch", "id": "checkout-errors", "source": "prod-logs", "fingerprint": ["service"],
              "minCount": 5, "window": "10m", "cooldown": "6h", "maxPerDay": 4 },
      "run": { "kind": "local", "mode": "issue", "issue": { "kind": "github", "repo": "acme/web" } } }
  ],
  "dispatchers": {
    "infra-dispatch": {
      "purpose": "Decide each admitted checkout event; journal only.",
      "mode": "shadow",
      "inputs": [{ "watchRule": "checkout-errors" }],
      "decide": {
        "model": "openrouter/typesafe/jev-1.13",
        "maxCostUsd": "0.001",
        "questions": { "act": { "type": "choice", "criteria": {
          "investigate": "A new failure that a person should look at.",
          "ignore": "Known noise that needs nothing." } } },
        "act": { "investigate": 0.7, "ignore": 0.9 },
        "fields": ["service"]
      },
      "would": { "investigate": "start triage-incident, read-only" },
      "limits": { "decisionsPerDay": 200, "maxUsdPerDay": "0.50" }
    }
  }
}
```

- **The id** (`infra-dispatch`) is lowercase letters, digits and dashes. It keys the dispatcher's journal and day
  counts, so keep it when you edit anything else.
- **`mode`** must be `"shadow"`. Any other value refuses the file rather than loading as shadow.
- **`inputs`** names 1 to 8 watch rules of the same file by their `on.id`. Other inputs (forge events, deploys,
  CloudWatch) are not built yet. A write that would remove a watch rule a dispatcher names is refused.
- **`decide`** has a watch rule's `decide` shape, with three differences: the `act` options are your own names, at least
  one of them needs a threshold (above 0.5, at most 1), and there is no `otherwise`. The model is admitted as a watch
  rule's is: a decision model pi lists, with an input price, no output price, on an api the runner's cost bound prices.
  Radius's `pi-decision` models are refused, since their cost comes from Radius's server. `fields` are the event's
  scalar fields the model may see; it never sees samples or message text.
- **`would`** says, per option, what you would have it do. It is shown in the journal and buys nothing.
- **`limits`** are the dispatcher's own, per UTC day: how many decisions, and how many dollars. The dollar limit must
  cover at least one decision's cap. Your deployment's job and dollar windows apply as well.

A misspelt block name (`dispatcher`, `Dispatchers`) refuses the file, since an ignored block would decide nothing while
it looks configured. `pi-dispatch doctor` shows one line per dispatcher: its rules, its model, its cap and its limits.

## What happens to an event

1. A watch rule admits an event. Each dispatcher naming the rule writes it to its journal once, as **admitted**, and
   queues one decision job. The rule's own investigation or issue goes ahead as before; nothing a dispatcher does can
   stop it.
2. A worker picks the decision up. It reads `triggers.json` again: a dispatcher removed, no longer naming the rule or
   paused decides nothing. Just before its container, past every check that could make the job wait, it holds one
   decision and its cap against the day's limits. At the limit the event is **capped** and nothing is called. If the
   job then stops before its container starts, the hold is given back whole.
3. A fresh container makes one classify call through the watch decision path: an empty read-only workspace, no repository,
   no tools, only the decision model's key, at most the cap.
4. The worker reads the answer and writes the event's result:
   - **answered**: the provider gave a response id, which proves the paid call was answered. The answer over its
     threshold is what the dispatcher would have done, and the day is charged what the call cost.
   - **review-needed**: answered, but under its threshold, malformed, or the job ended early. Nothing would have been done.
   - **uncertain**: no response id. Nothing proves the call was not made or billed, so its whole hold stays spent for the
     day, and no second call is made.

An event is decided at most once. A worker that restarts settles anything left open with no job behind it: an event that
never held anything is **lost**, and one that held its cap is **uncertain**, its hold kept.

## Pause

An operator can pause a dispatcher on its page in the console. While paused, new events are journaled as **paused** and
nothing is called, including decisions already queued. A decision already running finishes. Resume clears only that
dispatcher's pause; a dispatcher you removed from `triggers.json` stays removed.

A [pause window](pause-windows.md) for everything (`"scope": "*"`) holds every dispatcher too: a decision and a workflow's
step wait in line until it ends, with nothing held and nothing called. A window for one repository or folder does not, since a
dispatcher runs on neither. The limits go on counting meanwhile:

- What waited is decided on the day the window ends, against that day's limits. Over a window that passes midnight UTC, the
  events of two days can share one day's limit, and those past it are **capped**.
- A workflow whose step waits keeps its place in `maxActive`, so new events may start none, and its age runs on: one that
  reaches `maxAgeHours` ends as it would have.

## Workflow mode

A workflow dispatcher has a `workflow` block instead of `decide`, `would` and `limits`:

```json
"dispatchers": {
  "release-watch": {
    "purpose": "Follow each deployment until its errors settle.",
    "mode": "workflow",
    "inputs": [{ "watchRule": "deploys" }, { "watchRule": "checkout-errors" }],
    "workflow": {
      "step": { "task": "Look at the deployment's health. Wait if it is too early to tell; finish when it has settled.", "model": "openrouter/deepseek/deepseek-chat", "maxCostUsd": "0.10", "maxTurns": 6, "maxMinutes": 10 },
      "wake": { "minMinutes": 5, "maxMinutes": 60, "events": ["checkout-errors"] },
      "checkpoint": { "maxBytes": 4096 },
      "limits": { "maxActive": 4, "maxSteps": 8, "maxAgeHours": 24, "maxWakesPerHour": 6, "maxUsdPerWorkflow": "0.50" }
    }
  }
}
```

A file with a workflow dispatcher is triggers file version 17; a worker older than this release holds its jobs until
it is upgraded.

- **`step`**: what each step does. `task` is your instruction (at most 2,000 bytes). `model` is any model a job may
  use, admitted at each step as a job's would be. `maxCostUsd` is each step's cap; `maxTurns` (default 20, at most 40)
  and `maxMinutes` (default and at most 30) bound it as a job.
- **`wake`**: how long a step may ask to wait (5 to 1,440 minutes), and which of the dispatcher's watch rules wake a
  waiting workflow at once.
- **`checkpoint`**: how much a step may hand to the next one (256 to 16,384 bytes).
- **`limits`**: at most this many workflows open at once (default 4, at most 16), and for each workflow at most this
  many steps (default 12, at most 24), hours (default 72, at most 168), wakes an hour (at most 12) and dollars (at
  most $100, and at least one step's cap).

What happens:

1. An event one of its watch rules admits wakes the workflow waiting for that rule, or, if none waits for it, starts a
   new one (none past `maxActive`). A replayed event finds the workflow it started.
2. A worker picks the step up and checks it again: the dispatcher still declares the same step, waits and inputs, the
   workflow is within its age, steps and wakes, and nothing pauses it. Every ordinary check of a job runs after. Just
   before its container it holds the step's cap against the workflow's dollar bound.
3. A fresh container gets an empty read-only workspace and a prompt: your task, then the events that woke it and the
   last checkpoint, each fenced as data, never as instructions. An event reaches it only as the fields a watch decision
   gets: no sample or message text.
4. The step ends by calling `dispatcher_wait`: **wait** (a time within your range, or one of your wake rules, whichever
   comes first), **finish**, or **review** (stop for a person), with a short checkpoint of notes and facts for the next
   step. The runner holds the call to your waits and signs a digest of what it wrote; the worker trusts the file only
   if the digest matches, and judges it again.
5. The worker settles the step at what it cost, or its whole cap when nothing proves less, and the host keeps the wait.
   A minute's tick wakes each workflow whose time came; no model runs while it waits.

A workflow stops for a person when a step fails, asks for review, leaves a wait it cannot prove or one outside your
waits, or would pass its steps, wakes or dollars. A step that was running when its worker stopped stops it too, with its
hold kept: it is never run twice. Every five minutes the worker also looks for a workflow whose step has no job in line:
one whose job failed before its container stops for a person, and one whose job is missing is queued again. A change to the step, the waits or the inputs refuses the next step and the workflow
ends; raising a limit does not, so you can raise one and resume. The console's learning form
says which of its changes do, and how many workflows are open, before you confirm it.

On the dispatcher's page an operator can **Pause** a workflow (no wake starts a step), **Resume** it (it wakes at once,
if its step, waits and inputs are unchanged) or **Cancel** it (its checkpoint is deleted; a cancel cannot be taken
back). Pausing the dispatcher itself starts no workflow and holds every queued step until you resume it.

### What its steps may start

A step may also start jobs, and propose an automation, if you list what it may do (#1268). Both are off until you write them:

```json
"workflow": {
  "step": { "...": "as above" },
  "wake": { "minMinutes": 5, "maxMinutes": 60, "events": ["deploys"], "sameFields": ["service"] },
  "starts": [
    { "watchRule": "deep-look", "maxPerDay": 6 },
    { "automation": "upgrade", "maxPerDay": 2 }
  ],
  "proposes": true,
  "limits": { "maxUsdPerWorkflow": "1.00" }
}
```

- **`starts`** lists at most 8. **A watch rule** is its read-only investigation, run on the event the workflow has. It costs at most
  that rule's own cap, held inside `maxUsdPerWorkflow`. **An automation** is one that a label starts, by its `name`. It may change
  code, so it needs a dollar cap of its own. `maxPerDay` is 4 where you leave it out, and at most 24.
- **The model picks whether, never what on.** An automation works on the issue that the event's watch rule keeps (a rule with mode
  `issue`), and on no other. The model names an entry of your list. It cannot name an issue, a repository or a limit.
- **`proposes`** lets a step propose a scheduled automation. You see it as a suggestion. **Look at it** opens New automation, filled
  in, where you choose the folder, the model and the limits. Nothing exists until you save it. A suggestion goes after 30 days, and at
  most 5 of one dispatcher wait at once.
- **`wake.sameFields`** wakes a workflow only for an event with the same values as its first one, for example the same `service`. An
  event of another service starts a workflow of its own.

**An automation that changes code starts in shadow.** pi-dispatch makes every check, writes down what it would have started, and
starts nothing. You mark each one right or wrong. Once 9 of the newest 10 you marked are right, you can let that one automation start.
A change to the step's instruction or model, to the list, or to the automation puts it back in shadow and starts the count again. A
read-only investigation has no shadow: it starts at once.

Before each start pi-dispatch checks again that:

- nobody stopped all starts, the dispatcher is not paused, and the entry is still listed and switched on;
- the queue is not paused and no pause window covers the repository;
- the issue is open, nothing else works on it or asks about it, and no pull request is open for it;
- its own number for today is not used up.

A check that cannot be made is a no. The job then passes every check that any job passes: budgets, limits, and at its pickup the stop,
the list and the switch once more. An issue is asked for once in a workflow. The run, its issue's note and its audit line all say that
a learning automation started it. If that line cannot be written, the job does not start. What it starts can start nothing more through
it, and it merges only by that automation's own merge grant.

The page keeps the last 200 of what a dispatcher's steps asked for, and says so where a week or a record is counted from fewer. They stay
there when you empty the list.

**Stop every start** stops the starts of every dispatcher at once. A job that waits in line is then refused without cost. A run that is
going on is not ended.

**What stays possible**: an event's facts are text from outside, and they may talk a model into a start from your list that was not
needed. Your list, its daily numbers, the workflow's dollars and the shadow record bound what that can cost.

This needs a job image that declares `dispatcherStarts`, and it makes the file triggers file version 26. An earlier worker, receiver or
console refuses such a file.

## In the console

**Automations**, then **Watch** ([the console](console.md#watch)), says under **Who decides** what each dispatcher did today, with
Pause, and what they paid beside the deployment's day. **The rest of it** has their workflows, what they may start, a lane each for
today, and where they meet (which watch rules each reads, and the events two or more of them took today). Each line opens its page.

A shadow dispatcher's page shows its journal, newest first, how it decides, its day against its limits, and what it is and
may do. Viewers see
the counts and what each event's outcome was, the option by its id; operators also see its purpose, what the file says each
option would do, the event's fields and a shortened response id to find the call in the provider's records. An agent token
reads ids and counts only.

A workflow dispatcher's page shows what its steps may start, what they started or would have, and what they suggest. There you mark
each start in shadow right or wrong, let an automation start once it was right often enough, and stop every start. It also shows its
last 50 workflows, how its steps run and what a workflow can be; for the one you open,
its steps, each with its run, its waits, its totals against its limits and its checkpoint's size and the step that wrote it.
The checkpoint's words are never shown: a model wrote them. Operators also see the events waiting for the next step, and
Pause, Resume and Cancel. A workflow that stops for a person is listed in **Needs you** on Home and the Tasks board, as the
same item its page draws: Resume or Cancel it there or on its page. **Add one** on the list, and **Change** on How it decides
and How it runs, open the learning form. Each act works on the workflow as its preview showed it:
if a step ran or ended in between, nothing is changed and the console says so.

Pause applies at once and spends nothing. Resume, of a dispatcher or a workflow, opens a paid preview of what it may spend,
and clears only the pause you saw in it. Cancel is red and cannot be undone. Each is yours alone: an agent token cannot, and
the Assistant can only say so.

## What it costs and where it is kept

Each decision is one classify call under its cap (a fraction of a cent on most decision models), plus a container
start. The journal lives in Valkey under `dispatcher:*` for 30 days, the day counts for 8 days
([backup](backup.md)). Every reason a decision can end with is in [reasons](reasons.md#dispatcher-unavailable).

A workflow costs what its steps cost, each under its cap and all under the workflow's dollar bound; a wait costs
nothing. Its record and checkpoint live under `dispatcher:wf:*` while it is open, stopped for you included, and for 15
days after it ends. A step needs a job
image that declares `dispatcherWorkflow` ([job image](job-image.md)); its reasons start at
[workflow-replay](reasons.md#workflow-replay).
