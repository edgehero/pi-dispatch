# Run reasons

Every run ends with an outcome, and every run that did not simply complete also names a reason. The reason is a
fixed word, such as `scope-cap` or `oom-killed`. This page says what each one means and what to do about it.

The worker keeps one short explanation and one next step per reason in `worker/src/reason-catalog.mjs`, for the
console and the `/dispatch` panel to show beside a link to the entry here. Where the worker posts a fixed comment on
the issue for a reason, that comment is the explanation, word for word, so the issue and the explanation never
disagree. A forge job refused before anything was spent whose refusal has no comment of its own gets the explanation
here as its comment (issue #969), so the item always says why nothing started.

## How to read a reason

The run record's `outcome` says how the run ended:

- `policy`: the worker refused the job, or stopped it on purpose. It is never retried, because a retry would meet the
  same answer. Most refusals happen before anything is spent; the entry says when that is not so.
- `failed`: something in the infrastructure went wrong. The queue retried it, and the record is the last attempt.
- `completed`: the run finished. Completed runs may carry `awaiting-input` or `awaiting-approval` while waiting for a person.
  A completed run's page and row can also read "Completed, without its flow" or "Completed, with a failed extension".
  Those are not reasons: the outcome stays `completed`, and [console.md](console.md#what-a-run-loaded) says what to do.

A record may also carry `why`, a second fixed word with more detail (for example `overlay-link` beside
`model-unknown`). Some records carry nested reasons as well: why a conversation did not continue, why a run was not
armed for recovery, or why a portfolio plan did not apply. Those are at the end of this page.

A reason this page does not list comes from a newer worker than the one that wrote these docs. The console then shows
the word as it is.

A failed record written by an older worker may name no reason, or may keep an error's own words where a reason belongs
(a container exit or a forge call that failed, before `container-infra-exit`, `container-exit-unknown` and
`worker-error` existed): the worker that ran it predates the reasons for infrastructure exits. The console's runs list
and the `/dispatch` panel (its list, its run detail and the REASON column of `/dispatch runs`) show those words to no
one: they read such a record as having no reason, and the runs list says "No reason was recorded". The console's run
page still shows the reason as it was recorded.

## Which reasons are faults

A **fault** is an end that says something the run needed was broken, so that the next job that needs it would end the same way. Three
of them in a row, of two tasks or more, are treated as one fault. A failed test, a limit, a question, a cancel, a refusal by a rule and
a job that ran out of memory are never one, and neither is a reason that is not in this table. A run whose AI provider refused one
request as too long (`container-infra-exit` with `context-overflow`) is not one either.

| Cause | What may be broken | Reasons |
|---|---|---|
| `runtime` | the container runtime of a machine, or what the image or the automation asks of it | `container-never-started`, `container-exit-unknown`, `container-detached`, `podman-service-restart-hold-expired`, `recovery-cap`, `recovery-checkpoint-absent`, `recovery-unsafe-extensions`, `recovery-failed` |
| `network` | the network of a machine | `egress-proxy-missing`, `egress-proxy-stopped`, `netns-keeper-not-holding`, `netns-keeper-crash-loop` |
| `image` | the job image on a machine | `job-image-missing` |
| `provider` | an AI provider, or the plan or key that pays for it | `container-infra-exit`, `provider-auth-refused`, `provider-unconfigured`, `credential-expired`, `subscription-usage-unread`, `auth-reauth-required`, `auth-refresh-uncertain`, `auth-store-unavailable`, `auth-usage-unavailable`, `auth-snapshot-too-short`, `auth-adapter-unavailable`, `agent-signed-out` |
| `secrets` | the source of a secret, on a machine, or what one automation asks of it | `secret-unresolved`, `secret-resolver-unreachable` |
| `forge` | a forge | none of its own, only where the worker knows it |
| `setup` | the setup of a machine, for what one automation asks for; a broken settings file and a container runtime that may not be used, for every job there | `config-refused`, `model-relay-refused`, `settings-overlay-invalid`, `backend-unblessed`, `backend-floor-unobserved`, `job-user-unmappable`, `podman-conf-widens-job`, `egress-lists-unenforced`, `egress-helper-outdated`, `private-endpoint-unknown`, `private-endpoint-proxy-outdated`, `openshell-gateway-not-local`, `openshell-global-policy`, `openshell-landlock-missing`, `openshell-gateway-untested`, `openshell-bind-mounts-disabled`, `openshell-ptrace-scope-unprotected`, `openshell-ptrace-scope-too-strict`, `secret-profile-unknown`, `secret-profile-ambiguous`, `secret-bundle-profile-unknown`, `secret-bundle-profile-ambiguous`, `sessions-dir-unset`, `recover-store-unset`, `skills-dir-missing`, `skills-dir-unreadable`, `mcp-config-invalid`, `mcp-server-unknown`, `mcp-sign-in-needed`, `mcp-sign-in-ended`, `mcp-sign-in-changed`, `mcp-sign-in-unconfirmed`, `mcp-unavailable`, `mcp-command-missing`, `job-image-forge-unsupported`, `job-image-replicas-unsupported`, `job-image-commands-unsupported`, `job-image-command-source-unsupported`, `job-image-exclude-tools-unsupported`, `job-image-load-exclusions-unsupported`, `job-image-model-policy-unsupported`, `job-image-model-failover-unsupported`, `job-image-model-roles-unsupported`, `job-image-merge-policy-unsupported`, `job-image-subscription-auth-unsupported`, `job-image-subscription-roles-unsupported`, `job-image-subscription-allowance-unsupported`, `job-image-cost-cap-unsupported`, `job-image-any-uid-unsupported`, `job-image-mcp-unsupported`, `job-image-mcp-sign-in-unsupported`, `job-image-forge-mcp-unsupported`, `job-image-notes-unsupported`, `job-image-view-propose-unsupported`, `job-image-await-input-unsupported`, `job-image-questions-unsupported`, `job-image-approval-gates-unsupported`, `job-image-approval-auth-unsupported`, `job-image-model-relay-unsupported`, `job-image-progress-unsupported`, `job-image-recover-unsupported`, `job-image-secret-files-unsupported`, `job-image-steer-unsupported`, `job-image-main-check-unsupported`, `job-image-run-thinking-level-unsupported`, `job-image-sandbox-layout-unsupported`, `job-image-observable-runner-unsupported`, `agent-trial-failed` |
| `unknown` | something the worker has no word for | `worker-error` |

Where the worker knows more, the cause is a more exact one: a `worker-error` of a forge that did not answer is `forge`.

## What happens when several runs stop for one fault

When a network, a provider, a job image or a machine breaks, every job that needs it would stop, one after another. After three in a row
the worker treats that as **one fault**:

1. **Jobs that would hit it wait.** Only those that use everything the stopped runs had in common, such as one machine, one key or one login of a plan: a job
   without secrets never waits for a secret. They
   cost nothing while they wait, and take no slot. Another machine can take them where the fault is one machine's own, and a
   [model pool](model-failover.md) draws a model that the fault does not touch.
2. **You are asked once.** `PI_ON_FAILURE` runs once, `PI_ON_NEEDS_PERSON` once with `fault`, and the console shows one request.
3. **One job tries**, after half an hour and then every hour. First `pi-dispatch doctor` looks on that machine. If it finds what is broken, no
   job is started for nothing in the first day. A try is one run, also where the job has attempts left.
4. **Everything goes on by itself** when a run gets through, the oldest first. The runs that were stopped go again too, and need no new
   label, unless the same work was started again in the meantime: the same request to the same automation, on the same task. A run that had begun is told that an earlier one was cut off, and to look at its branch and pull request first.

A stopped task's issue gets one comment that says it waits, and the comment changes when the task goes on. A fault that nothing has
waited for in a day, since its tasks were cancelled or their automation was changed, closes by itself.

**A schedule runs once after the fault**, and not once for each time it missed.

**What does not go again by itself**: a run you already started again, a [recovery](durable-runs.md), a run that an answer started, and one that
somebody approved. Each ends as failed, and you start it again if you want it. The last two wait in line as any job does, and are not used for a
try while another job waits.

| Setting in `.env` | What it does | If you leave it out |
|---|---|---|
| `PI_FAULT_RUNS` | how many stopped runs in a row are one fault; `0` switches all of this off | `3` |
| `PI_FAULT_FIRST_TRY_MINUTES` | how long until one job tries | `30` |
| `PI_FAULT_TRY_EVERY_MINUTES` | how long between tries; from the second day on at least six hours | `60` |

**What a try costs**: one real run each time, under the job's own limits. That is at most 24 in the first day, and 4 a day after it.

## Stopped while running

### worker-abort

The worker ended the run before it finished because the worker was shutting down. Partial work may exist, and the
run is not retried.

What to do: check the worker log for the shutdown. Run the job again if its work is still wanted.

### idle

Too little happened in the run for its idle limit: no reply from the AI, no output from a tool, and no work in the
container (CPU or network) that the AI might have been waiting on, or [too little of it](job-limits.md#what-is-enough-in-the-background),
as a browser that was left running gives. A command waiting for input that never comes, or a
long silent sleep with nothing behind it, ends this way. Partial work may exist, and the run is not retried. Where the run
had not begun to work when it was stopped (its container hung while it was still starting), the comment says that instead.
When the container's runtime did not answer the stop either, such a run is [never started](#container-never-started) and is
tried again.

What to do: look on the run's page for [what it was waiting on](job-limits.md#what-a-stopped-run-was-waiting-on), or in its job log where an
older job image did not say. A named pipe with nothing at its other end, a prompt and a lock
do not end by themselves: have the flow avoid them.
If a command really needs longer in silence, raise the
trigger's `run.idleTimeoutMinutes` or the deployment's `PI_JOB_IDLE_MINUTES`, or make the command print as it goes
([job-limits.md](job-limits.md)).

### stalled

The AI took no step for an explicitly configured stall limit, although the container stayed busy. The stall limit is
off by default. When enabled, it can end a command that never finishes, such as a test in a loop or a server started
in the foreground, but also a long build. Partial work may exist, and the run is not retried.

What to do: look on the run's page for [the programs that were still at work](job-limits.md#what-a-stopped-run-was-waiting-on), or in its job
log where an older job image did not say. If the work really needs longer without a step, raise
`run.stallTimeoutMinutes` or `PI_JOB_STALL_MINUTES` ([job-limits.md](job-limits.md)).

### credential-expired

A credential the run uses (a GitHub App token, or a subscription sign-in's deadline) could not be renewed before it
ran out, so the run was stopped before its calls started failing. Partial work may exist, and the run is not retried.

What to do: read the worker log's `credential_renew_failed` lines. For a GitHub App, check that the worker can still
mint tokens (`pi-dispatch doctor`). For a subscription, sign in to it again on its owner host. Then run the job again
([job-limits.md](job-limits.md#credentials-that-expire-while-a-job-runs)).

### max-minutes

The run reached its time limit: a ceiling the trigger (`run.maxMinutes`) or the deployment (`PI_JOB_MAX_MINUTES`) set,
or the 30-minute limit a job keeps when nothing else can bound it (an image without the `idleWatch` capability, or a
credential that expires while it runs). The run record's `limits` says which. Partial work may exist, and the run is
not retried. A job with a ceiling was told once, at 70% of it, to report and, if its flow pushes, to push
(`tokens.timeWarned` is 1 when that message was queued); a job that crosses 70% and the ceiling within one step gets
no warning, and the 30-minute limit has none.

What to do: raise the ceiling if the work needs longer. For the 30-minute limit, rebuild a derived job image on a
current base ([job-limits.md](job-limits.md)).

### operator-cancel

An operator cancelled the run (`pi-dispatch cancel`, the panel or the console). If it had started, partial work may
exist. If it was cancelled while it waited to start, nothing was spent.

What to do: nothing to fix. Run the job again if its work is still wanted.

### runner-policy

The run ended inside the container before it finished: it used up its turn or token budget, or the runner refused its
configuration. The model was called, so the run cost money. A job was told once, at 70% of its turn limit, to report
and, if its flow pushes, to push (`tokens.turnsWarned` is 1 when that message was queued).

What to do: read the job log for the budget it reached or the refusal, and adjust the trigger. See
[notifications.md](notifications.md).

### provider-auth-refused

The AI provider refused the worker's credentials. Either the key is wrong or revoked, or it may not use this model or
route. One kind of refusal is not counted here: OpenRouter's 403 for a used-up workspace budget or a key past its limit,
told apart by the sentence that begins OpenRouter's message ("Workspace monthly budget of $50.00 exceeded.", "Key limit
exceeded"), is a used-up quota ([container-infra-exit](#container-infra-exit)). Any other provider's or gateway's
spending-limit refusal is read as before: one shaped like a refused credential is still counted here. The run
record's `providerMessage` holds what the provider said, with the job's secrets taken out, so you can tell which it was.

What to do: read the record's `providerMessage`, check the provider key on the worker and what it is allowed to use,
then run the job again. See [notifications.md](notifications.md).

### provider-stop-refusal

The provider refused the request. This covers Anthropic's explicit `refusal` stop and a direct
OpenAI Responses policy denial recognized by the job image. The job had already run and spent. A retry would most likely meet the
same refusal, so the worker does not retry it, and no other model is tried in its place. The provider's explanation is
kept out of the job log, the run record and the comment, and a run that stops this way saves no session to resume.
The same stop from another provider, a gateway included, is not read as this one.

What to do: review the provider decision and any work already performed before deciding whether to proceed. See
[notifications.md](notifications.md).

### model-relay-refused

The [model relay](model-relay.md) on the worker's machine would not pass on one of the run's AI calls: it no longer knew the job's token, or
the call was for a model or an address it does not serve. No provider was asked, so the provider's key is not the cause. The run's page and
its record (`relay.refused`) say which refusals there were, and the job log's exit line has the relay's own sentence. A call refused because
of the run's cost limit is a [cost-cap](#cost-cap) stop.

What to do: run `pi-dispatch doctor` on the worker. If a job needs a call that the relay does not serve, opt its project out in its Settings
or set the machine's relay to off, and run the job again.

### cost-cap

The next AI call could have taken the run past its cost limit, so the runner did not make it. A call that is held back
only by other calls still running, in the job or in its pi child processes (a role's tasks), waits for them first. What
the job and its children already spent counts as spent. The record's `why` says which rule refused:

- `unboundable`: the call's cost could not be bounded;
- `over-cap`: the call's most would have passed the cap, and waiting could not help: what was already spent left no
  room even once the calls still running finished, it waited 15 minutes with no call finishing, or it was a call that
  cannot wait (one made inside another call) and the calls still running left no room;
- `final-payload`: the request as finally built for the provider would have passed the cap, the same way;
- `external`: the spend of the job's subprocesses could not be read;
- `turn`: a call that cannot wait fitted the cap, but it was not its turn, below.

`turn` is rare. A call made inside another call, such as a provider that forwards to another model, cannot wait. While a
call in another process of the same job waits, every new call takes its turn, one process at a time, and such a call
that comes when it is not its process's turn is refused, because taking the room the waiting call is about to take
could pass the cap. Before calls could wait, the waiting call would have been refused instead. Raising `maxCostUsd` does
not help this stop.

The record holds the numbers the refusal judged, beside `why`: `costRefusal`, what had been charged, what other calls
still held, what the rest of the job had spent and held, and the most the refused call could cost. A refusal inside a
pi child process (a role's task) that stopped the job is recorded with the child's rule and numbers. For `over-cap` and
`final-payload` they add up to more than the cap, except for a call refused after waiting 15 minutes with no call
finishing, whose numbers can fit: raising the cap does not help that stop, so look in the job log for a call that hung.
There are none for `unboundable`, `external`, a final request that could not be bounded or whose reading of the job's
other processes failed, or an older image ([what the cap charges](costs.md#what-the-cap-charges)). Its `tokens` say
what the cap charged in all (`costChargedMicros`) and how much of that was above pi's own price (`costLiftedMicros`),
which is why a run can stop at its cap while its cost reads far less. A job past 70% of its cap was told once to report
and, if its flow pushes, to push (`tokens.costWarned` is 1 when that message was queued); a job whose spend goes from
under 70% to a refusal within one step gets no warning.

What to do: raise the trigger's `run.maxCostUsd`, or the deployment's `PI_MAX_COST_USD`, if the work needs more. For
`turn`, run the forwarding provider's work outside parallel role tasks, or give the job enough room that no call has to
wait. See [costs.md](costs.md#parallel-calls).

### model-not-allowed

A model this job would call is not on its list of allowed models, or the run tried to change an AI request in a way it
does not allow, so the call was not made. This happens in two places. Before the job starts, the worker refuses a job
whose main model is not on its list, or one of whose listed models declares a fallback that is not listed
(`why: fallback-unlisted`); nothing is spent. During the run, the runner refuses a call to a model off the list, or a
request changed in a way the list does not allow.

This includes any `pi` subprocess or Node process the job starts that calls a model through pi, such as a repository's
own tests driving a session with pi's `faux` provider or a registered stand-in provider. The runner's child watch judges
every child's reported model against the job's list and stops the job when one is off it, even when that test provider
makes no network call and spends nothing: a provider name reported by a child cannot be exempted without opening the
list.

What to do: check the trigger's `run.models` and the deployment's `PI_ALLOWED_MODELS`, and list every model the job
may call, fallbacks included, or check the job log for a refused request. If the job stopped while running the
repository's tests, leave tests that call models through pi out of the job's test command and run them in CI instead.
See [triggers.md](triggers.md).

### subscription-allowance

The run reached its allowance for subscription AI calls, or could no longer count against it, so the runner did not make
its next subscription call. The allowance is the
trigger's `run.maxSubscriptionUsd`: the list price of the run's calls on a subscription with no paid extra usage, which
bill nothing per call and so leave the cost limit. It is checked between calls against what those calls settled at, with
nothing held for calls in flight, so the calls already running when it was reached still finished and counted: the
run's notional cost (`tokens.costNotional` in the record, `tokens.allowanceMicros` beside it) can be above the
allowance. A subscription call whose cost could not be read (no cost at all, not a number, or negative) stops the run
this way too, at the next subscription call, whatever the total, because the total is then known to be short. Calls that
can be billed are never counted against it; the cost limit judges them as before.

To tell the two apart, compare the record's `tokens.costNotional` with `tokens.allowanceMicros` (micro-dollars, so
divide by 1,000,000): a notional cost at or above the allowance means it was reached; one below it means a call's cost
could not be read.

What to do: when the allowance was reached, raise the trigger's `run.maxSubscriptionUsd` if the work needs more
subscription calls, then run the job again. When a cost could not be read, raising it does not help: check the job log
for the model whose answer carried no usable cost (a provider or extension that reports no usage, or a model missing
from pi's catalog and the overlay `models.json`), fix or replace that model, then run the job again. See
[subscription authentication](subscription-auth.md) and [costs.md](costs.md).

### cost-cap-unenforceable

The run has a cost limit, and the job image could not enforce it before each AI call. So nothing was sent to the
provider. A trigger's subscription allowance (`run.maxSubscriptionUsd`) the job image cannot apply before each call is
refused with this reason too.

What to do: update the job image to a release that enforces cost limits. See [job-image.md](job-image.md).

### model-policy-unenforceable

The run is limited to certain models, and the job image could not enforce that before each AI call. So nothing was sent
to the provider.

What to do: update the job image to a release that enforces model lists. See [job-image.md](job-image.md).

### oom-killed

The job's container ran out of memory and the kernel killed it. The same size would fail the same way, so it is not
retried. The worker only says this when the job's own memory peak reached its limit; a kill by the host's own
out of memory killer is retried instead.

What to do: raise the job memory size, the project's or [the trigger's own](triggers.md#its-own-job-size), or make the job use less memory. See [sizing.md](sizing.md).

### awaiting-input

The run asked a question and stopped to wait for the answer. This is a completed run: its work so far is saved, and
the next run continues from there. If a reply arrived while it was stopping, that reply was taken as the answer and the
run continues on its own. A run that asked for a [To do](questions.md#a-to-do) ends this way too: a person does it and
reports it, and no reply on the issue is taken for that.

What to do: if no reply was taken yet, answer the question. Reply on the issue or pull request (on a pull request, start the
reply with the comment phrase), or answer from the console. A To do is reported on its task's page in the console, or
with `pi-dispatch chat` and the address of its issue. See [sessions.md](sessions.md).

### not-parked

A reply reached the worker as the answer to a waiting run, but no run on that issue was waiting. The worker checks the
saved session, not the label, so a label set by hand starts nothing. Nothing was spent, and the stale label was
removed. A run that waits on a [To do](questions.md#a-to-do) waits for a person's report and for no reply, so an answer an
older console sends it ends here too, and the To do stays open.

What to do: nothing to fix. Report a To do on its task's page in the console, or with `pi-dispatch chat`. See
[sessions.md](sessions.md).

### question-answered

A reply answered a question a skill asked in fresh mode (a trigger with `run.awaitInput` and no `run.resume`). The
answer was saved, and a new run of the flow that asked was queued with the question and the answer. This run started no
container and spent nothing. The job that carries a person's report of a [To do](questions.md#a-to-do), in either mode, ends
this way as well: nobody replied, and the comment on the issue says who reported it.

What to do: nothing to fix. Open the question on the run page to follow the new run. See [questions.md](questions.md).

### main-answered

A person answered the [question about main](merge-grant.md#when-main-stops-working) (issue #1581), and the worker did what they chose: it opened a pull request that takes
a merge out, or it let the merges go on. No run was needed and nothing was spent.

What to do: nothing to fix. The task names what was done.

### main-check-not-needed

A [test of main](triggers.md#after-a-merge) (issue #1581) was no longer asked for when its turn came: a newer test took its place, or its automation
changed or is off. No container started and nothing was spent.

What to do: nothing to fix.

### question-already-answered

An answer raced another one for the same question and came second (two answers taken at the same moment), or a console
answer came from a page drawn before the question was answered, so it was not taken. The first answer stands. Nothing
was started and nothing was spent. A forge reply written after the question was answered is not refused: it runs as the
ordinary comment job it is.

What to do: nothing to fix. The run page of the question says which run the first answer started. See
[questions.md](questions.md).

### council-overruled

Somebody answered `/approve`, `/decline` or `/choose <key>` on an item whose request the project's
[council](council.md#let-it-decide) had settled, and chose otherwise. It counts against the council. The run the council let go
on is stopped, or taken out of line if it had not started. Where no worker confirmed the stop, the reply says so, and the run is told
again every minute until it has ended. No run starts for the answer itself.

What to do: nothing to fix. If the work is still wanted another way, ask for it on the item, or run its automation again.

### council-decided

The same, with the choice the council had made. Nothing starts again.

What to do: nothing to fix. The council's comment on the item names the run.

### council-word-late

The same kind of answer, where by the time a worker read it something else had been asked on the item, or what the council settled was
no longer kept. An answer is for what stood there when it was written, so it answers nothing and starts no run. Several of them start
none either.

What to do: look at the item. Where something waits for you there now, answer that.

### council-uncapped

The project's [council](council.md#let-it-decide) had let this run go on, and the worker that took it has no dollar cap for it:
neither the trigger's `run.maxCostUsd` nor that host's own `PI_MAX_COST_USD`. Nothing started and nothing was spent. The question is
open again and waits for a person.

What to do: answer the question on the item or in Needs you. Then set `run.maxCostUsd` on the trigger, or `PI_MAX_COST_USD` on every
host.

### question-superseded

An answer, or the new run an answer started, belongs to a question that was asked again, replaced by a newer one,
withdrawn, ended by a cancel of that run, or closed since, so that answer was not used. Nothing was started and nothing was spent.

What to do: answer the question as it stands now, on the item or from the console's Needs you. See
[questions.md](questions.md).

### question-policy-changed

The trigger that asked a question changed (its flow, its forge, its mode) or is gone, so the question was withdrawn
before its answer could start a run. Nothing was started and nothing was spent. A trigger that is only
[switched off](triggers.md#a-name-and-switching-one-off) did not change: its questions stay open.

What to do: review the trigger. If the question still matters, the flow asks it again under the current trigger. See
[questions.md](questions.md).

### question-state-unavailable

The worker could not save or read the question's record in Valkey, or the record a reply names is gone. A run that
asked keeps its spend and says so here instead of showing a question nobody can answer.

What to do: check that Valkey answers and that every worker and the console run the same release, then let the flow ask
again. See [questions.md](questions.md).

## Budgets and caps

### over-budget

The deployment's cap on how many jobs may start in a day, week or month was already reached. The refused attempt still
counts in its window.

What to do: wait for the window to roll over, or raise the cap with `/dispatch set` if it is too low. See
[costs.md](costs.md).

### soft-hold

The jobs started in a window are inside the soft hold band just below its cap, so new starts are paused.

What to do: wait for the window to roll over, or raise the cap or narrow the hold band. See
[insights.md](insights.md).

### daily-token-cap

The tokens spent today had already reached the daily token cap. Token spend is only known after a run, so this cap
stops the next job, not the one that crossed it.

What to do: wait for the next day (UTC), or raise the daily token cap.

### dollar-cap

A dollar budget had no room left for this run's cost limit, or is smaller than the limit. The budget can be the
deployment's, a repository's or folder's, a project's, or a model's. Nothing was spent.

What to do: wait for the window to roll over, or raise that budget or lower the run's cost limit. See
[costs.md](costs.md) and [scoped-limits.md](scoped-limits.md).

### allocation-cap

The project's share of the budget split had no room left for this run's cost limit, or is smaller than it. The split
divides the envelope between projects, so raising a budget does not change it. Nothing was spent.

What to do: wait for the window to roll over, or for the next priorities plan. See [allocation.md](allocation.md).

### envelope-mismatch

This worker's budget envelope is missing, or it differs from the one the current budget split was made for. Judging a
split against the wrong envelope would be wrong both ways, so the job was refused. Nothing was spent.

What to do: run `pi-dispatch doctor` on each worker and make their envelopes agree, or turn delegated allocation off on
all of them. See [allocation.md](allocation.md).

### portfolio-no-envelope

A portfolio job writes a priorities plan, and this worker has no envelope that would let it apply one. The job would
have paid to write a plan that is then refused, so it was not run.

What to do: install the envelope with delegation on and `portfolio-job` among its writers, or remove the portfolio flag
from the trigger. See [portfolio-manager.md](portfolio-manager.md).

### roadmap-no-project

A roadmap job's project is no longer in projects.json. Nothing was spent.

What to do: put the project back, or point the trigger's `run.roadmap` at a project that is there. See
[roadmaps.md](roadmaps.md).

### roadmap-off

A roadmap job's project has its roadmap off in projects.json. Nothing was spent.

What to do: turn the project's roadmap on (`mode` advise, keep or drive), or remove the trigger. See
[roadmaps.md](roadmaps.md).

### roadmap-command-not-allowed

A roadmap job runs a command, and its project does not name that command as `roadmap.command` in projects.json. Nothing was
spent.

What to do: name the command there, or have the trigger run a flow. See
[roadmaps.md](roadmaps.md#a-command-that-writes-it).

### roadmap-snapshot-oversize

The snapshot a roadmap job reads (the project's open items and their links) was larger than a job may carry. Nothing
was spent.

What to do: keep fewer repositories in the project, or close items that are done. See [roadmaps.md](roadmaps.md).

### portfolio-snapshot-oversize

The snapshot a portfolio job reads (the projects, their spend and their runs) was larger than a job may carry, even
without each project's roadmap and item cost, which are left out first. Nothing was spent.

What to do: govern fewer projects or members in the envelope. See [allocation.md](allocation.md).

### scope-cap

A repository's or folder's run cap for the window was already reached. The refused attempt still counts. Nothing was
spent.

What to do: wait for the window to roll over, or raise that row in `scoped-limits.json`. See
[scoped-limits.md](scoped-limits.md).

### project-cap

A project's run cap for the window was already reached. Nothing was spent.

What to do: wait for the window to roll over, or raise the project's row in `scoped-limits.json`. See
[projects.md](projects.md).

### job-size-exceeds-host

The job's size is larger than the worker host's whole job budget, so it could never start there. Nothing was spent.
The record names both sizes; the issue comment names neither.

What to do: lower the job size, the project's or [the trigger's own](triggers.md#its-own-job-size), or raise the host budget.
`pi-dispatch doctor` shows them. See
[sizing.md](sizing.md).

### job-size-exceeds-share

The job's size is larger than the part of the host's job budget its project may use. Nothing was spent.

What to do: lower the job size, the project's or [the trigger's own](triggers.md#its-own-job-size), or raise the project's host share. See [sizing.md](sizing.md).

## Triggers and waits

### once-already-spent

The trigger is a one shot trigger, and an earlier run already spent it. A later close of the same issue does not start
another run. Nothing was spent.

What to do: delete `on.disarmed` from the trigger entry to arm it again. See [triggers.md](triggers.md).

### automation-off

The automation is [switched off](triggers.md#a-name-and-switching-one-off), so nothing new starts it. Three things end
here. A comment with its trigger's phrase where nothing waits for one: no run takes comments, no question or approval is
open, and no session waits that the trigger may resume (`"resume": true`) and still can. Where a [To
do](questions.md#a-to-do) is open on the item, the reply says too that it is still open: a comment does not report it,
and switching off did not end it. A start a receiver or poller queued more than ten seconds after the switch: one of an
earlier release does not read the key, refuses the triggers file and goes on by the rules it had, and one of another
machine goes by a file that has it on. And a schedule's run that came due after the switch, while [another machine's
file](multi-host.md#switching-a-trigger-off-on-one-machine) keeps the schedule in place. A one-shot stays armed. Nothing
was spent.

What to do: switch the automation on to start runs of it. Where a label or another event still queues its jobs, upgrade and
restart the receiver or poller that does. Where a schedule or another machine does, switch it off in each machine's file.

### health-target-met

The schedule only runs [while a health target is off](triggers.md#only-while-a-health-target-is-off), and the target was met
when its hour came. No container was started, no model was called and nothing was spent. A target whose state is not known
never ends a run: it counts as off.

What to do: nothing. To run it all the same, press **Run now** on the automation. To run it every time, take the condition
out of the automation.

### automation-gone

The automation that asked for this run was deleted from `triggers.json` while the job waited, so nothing was started.
Nothing was spent. A job remembers the automation that queued it, also when its row moved. An automation that was only
edited, or switched off, does not end the jobs it queued before: they go on with the settings they were queued with.

The file does not always say which of the two it was:

- A deleted automation that leaves a look-alike in the file counts as edited, so its job goes on.
- So does one without a name, if another one for the same kind of event was written in its place in the same edit.
- One without a name counts as deleted if both what starts it and what it runs were rewritten, and another automation in the file changed too.

A [name](triggers.md#a-name-and-switching-one-off) prevents the last two.

What to do: nothing, if you deleted it on purpose. To have the work done, add the automation again, or start the run from
another one.

### duplicate-request

The same request (the same flow on the same issue or pull request) reached an earlier job less than 10 minutes before,
and that job had already ended, so no job was started. Requests for one flow on one item are joined for 10 minutes from
the first one, also when its job has finished. The item got a comment naming the earlier job and when the 10 minutes
end. Nothing was spent.

What to do: ask again after the time the comment names, or re-run the earlier job from the console. See
[when another event starts a job](triggers.md#when-another-event-starts-a-job).

### trigger-skew

The trigger sets a field (such as `run.models` or `run.maxCostUsd`) that the job reached the worker without. Run anyway,
it would have ignored that field. Either the trigger changed after the job was queued, or a service in the deployment
is older than the field, or still reads an older copy of the triggers file.

What to do: run the job again if the trigger changed. Otherwise update the old service, or restart the one reading the
old file. See [triggers.md](triggers.md).

### merge-policy-invalid

The queued job's merge permission or its trigger digest is malformed or attached to an unsupported kind of job.
Nothing was spent.

What to do: upgrade the services together and rerun from the reviewed trigger. Do not edit the queued data to add
permission. See [trigger merge permission](triggers.md#allowing-a-job-to-land-its-change).

### merge-policy-unavailable

The worker could not establish merge permission from a valid current trigger file. The file may be missing,
unconfigured or invalid. Nothing was spent.

What to do: restore the worker's valid reviewed triggers file and rerun. A temporary storage read failure follows
the infrastructure retry path instead of this refusal.

### merge-policy-changed

The current trigger no longer matches the reviewed entry that authorized this queued job, or no longer grants
merge permission. Nothing was spent.

What to do: inspect the current trigger and rerun if its new policy is intended. Removing permission does not cancel
an operation already accepted by the forge. See [trigger merge permission](triggers.md#allowing-a-job-to-land-its-change).

### private-endpoint-withdrawn

The job was queued with a private endpoint its trigger no longer grants (the trigger changed, was removed, or never
granted it to a job of this kind). The worker reads the trigger again before every attempt, so a withdrawn endpoint is
never reached. Nothing was spent.

What to do: review the trigger's `run.privateEndpoints`, then run the job again if that is intended. See
[Private endpoints](egress.md#private-endpoints).

### private-endpoint-unknown

The job's trigger grants a private endpoint this worker host does not declare in its `private-endpoints.json`. On a
fleet that shares one queue the job waits for a host that declares it instead; this refusal is a host that runs its own
queue, or a single host. Nothing was spent.

What to do: declare the endpoint on this host and run `pi-dispatch egress render`, or take the id out of the trigger.
`pi-dispatch doctor` lists what the host declares.

### private-endpoint-proxy-outdated

The job's trigger grants a private endpoint, and the egress proxy on this host was started before it could carry one:
it mounts neither the private endpoints' folder nor this runtime's grant folder. Nothing was spent.

What to do: run `pi-dispatch up` on the worker host (on rootless Podman, `pi-dispatch service install --force`), which
replaces the proxy, then run the job again.

### egress-lists-unenforced

The job has hosts of its own to allow or to block (its project's `egress` in `projects.json`, its automation's
`run.egress`), or this host's `egress-blocklist.conf` blocks some for everyone, and the egress proxy here does not hold
those lists: it was started before pi-dispatch had them, its rules file was edited, it has not read the rules it mounts,
it still sees an older copy of the blocklist, or the blocklist was changed and not reloaded. A blocked host would be open
to the job. Nothing was spent.

What to do: run `pi-dispatch up` on the worker host (on rootless Podman, `pi-dispatch service install --force`), then run
the job again. After a change to `egress-blocklist.conf` by hand, reload the proxy instead (docs/egress.md, "Allow and block
a host"). `pi-dispatch doctor` says which it is, and what mends it.

### egress-helper-outdated

The egress proxy on this host runs the rules of this release, and the helper program those rules ask
(`egress-private/endpoint-grant` in the deployment folder) is one from before them. It answers no to every question, so the
proxy refuses every request of every job, the model provider's among them. It happens where the rules were replaced by hand
or by a new compose file, and the helper was not. Nothing was spent.

What to do: run `pi-dispatch up` on the worker host (on rootless Podman, `pi-dispatch service install --force`), which puts the
helper back to this release's copy, then run the job again.

### private-endpoint-venue-unsupported

The job's trigger grants a private endpoint, and the venue it runs on writes its own network policy, which does not
carry one yet. Nothing was spent.

What to do: run the trigger on the `local` or `podman` venue.

### wait-skew

The trigger declares wait conditions, but the job reached the worker without them, so it would have run at once. The
causes are the same as for `trigger-skew`.

What to do: update the old service, or restart the one reading the old triggers file. See [wait-for.md](wait-for.md).

### wait-unreadable

The job carries wait conditions this worker cannot read, or its target cannot be handed to a check. The worker cannot
honour them, so it does not guess.

What to do: run the worker at the release of the service that queued the job, or fix the condition. See
[wait-for.md](wait-for.md).

### wait-profile-unknown

The job waits on a check that no wait profile on this deployment declares.

What to do: declare the wait profile on the worker, or fix its name in the trigger's `waitFor`. See
[wait-for.md](wait-for.md).

### wait-superseded

Another delivery for the same target is already waiting on the same conditions, or has already finished waiting. This
one would only repeat it.

What to do: nothing to fix. The other delivery carries the work.

### wait-after-beyond-max

The trigger's `after` time is further out than this deployment lets a job wait.

What to do: move the `after` time closer, or raise the maximum wait. See [wait-for.md](wait-for.md).

### wait-refused

The wait check answered that its condition will never clear.

What to do: read the check's answer in the worker log, then fix the condition or the check. See
[wait-for.md](wait-for.md).

### wait-unanswerable

The wait check could not answer several times in a row.

What to do: run the wait profile's check by hand on the worker to see why it fails. See [wait-for.md](wait-for.md).

### wait-expired

The job gave up waiting: its condition did not clear within the maximum wait or the maximum number of checks, or the
worker could not run the check often enough.

What to do: run the job again once the condition holds, or allow a longer wait. See [wait-for.md](wait-for.md).

### lock-wait-expired

The job gave up waiting for a named lock its trigger names (`run.locks`): another job held it, or older jobs were ahead
of it, for longer than the maximum wait. The comment on the item names the lock and the job that held it. Nothing was
reserved or spent.

What to do: run the job again once the lock is free, or raise `PI_LOCK_WAIT_MAX_MS` on the worker that ran it. See
[locks.md](locks.md).

### lock-invalid

The job carries a list of named locks the worker cannot read, so it cannot tell which jobs it must wait for.

What to do: run the job again from its trigger; if it happens again, run every service of the deployment at the same
release. See [locks.md](locks.md).

### deferred-start-invalid

A dated request asks to start after a date that cannot be read: a `pi:after:` label that is not a date
(`pi:after:2026-02-31`, a missing zone on a time), a label that looks like a date label but is not spelled
`pi:after:` exactly (`PI:After:...`, `pi-after-...`), or a comment whose `after` is followed by no date or a wrong one.
The worker comments with the grammar and starts nothing. A near miss is refused rather than ignored, since ignoring it
would run the job now.

What to do: fix the label to `pi:after:2026-12-01` (00:00 UTC that day) or `pi:after:2026-12-01T08:00Z`, or the
comment's date, and ask again. See [wait-for.md](wait-for.md#dated-requests).

### deferred-start-beyond-max

The dated request asks to start further out than this deployment holds a request (`PI_DEFERRED_START_MAX_MS`, 60 days by
default). The worker comments and starts nothing.

What to do: use a nearer date, or raise `PI_DEFERRED_START_MAX_MS` on the worker.

### deferred-start-duplicate

Another job already holds the same request, for the same date, on this item and flow. Nothing is posted: this is what a
forge sending the same label event twice, or another label added beside the date label, looks like.

What to do: nothing. The held job starts at the date.

### deferred-start-replaced

The request's date was moved (a new date label, a second comment with a new date, a second `--after` or "Run after"),
and the job holding the new date replaced this one. Nothing is posted. A second `--after` in the same minute as the
first moves nothing: its job id is the trigger's and the minute's, so the queue takes it as the same job, the command
says nothing new was queued, and the first date stays.

What to do: nothing. The job holding the new date carries the request.

### deferred-start-pending

A job label fired while a dated request for the same flow is held on the item, so the worker did not run it now: a forge
can re-fire a job rule when a label changes, and a cancel must never turn into "run now". The held job was woken to read
the item. Nothing is posted.

A job label that fired before a dated request ended because its labels went, and was picked only after (another
check had deferred it), ends the same way, and so does a console Re-run without a date of the label run while the hold
waits.

What to do: to run now, remove the date label, then remove the job label and add it again. A job label added a few
seconds or more after the dated request ended starts at once; one added within about 5 seconds of it ends here too,
and is added once more.

### deferred-start-label-removed

Before its date, the item's labels stopped matching the rule that fired the dated job, which the worker saw when it read
the item: the job label was removed, another label the rule needs (an `all` label) was removed, or a label the rule
excludes (a `none` label) was added. Nothing is posted.

What to do: nothing. Put the labels back as the rule asks to ask for the job again.

### deferred-start-cancelled

The date label was removed before its date, which cancels the dated request. The job label stays on the item. On GitHub,
GitLab and Azure DevOps it starts nothing more by itself, but on GitHub reopening the item does. On Forgejo, a label rule fires again whenever any label is
added to an item that carries its job label, so adding another label later starts the job at once. Nothing is posted.

What to do: to run it now, remove the job label and add it again; to hold it again, add a date label.

### deferred-start-item-gone

When the date came, the item could no longer be found on the forge (deleted, or moved). Nothing is posted.

What to do: nothing, unless the item moved: then ask again there.

### deferred-start-unreadable

The worker could not read the item for a day from the first read that failed (it tried again from every minute up to
every 15 minutes), and a dated request only starts against the item as it is then. That first read is at the date, or
earlier when a label change on the item woke the held job (any label change does on Forgejo), so a forge that stays
down from an early wake can refuse the request before its date. The worker comments and starts nothing.

What to do: check the worker's forge credentials and the forge's status, then ask again.

### deferred-start-joined

When the date came, a job for the same flow on this item was already queued or running, so the dated request was joined
to it. The worker comments with that job's id.

What to do: nothing. The running job carries the request.

### deferred-start-trigger-gone

A cron trigger fired with `pi-dispatch run --trigger <id> --after <date>` (or the console's "Run after") was no longer a
cron trigger this host runs when the date came, so nothing started.

What to do: fire the trigger again once it is back in the triggers file.

### item-closed

Not started: after this job was last asked for, its issue or pull request was closed or merged on the forge, or can no
longer be found there. Nothing was spent. Nothing is posted, since the item is closed.
[Closed items](triggers.md#when-the-item-closed-first) says which jobs are never dropped this way.

What to do: nothing if the work is done. If it is still wanted, ask again (reopen the item first if it should stay open,
then add the label or write the comment once more), or re-run it from the console. What is asked for after the close
starts.

### fix-draft-invalid

The queued [drafted fix](zero-touch.md#let-pi-draft-the-fix) was malformed, or this worker or its job image cannot read it. No call was made and
nothing was spent.

What to do: upgrade the worker and the job image together, then ask for the draft again. If it repeats on one release, check
what writes to the job queue.

### fix-draft-not-needed

This [drafted fix](zero-touch.md#let-pi-draft-the-fix) was not bought, and nothing was spent. Someone stopped it, it waited longer than an hour, another
worker had begun it already, its questions are no longer kept, or the automation or the setting changed after it was asked for.

What to do: nothing. Zero touch shows what became of the draft, and you can ask for another there.

### task-draft-invalid

The queued [draft of a task](work.md#a-draft-by-pi), or [proposal of a project's parts](progress.md#let-pi-propose-them), was malformed, or this worker or its job image cannot read it. No call was
made and nothing was spent.

What to do: upgrade the worker and the job image together, then ask for the draft again. If it repeats on one release, check
what writes to the job queue.

### task-draft-not-needed

This [draft of a task](work.md#a-draft-by-pi), or [proposal of a project's parts](progress.md#let-pi-propose-them), was not bought, and nothing was spent. Someone stopped it, it waited longer than
10 minutes, another worker had begun it already, its repository left the project, the parts or repositories it was asked for changed, drafts were turned off, or its words hold a
key of this worker's.

What to do: nothing. New task, or the project's Progress, shows what became of it, and you can ask for another there.

### task-draft-repository-unread

The worker could not read the repository, or the last commit of the folder, for a [draft of a task](work.md#a-draft-by-pi), or
none of a project's repositories for a [proposal of its parts](progress.md#let-pi-propose-them), so no model was asked and nothing was spent.

What to do: for a repository, check that this worker's account can read it (Settings, Connections). For a folder, check that it
has a commit and is under `PI_DISPATCH_RUN_ROOTS` on its machine. Then ask again. Writing the task or naming the
parts yourself needs none.

### folder-task-moved-on

Not started: the task this run was for was dropped, or asked for another run, before this one started. Nothing was spent.
[A task with no forge](work.md#a-task-with-no-forge) says what a task's steps are.

What to do: nothing. The task's page says where it stands.

### folder-copy-too-large

Not started: a run of a task with no forge works on a copy of its folder, and this copy would be too large. It holds at most
200,000 files and 4 GB, and of work that is not committed 5,000 files and 512 MB. Nothing was spent.

What to do: commit the work or leave it out of the copy, or keep what a build writes out of git (`.gitignore`), then run the
task again.

### folder-work-changed

Not started: you let the work in the folder that is not committed go along, and it is not what the preview named any more. A file
came, went or changed between your Confirm and the copy. Nothing went into the run, and nothing was spent.

What to do: run the task again. Its preview names what goes along now.

### folder-copy-unsettled

Not started: somebody or something wrote in the folder while the run's copy was being made: a file changed as it was read, or
the folder got a new commit. Nothing was spent.

What to do: wait until the folder is quiet, then run the task again.

### folder-change-misfit

Not started: the run was to go on from what the last one changed. The folder has changed in the same files since, or that
change is no longer kept on its machine. Nothing was spent.

What to do: run the task again from the folder as it is now.

### task-already-started

Not started: pi-dispatch itself put this label on, for a task a person made in the console, and that task's run was started
already. Nothing was spent, and nothing is posted on the issue. [One press, one run](work.md#one-press-one-run) says when
this happens.

What to do: nothing, the task has its run. The receiver signs in on the forge as another account than the worker. With one
account it drops pi-dispatch's own events, and this job is never made.

### task-not-started

Not started: the issue's work record does not name this run of a task made in the console. Nothing was spent, and nothing is
posted on the issue. There are two ways to it. The task was given up, so its page said that its run was not started, and the
job came in line after all: the queue did not answer for ten minutes, say. Or the record is gone: someone deleted it, or the
job waited longer than the 35 days a record is kept. [One press, one run](work.md#one-press-one-run) says why it is refused.

What to do: nothing if someone has put the automation's label on the issue since: that is the task's run. If nobody has, put
it there to start it.

### follow-up-cap

Follow-ups stopped: this task used all its rounds, the follow-ups sent for it and the runs of a review trigger on its pull request
together, or it was sent 20 follow-ups, the most one task ever gets. No further one starts by itself. [Follow-ups](follow-ups.md#what-counts-as-a-round) says what counts.

This and the next three are why following a pull request stopped, on its item's record. A run ends with one only when
it came true between the moment the follow-up was queued and its pickup. None of them is posted on the item.

What to do: say [how the task should end](follow-ups.md#how-a-task-ends), on its page: a last paid round, which is not offered past
those 20, a smaller change, a merge as it is or a close. A comment or a label asks for an ordinary run.

### follow-up-repeat

Follow-ups stopped: the same checks failed in the same way again after a follow-up was sent for them, or the branch
still does not merge into the same commit. The same failure is never sent twice.

What to do: read the failed checks on the pull request, since the last run could not fix them, and say
[how the task should end](follow-ups.md#how-a-task-ends), on its page.

### follow-up-item-spend

Follow-ups stopped: one more run would pass what its trigger allows to be spent on this item
(`run.followUp.maxItemUsd`). What the item cost so far and the next job's whole cap are added up, so it stops before the
limit, not after it.

What to do: say [how the task should end](follow-ups.md#how-a-task-ends), on its page, or raise what one task may cost under Follow-ups
on its trigger's page (`run.followUp.maxItemUsd`).

### follow-up-head-taken

Follow-ups stopped: someone else pushed to the pull request's branch after the last run on it, so the work is theirs.

What to do: nothing while a person works on it. To hand it back, ask for a run with a comment or the label: what that run
pushes is followed again.

### follow-up-off

Not started: by the time this follow-up was picked up, its trigger or its project no longer sends follow-ups, or a person
pressed Stop following. This start spent nothing and [used no round](follow-ups.md#refused-when-it-is-picked-up).

What to do: nothing. To have it run, turn follow-ups on again on the trigger or the project.

### follow-up-stale

Not started: by the time this follow-up was picked up there was nothing left for it. The pull request closed, became a
draft or no longer fails in the same way, a question waits on the item, its labels no longer fit the trigger's rule, or
its author may no longer write to the repository. This start spent nothing and
[used no round](follow-ups.md#refused-when-it-is-picked-up).

What to do: nothing. The next look at the pull request says where it stands now, and sends another if it is red again.

## Models and providers

### model-unknown

The job names a model this deployment does not know: it is neither in pi's model catalog nor in the overlay
`models.json`. With a `why` starting `overlay-`, the overlay `models.json` itself cannot be used (a link, a folder, a
file the worker cannot read or parse), and the comment says so instead. Nothing was spent.

What to do: check the trigger's model and provider names, or fix the overlay file `pi-dispatch doctor` names. See
[triggers.md](triggers.md) and [costs.md](costs.md).

### provider-unconfigured

The deployment has no usable credential for the job's AI provider. Nothing was spent. When the trigger names the
provider's API-key variable in `run.secrets`, that value is the job's credential and the host's key is not used in
its place, so this reason then means the value was still missing after the secret resolver ran, or was a
subscription token (`sk-ant-oat`) in `ANTHROPIC_API_KEY`, which pi would send as a subscription login.

What to do: run `pi-dispatch doctor` on the worker. It names the variable to set. For a key in `run.secrets`, run the
resolver by hand against its reference. See [global-pi-overlay.md](global-pi-overlay.md) and
[secrets.md](secrets.md#the-provider-key-as-a-run-secret).

### model-failover-no-candidate

None of the job's reviewed model candidates can run safely. No container started and nothing was spent. Temporary
cooldowns, full model windows and busy endpoints defer instead; this refusal names a configuration or replay-safety
problem that waiting cannot resolve.

What to do: check `run.fallbackModels`, the effective allowed list, provider credentials, pricing and egress. The
worker log names each skipped configured model and its fixed reason. See [model-failover.md](model-failover.md).

### thinking-level-unsupported

The job asked for a thinking level it cannot run at. A managed fork's chosen level is checked against the one model the
fork runs, and refused when that model does not have it, rather than run at another level nobody chose. A job made from a
trigger is refused here only when its level is not one of pi's seven, which the loader never writes, so such a job was
made by hand. A trigger's `run.thinkingLevel` is never refused for a model that lacks it: that model runs at the nearest
level it has, and the run record says which. Nothing was spent.

What to do: for a fork, pick a level the chosen model has, or leave it out. For a trigger, check `run.thinkingLevel`.
See [triggers.md](triggers.md#thinking-level) and [chat.md](chat.md).

## The job image

Each of these refusals happens before anything is spent. The image is present, but it lacks something this job needs.
The fix is the same for all the `job-image-*-unsupported` reasons: rebuild the job image from a release that declares
the feature, or set the trigger's `run.image` to an image that does. See [job-image.md](job-image.md) for the
capability labels.

### job-image-missing

The job image is not on the worker host. Jobs never pull images on their own, so the refusal is the whole diagnosis.

What to do: pull or build the image on the worker, or point `run.image` at one that is there. See
[job-image.md](job-image.md).

### job-image-forge-unsupported

The image ships no client for this job's forge. Most often the trigger forgot `run.image`.

What to do: set the trigger's `run.image` to an image that declares this forge.

### job-image-merge-policy-unsupported

The image does not declare support for the trigger's merge permission. Its standing rules could still forbid the
operation even though the trigger permits it. Nothing was spent.

What to do: rebuild or replace the image with one declaring `mergePolicy`, then rerun. See
[job images](job-image.md) and [trigger merge permission](triggers.md#allowing-a-job-to-land-its-change).

### job-image-merge-review-unsupported

The image does not declare support for a merge grant's review (issue #834), so its runner cannot record the review's
verdict. Nothing was spent, and the merge gate leaves the pull request for a person (`review-missing`).

What to do: rebuild or replace the image with one declaring `mergeReview`. See [merge grants](merge-grant.md).

### job-image-council-unsupported

The image does not declare councils (issue #1240), or not all of what this one needs, so its runner cannot ask a council's members for their votes. A
[set of questions](council.md#a-set-of-questions) needs `councilSets` too (issue #1566). Nothing was
spent, and the request waits for a person, as every request does.

What to do: rebuild or replace the image with one declaring `council`, `councilLooks`, `councilSets` and `exitAuth`. See [councils](council.md).

### job-image-fix-draft-unsupported

The image does not declare [drafted fixes](zero-touch.md#let-pi-draft-the-fix) (issue #1314), so its runner would run an ordinary agent on an empty prompt.
Nothing was spent, and Zero touch says so.

What to do: rebuild or replace the image with one declaring `fixDraft` and `exitAuth`. See [job images](job-image.md).

### job-image-goals-draft-unsupported

The image does not declare [looks at the goals](goals.md#let-pi-organise-them) (issue #1674), so its runner would run an ordinary agent on an empty prompt.
Nothing was spent, and Goals says so.

What to do: rebuild or replace the image with one declaring `goalsDraft` and `exitAuth`. See [job images](job-image.md).

### job-image-parts-draft-unsupported

The image does not declare [proposed parts](progress.md#let-pi-propose-them) (issue #1668), so its runner would run an ordinary agent on an empty prompt.
Nothing was spent, and the project's Progress says so.

What to do: rebuild or replace the image with one declaring `partsDraft` and `exitAuth`. See [job images](job-image.md).

### job-image-main-check-unsupported

The image does not declare [a test of main](triggers.md#after-a-merge) (issue #1581), so its runner could not say whether the test passed. Nothing was
spent, and main keeps the word it had.

What to do: rebuild or replace the image with one declaring `mainVerdict`. See [job images](job-image.md).

### job-image-steps-draft-unsupported

The image does not declare [new steps for a request](questions.md#ask-pi-for-the-steps) (issue #1743), so its runner would run an ordinary agent on an empty prompt.
Nothing was spent, and the request says so beside its step.

### job-image-login-alone-unsupported

The image does not declare small jobs on a login of a plan (issue #1840). A small job asks a model once, with no agent of its own: a look at the goals, a draft, a council. An older
image makes that call before it has signed in, so every one of them failed on a login. Nothing was spent. The same job on an API key needs nothing new.

What to do: rebuild or replace the image with one declaring `loginAlone`. See [job images](job-image.md).

### job-image-plan-draft-unsupported

The image does not declare [drafts of a goal's tasks](work.md#let-pi-draft-a-goals-tasks) (issue #1707), so its runner would run an ordinary agent on an empty prompt.
Nothing was spent, and the goal's form says so.

What to do: rebuild or replace the image with one declaring `planDraft` and `exitAuth`. See [job images](job-image.md).

### job-image-task-draft-unsupported

The image does not declare [drafts of a task](work.md#a-draft-by-pi) (issue #1358), so its runner would run an ordinary agent on
the prompt. Nothing was spent, and New task says so.

What to do: rebuild or replace the image with one declaring `taskDraft` and `exitAuth`. See [job images](job-image.md).

### job-image-replicas-unsupported

The image does not declare replica support, so its guardrails would name the wrong branch. See
[replicas.md](replicas.md).

### job-image-commands-unsupported

The image does not declare command support, so its runner would not dispatch `run.command`.

### job-image-command-source-unsupported

A command writes this project's roadmap, and the image does not declare `commandSource`. Its runner would not check that the
command is the deployment's own and not one of the same name from the repository. Nothing was spent.

What to do: rebuild the job image from this release. See [roadmaps.md](roadmaps.md#a-command-that-writes-it).

### job-image-load-exclusions-unsupported

The job image does not declare support for this job's exclusions, so its runner would not honour them. No container started and nothing was spent.

What to do: rebuild the job image from this release. See [exclude-tools.md](exclude-tools.md#versions-and-older-hosts).

### job-image-exclude-tools-unsupported

The image does not declare exclude tools support, so its runner would ignore `run.excludeTools` and keep every tool.
See [exclude-tools.md](exclude-tools.md).

### job-image-model-policy-unsupported

The image does not declare allowed model support, so its runner could not hold the job to its model list.

### job-image-model-failover-unsupported

The image does not declare `modelFailover`, so its runner cannot report the signed failure and replay-safety evidence
needed for a reviewed next-attempt fallback. Rebuild the image before enabling `run.fallbackModels`. See
[model-failover.md](model-failover.md).

### job-image-cost-cap-unsupported

The image does not declare cost cap support, so its runner would run the job with no dollar cap at all. See
[costs.md](costs.md).

### job-image-subscription-allowance-unsupported

The trigger sets `run.maxSubscriptionUsd`, and the image does not declare `subscriptionAllowance`, so its runner would
run the job's subscription calls with no dollar limit at all. No container started and nothing was spent.

What to do: rebuild the job image from this release. See [subscription authentication](subscription-auth.md).

### job-image-any-uid-unsupported

The image does not declare `anyUid`, so it cannot run as the worker's own uid, which this host's container runtime
requires. See [backends.md](backends.md).

### job-image-mcp-unsupported

The image does not declare MCP support, so its runner would not connect the servers `run.mcp` names. See
[mcp.md](mcp.md).

### job-image-mcp-sign-in-unsupported

The image's runner cannot use the short-lived token of an MCP server the host is signed in to, so the job was refused
before anything was spent. See [mcp.md](mcp.md#sign-in-to-a-server).

### job-image-model-relay-unsupported

This host's model relay keeps the provider key, and the image's runner does not know the relay, so its model calls would
all fail. The job was refused before anything was spent. See [the model relay](model-relay.md).

What to do: rebuild the job image from this release.

### job-image-forge-mcp-unsupported

The image does not carry the forge's own MCP server, which `run.mcp` names as `forge`. See [mcp.md](mcp.md).

### job-image-await-input-unsupported

The image cannot stop to wait for an answer, so its runner would ignore `run.awaitInput`. See
[sessions.md](sessions.md).

### job-image-questions-unsupported

The image cannot ask a question that a fresh job answers: it needs both `questions` and `exitAuth`, so a trigger with
`run.awaitInput` and no `run.resume` was refused before anything was spent. See [questions.md](questions.md).

### job-image-progress-unsupported

The image cannot report progress, so its runner would ignore `run.progress`.

### job-image-notes-unsupported

The image cannot propose notes, so its runner would ignore `run.proposeNotes`. No container started and nothing was
spent. See [knowledge.md](knowledge.md#notes-a-run-proposes).

### job-image-view-propose-unsupported

The trigger sets `run.proposeViews`, and the image does not declare `viewPropose`, so its runner would offer the job no way
to propose a view of its project. No container started and nothing was spent.

What to do: rebuild the job image from this release. See [project-views.md](project-views.md#what-may-propose-one).

### job-image-recover-unsupported

The image cannot continue a lost run from a checkpoint, so its runner would ignore `run.recover`. See
[durable-runs.md](durable-runs.md).

### job-image-run-thinking-level-unsupported

The trigger sets `run.thinkingLevel`, and the image does not declare `runThinkingLevel`, so its runner would run the job
at pi's default level, `medium`, on a record that reads as the trigger's. No container started and nothing was spent.

What to do: rebuild the job image from this release. See [triggers.md](triggers.md#thinking-level).

### job-image-steer-unsupported

The image cannot receive messages while it runs, so its runner would ignore `run.steer`. See
[steering.md](steering.md).

### job-image-sandbox-layout-unsupported

The job runs on a venue that copies its files into a sandbox, and the image does not support that layout. Its runner
would not find the files.

### job-image-observable-runner-unsupported

The job runs on a venue whose sandbox must observe the runner before it lets it reach the network, and the image does
not support that. The job could reach neither its model nor anything else. See [backends.md](backends.md).

## The venue and the host

### backend-unblessed

The trigger asks for a venue (`run.backend`) that this deployment does not allow in `PI_BACKENDS`.

What to do: add the venue to `PI_BACKENDS` on the worker, or change the trigger's `run.backend`. See
[backends.md](backends.md).

### host-requirement-unmet

The trigger's `run.requires` names machine labels, and the machine that took the job does not hold all of them. Nothing
was spent, and the job is not tried again. The run's page names the label that was missing. It happens in three cases:

- No live machine held the labels when the job was queued. A job is sent to one that does whenever there is one.
- The label was set on the trigger after the job was queued. A new label binds the jobs already in line, and those were sent
  without it, so a machine that does not hold it may have taken this one while another machine holds it.
- The job runs on one machine only, as a schedule and a local command do, or was made by another job, and that machine does not
  hold the label.

What to do: for a job that was in line when the label was set, run it again: it goes to a machine that holds the label. Else give
a machine the label, start the one that holds it, or change the trigger's `run.requires`. An `arch:`
label cannot be given: it is the processor the machine's container runtime names. `pi-dispatch doctor` names every
trigger no live machine can run. See [triggers.md](triggers.md#which-machine-runs-it).

### agent-guarantee-missing

An agent is what runs the model inside a job. The one this job names can't do something the job asks for, or was never
tried for it, or the worker does not have an agent by that name. The run's page says what is missing: "take a message while
it works", for example; for an agent the worker does not have, the comment on the item names that agent instead. Nothing was spent, the job is not tried again, and no other agent took it over, since that one would
draw from another limit.

pi can do all of it. Antigravity can't stop at a limit in dollars, for example, or take a message while it works: [agents](agents.md#what-each-agent-can-do) has the whole table.

What to do: take what is missing out of the automation, or run it with pi. See [agents](agents.md).

### agent-not-allowed

An agent other than pi was chosen for this job's model, on Models or as `modelAgents` in the triggers file, or its pool gives the model to that agent alone (`agents`), and the worker that took the job runs none with that agent: it has neither
Docker nor Podman, or it is of an older release. You also meet this where `run.agent` holds the automation to pi and its pool has no share with pi. Nothing was spent, the job is not tried again, and pi did not take it over, since it would
draw from another limit.

A pool does not meet this while it has another model: it leaves this one out and draws from the rest. A list of other models goes on with its next one, except from a plan to a model an
API key pays for.

What to do: let pi run those models again, on Spend > Models > What runs each model, or by taking the provider out of `modelAgents`. Where the pool names the agent, take that split out of the pool. To keep one automation with pi, set
`run.agent` to `"pi"` there. See [agents](agents.md#which-agent-runs-a-model).

### agent-tool-refused

An agent other than pi said it was done, but a tool it had asked for was refused. That is not done: a part of the work may be missing. The run's page names the tool. What it
changed is kept, and the job is not tried again, since the next try would meet the same refusal.

pi does not end this way: a tool it may not use is not there for it, so it works without.

What to do: allow the tool in the automation where the work needs it, or run it with pi.

### agent-venue-unsupported

The model of this job is set to run with an agent other than pi. Such an agent runs in Docker or Podman, on the machine's own job image, which is the one its trial used. This job was to run in a sandbox of another kind (`run.backend`) or on an
image of its own (`run.image`). Nothing was spent, and pi did not take it over, since it would draw from another limit.

What to do: take `run.backend` or `run.image` out of the automation, or run its model with pi.

### agent-address-blocked

The model of this job is set to run with Antigravity. Its program needs `oauth2.googleapis.com`, `daily-cloudcode-pa.googleapis.com` and `www.googleapis.com`. A job that runs with it gets these three by itself, but a blocklist always wins, and
everyone's blocklist or the one of the job's project names one of them. Nothing was spent, and pi did not take the job over.

What to do: take the address off the blocklist, on Fleet > Network or on the project's page, or run the model with pi. See [egress](egress.md).

### agent-trial-failed

Before a machine runs a job with an agent other than pi, it tries that very version out on its own job image, with a stand-in model and without a network. The trial costs nothing and starts by itself. Here it saw something that must not be, or
the job image is of a release that can't be tried, or three trials in a row ended well and left no record that the worker could find. Nothing was spent, and pi did not take the job over.

What to do: run `pi-dispatch agent try antigravity` on that machine and read what it says. An older job image can't be tried: rebuild it from this release. Until it passes, run the model with pi.

### agent-signed-out

The agent this job runs with has a sign-in of its own for each machine. Nobody signed it in on the machine that took the job, or its provider takes that sign-in no more. The worker sees that before anything is spent. If the sign-in ends while a run
works, that try ends with this reason too, what it changed is kept, and the next try is refused before it starts. pi does not take the job over, since it would draw from another limit.

What to do: in the console, open Connections, Subscriptions and press **Sign in** for that machine. `pi-dispatch agent sign-in antigravity` on the machine does the same. Then run the job again, or run its model with pi.

### agent-did-nothing

An agent other than pi said it was done, and had not used one tool. It read nothing and it changed nothing, so its word is not taken. The job is not tried again.

What to do: read what it said on the run's page, and say in the task what has to be done. If an answer alone is what you want, run it with pi, which may end that way.

### agent-stopped

An agent other than pi used something of its own that pi-dispatch takes from it, or something in the job answered in its place. The run was ended there. What it changed is kept, and the job is not tried again.

What to do: look at the last lines of the run. If you see nothing wrong, run it again or run it with pi. If it keeps happening, please report it: a newer version of the agent may work in another way.

### agent-tools-lost

An agent other than pi works with the tools pi-dispatch hands it. It lost them while it worked, so it could not finish. What it changed is kept, and the job is not tried again, since part of the work may be done.

What to do: look at what is changed, then run it again. If it keeps happening, run it with pi.

### agent-model-unknown

An agent other than pi was to run a model it does not have, in the account it is signed in with. Nothing was changed, and the job is not tried again.

What to do: choose another model on the automation or on Models, or run this one with pi.

### backend-floor-unobserved

`PI_BACKEND_FLOOR` asks for guarantees, and this host is not observed to give one of them right now. Examples: the
docker CLI does not send containers to a daemon on this host, the runtime does not apply a container's memory and
process limits, or it adds mounts of its own. The comment names which. Nothing was spent.

What to do: run `pi-dispatch doctor` on the worker to see which observation failed, then fix the runtime, or lower the
floor. See [backends.md](backends.md).

### venue-local-folders-unsupported

The job runs against a folder on this machine, and its venue copies a job's files into a sandbox instead of editing the
folder in place. Copying back afterwards would race every edit you make meanwhile, so it is refused.

What to do: run folder jobs on a venue that mounts folders (`local` or `podman`), with the trigger's `run.backend`. See
[backends.md](backends.md).

### job-user-unmappable

The host's container runtime cannot give the job a user that is not root and can still read and write its own files,
or it answered in a form the worker cannot read, so which user the job may run as is unknown. A rootless daemon, user
namespace remapping, a worker running as root, and a worker whose primary group is root or the Docker socket's all
cause the first, among others.

What to do: run `pi-dispatch doctor` on the worker: it names the cause. See [backends.md](backends.md).

### podman-conf-widens-job

The host's Podman configuration lets a job's container reach more than the venue allows: the host's own services, the
worker account's groups, or looser limits than the worker sets. It can be rootful Podman's configuration behind the
`local` venue, the `podman` venue's files, or its running rootless network. A configuration the worker could not read
in full is refused the same way.

What to do: run `pi-dispatch doctor` on the worker. It names the file and key to change, or the network to restart. See
[podman.md](podman.md).

### podman-service-restart-hold-expired

Rootful Podman's service kept running with a configuration older than its files for an hour. The job was held that
long and never ran. Nothing was spent.

What to do: restart the service while no local job runs (`sudo systemctl restart podman.service`), then run the job
again. See [podman.md](podman.md).

### netns-keeper-not-holding

On the `podman` venue, the egress proxy's network keeper (`pi-dispatch-netns-keeper`) did not pass its check before the
job started. The job was retried and never ran. Nothing was spent.

What to do: run `pi-dispatch doctor` on the worker for the exact fix. See [podman.md](podman.md).

### netns-keeper-crash-loop

The network keeper kept restarting while the job waited for it. The job never ran, and nothing was spent.

What to do: read the keeper's log (`journalctl --user -u pi-dispatch-netns-keeper.service`) and run
`pi-dispatch doctor`. See [podman.md](podman.md).

### egress-proxy-missing

The deployment runs jobs behind an egress policy, and its allowlist proxy is not on this host. The job could not have
reached its provider, and would have spent its budget proving it.

What to do: start the proxy with `pi-dispatch up` from the deployment folder (on the `podman` venue, as
[podman.md](podman.md) says), or set `PI_EGRESS=0` to run without a policy. See [egress.md](egress.md).

### egress-proxy-stopped

The same as `egress-proxy-missing`, except the proxy exists and is not running.

What to do: start it, or set `PI_EGRESS=0`. See [egress.md](egress.md).

### container-never-started

The container runtime never handed control to the job. It could not create or start the container, or a check before
it (an image probe, an egress probe, a secret read) could not run. Nothing was spent, and the job was retried.

It also ends a run that a time limit (`idle`, `stalled`, `max-minutes` or the 30-minute limit) stopped while its
container had not begun to work, on a runtime that did not answer the stop, when the job image watches the job's
activity, nobody asked to cancel the job, the worker was not shutting down, and no other host could pick it up again.
The worker then killed the command that was starting the container, and because such an image writes a line of its own
before its first call to a model, and before the first program that is started while the job loads (by an extension, or as one of the job's
own MCP servers), nothing was spent that pi-dispatch counts. A request that an extension sends to a provider by itself, past pi, is not counted in any job. An image from before
this release does not write that line for an extension, so there any line counts as work. A job with attempts left runs again only once the worker has
removed that container; a scheduled cron run has none and ends here, and the trigger's next run waits for the same
removal. A job someone also cancelled, a shutdown, or a container that had begun to work keeps the result it had before
([job-limits.md](job-limits.md#when-the-runtime-does-not-answer)).

What to do: run `pi-dispatch doctor` on the worker and check the container runtime. See
[notifications.md](notifications.md). When the worker logged `run_client_killed`, restart the runtime: the next run
waits for it.

### container-detached

The job's container kept running after the command that started it had ended, usually after a lost connection to the
runtime. The worker could not see how the run ended, so it was retried.

What to do: check the worker's connection to its runtime, and stop any job container left running. See
[backends.md](backends.md).

### container-infra-exit

The job's container ended with the runner's infrastructure exit (exit code 1). The runner uses it for a fault that is
not the job's: an error or rate limit from the AI provider, a lost network, an MCP server it could not reach, or a crash
inside the container. The worker counted the attempt as an infrastructure fault and retried it while attempts were
left. The container ran, so its spend is counted and partial work may exist. A run armed for recovery (`run.recover`)
that has a checkpoint continues from it instead, and that attempt's record says `recovery-enqueued`.

When the runner read a closed failure from the provider, the record's `providerFailure` names its kind. A used-up
quota (`quota-exhausted`), such as a ChatGPT subscription past its plan's usage limit or an OpenRouter workspace budget
or key limit that is reached, cools the model down, a random pool draws among its other models meanwhile, and a listed
fallback model runs the retry ([model-failover.md](model-failover.md)). When no attempt is left, the issue's comment
says the provider refused the job's model because the account's usage limit or quota is used up; every other kind posts
the general failure comment. When the provider answered with an error, the record's `providerMessage` holds what it
said (at most 500 characters, the job's secrets taken out); the comment never does.

What to do: read the record's `providerMessage`, or the `exit` line in the job log, for what the runner met, then run
the job again if every attempt was used. For a used-up quota, wait for the limit to reset, raise it with the provider
(for OpenRouter, the workspace budget or the key's limit), or list a fallback model for the trigger
([subscription-auth.md](subscription-auth.md)). See [durable-runs.md](durable-runs.md).

### subscription-limit-after-tools

The subscription the job's AI model runs on refused it for a limit, after the job had begun to work with its tools. Starting
it again would do from the beginning what it may have done already: a second push, a second comment, a second deployment.
So it ends here, and its record keeps what it cost. It ends like this after any limit of that subscription, also when the
plan shows room right after, and also when only an agent the job started may have used tools, or the job image is too old to
say whether a tool ran. A job of which the record proves that no tool ran is tried again. Where something may have
run unseen, such as a call an extension made while it loaded, the job counts as one that used tools. The issue is told:

> Failed: the subscription this job's AI model runs on refused it for a limit after the job had begun to work, so it is not
> started again from the beginning, which could do the same work twice. Partial work may exist. Look at what it left, then
> run the job again when the limit has reset.

What to do: look at what the job left (its branch, its pull request, its comments), then run it again when the limit has
reset; the Models page shows the reset when the provider gave one. Set `run.recover` on the trigger, and such a job goes
on from its last checkpoint by itself once the plan has room ([durable-runs.md](durable-runs.md)). See
[subscription-auth.md](subscription-auth.md#a-limit-while-a-job-runs).

### plan-credit-after-tools

The job ran on [the API credit that comes with a plan](subscription-auth.md#the-credit-that-comes-with-a-plan) and did not finish, and
nothing shows that it had not used its tools yet. The credit is a fixed amount that is counted, and what the job did, a push or a
comment, would be done twice. So it is not started again from the beginning, whatever it failed of: a busy provider, a lost network, a
container that stopped or a worker that went away. It is started again only when the job image says that no tool ran. The issue is told:

> Failed: this job ran on the included API credit of a subscription and did not finish, after it may have begun to work. It is
> not started again from the beginning, which could do the same work twice and spend the credit twice. Partial work may exist.
> Look at what it left, then run the job again.

What to do: look at what the job left (its branch, its pull request, its comments) and at the job log for why it failed, then run it
again. Set `run.recover` on the trigger, and such a job goes on from its last checkpoint by itself, still on the credit
([durable-runs.md](durable-runs.md)).

### container-exit-unknown

The job's container ended with an exit code the runner never uses, so the worker could not tell what happened. A
container stopped from outside the worker (a signal, or a memory kill the runtime did not confirm) ends this way, and so
can a job image older or newer than the worker. The worker retried it while attempts were left, and kept the spend
counted, since the container may have run. The record's `exitCode` is the code it ended with.

What to do: read the job log for how the container ended, and check that the job image matches the worker's release.
See [job-image.md](job-image.md).

### worker-error

The worker met an error it has no reason for: a forge or Valkey call that failed, or a fault in the worker itself. The
record names no cause of its own, because the error's words can carry an API path, a repository name or a library's
message, and the record holds fixed words only.

What to do: read the worker log's `job_failed` line for this job, which carries the start of the error's message, then
run the job again.

### config-refused

The deployment is configured in a way the worker cannot start this job with: for example a dollar row in
`scoped-limits.json` with no per job cap, or a provider credential that turned out unusable at the last step. Any job
count it reserved was given back. For the first of those the comment says what would give the job a cap: `PI_MAX_COST_USD`
for the deployment, or an amount in the trigger's `run.maxCostUsd` (`"none"` is no amount).

What to do: run `pi-dispatch doctor` on the worker. It names the setting or file to fix. See
[scoped-limits.md](scoped-limits.md).

### settings-overlay-invalid

The settings file (the overlay `/dispatch set` writes) is present but invalid. The worker refuses every job rather
than run with settings nobody chose.

What to do: fix the key `pi-dispatch doctor` names, or delete the file to start from an empty overlay. A top-level
`version` that is not a whole number of 1 or more is one such key: earlier releases ignored it, and since issue #761 it
is read, so remove a `version` you added yourself. See [backup.md](backup.md).

## The OpenShell venues

The `openshell` and `openshell-bind` venues refuse a job before anything is spent when the gateway or the host cannot
give the guarantees they are built on. Each comment says what to change. See [backends.md](backends.md).

### openshell-gateway-not-local

The OpenShell gateway is not observed on this host. The venue keeps the job's credentials in the gateway, so it only
runs on a gateway the deployment runs itself.

What to do: run the gateway on this host, or run the job on another venue.

### openshell-global-policy

The gateway has a gateway wide policy in force, which would replace the policy the worker writes for the job.

What to do: remove that policy, or run the job on another venue.

### openshell-landlock-missing

The host's kernel does not offer Landlock, which the venue needs to confine the sandbox and keep its inputs read only.

What to do: run OpenShell jobs on a host with Landlock, or run the job on another venue.

### openshell-recover-unsupported

The trigger sets `run.recover`, and the OpenShell venue cannot checkpoint a run yet.

What to do: run the job on another venue, or drop `run.recover`.

### openshell-credential-reads-value

The job's model provider needs its key's real value inside the job (to sign requests, for example), and on this venue
the job only sees a placeholder.

What to do: run the job on another venue, or with a provider whose key is sent as it is.

### openshell-gateway-untested

The gateway runs a release other than the one this venue was measured on.

What to do: run the OpenShell release this pi-dispatch release names. `pi-dispatch doctor` says which.

### openshell-egress-untranslatable

The egress allowlist holds an entry the venue cannot turn into its network policy without widening it.

What to do: change the entry `pi-dispatch doctor` names, or run the job on another venue. See [egress.md](egress.md).

### openshell-bind-mounts-disabled

The `openshell-bind` venue mounts the job's files into the sandbox, and the gateway is not configured to allow that.

What to do: in the gateway's `gateway.toml`, allow driver config and bind mounts and turn resource admission off, then
restart the gateway.

### openshell-ptrace-scope-unprotected

The host's kernel lets a process read the memory of the process that started it (Yama `ptrace_scope` is 0, or cannot
be read). On this venue that is what keeps the job's tools away from the key that signs its result.

What to do: set `kernel.yama.ptrace_scope` to 1 on the host.

### openshell-ptrace-scope-too-strict

Yama `ptrace_scope` is 2 or 3. That also stops the sandbox from observing the job well enough to let it reach the
network, so the job would start and then fail.

What to do: set `kernel.yama.ptrace_scope` to exactly 1 on the host.

### openshell-bind-sandbox-lingering

A job on `openshell-bind` ran, and afterwards its sandbox could not be confirmed gone. Something in it may still be
changing the folder's files, so the run's result is not used and it is not run again. What it already changed stays.

What to do: check the sandbox on the gateway and remove it, then check the folder before running the job again.

### openshell-bundle-endpoint-not-allowed

The project's secret bundle names an endpoint host the job's network policy does not admit by that exact name. A bundle
may not widen what a job can reach.

What to do: add the host to `egress-allowlist.conf` as itself, or remove it from the bundle's endpoints. See
[secrets.md](secrets.md).

### openshell-bundle-endpoint-shared

The bundle names an endpoint host that the job's own forge, model or MCP credentials already go to. A host holds one
credential provider on this venue, so the job's own would stop working.

What to do: remove that host from the bundle's endpoints. See [secrets.md](secrets.md).

### openshell-bundle-endpoint-unknown

The bundle's endpoints name a variable its resolver did not deliver.

What to do: fix the name in the bundle's endpoints, or add the variable in the secrets manager. See
[secrets.md](secrets.md).

### openshell-bundle-name-taken

The bundle holds a variable the sandbox already sets itself, so one of the two would be lost.

What to do: rename the variable in the secrets manager. See [secrets.md](secrets.md).

### openshell-bundle-unpassable

The bundle holds a variable the venue cannot keep as a placeholder: a value over 8 KiB, or more endpoint variables or
hosts than a sandbox holds.

What to do: run the project on another venue, or change the bundle's endpoints. See [secrets.md](secrets.md).

### openshell-bundle-image-too-old

The bundle's variables reach the job as a file only a newer job image reads, so this image would run without them.

What to do: rebuild the job image from a release that declares `bundleEnvFile`. See [job-image.md](job-image.md).

## The repository or folder

### unprotected-branch

The repository's default branch is not protected. The job's token can merge, so branch protection is the only thing
that stops a job from merging its own work. Nothing was spent. On GitHub, a classic branch protection rule counts, and
so does an active ruleset whose pull request rule requires at least one approving review. A ruleset that requires no
approval, such as an organization's automatic Copilot review, does not count. An empty repository is refused this way
too: its default branch has no commit yet, so nothing protects it.

What to do: protect the default branch, then run the job again. See [SECURITY.md](../SECURITY.md).

### branch-protection-unreadable

GitHub refused to let the job's token read the repository or its default branch (a 403 that was not a rate limit), so
the worker could not tell whether the branch is protected. The worker runs a job only on a branch it knows is
protected, so this one was refused. Nothing was spent, and it is not retried: the same token gets the same answer every time.

The read needs only read access to the repository's contents. GitHub refuses it to a fine-grained token without access
to the repository's contents, and to a classic token or `gh` login not yet authorized for an organization that uses
single sign-on. Under `GITHUB_AUTH_SOURCE=app`, the worker's start log names a permission the App's installation lacks
with a `github_app_permission_missing` line.

What to do: check that the deployment's GitHub token can read this repository's contents, then run the job again. See
[github.md](github.md#a-token-that-cannot-read-the-branch).

### sha-gone

The default branch moved past the commit the job was resolved to, and the forge no longer serves that commit. Nothing
was spent.

What to do: run the job again. It resolves the default branch afresh.

### local-folder-is-sandbox

This folder is a kept sandbox workspace for a person, so it cannot become an agent job workspace.
The refusal happens before a host slot or any paid work, and the local preparer checks again before Git.
Choose the original repository outside the sandbox retention directory. Symlinks and aliases into that
retained root are refused too.

### resident-folder

A local job's folder is, contains or lies inside a resident's `folder` or one of its exchange directories, judged on real
paths, so a link into one counts. A resident keeps its state there, so no job may use it. The refusal happens before a
host slot or any paid work, and the local preparer checks again on the resolved folder. Run the job on a folder outside
every resident's folders, or change the resident's entry in the triggers file.

### local-folder-not-a-repo

A folder job's folder has no `.git` at its root. It may have stopped being a repository after the job was queued, or a
cron trigger names a folder nobody checked.

What to do: run `git init` in the folder and commit once, or point the job at a repository. See
[triggers.md](triggers.md).

### local-folder-no-commit

The folder is a git repository, but it has no commit yet.

What to do: commit once in the folder, then run the job again.

### local-folder-unreadable-repo

git could not read the folder's repository: its `HEAD`, a branch or an object could not be resolved. An object the folder does
not hold counts too: a job reads what is there and fetches nothing for it.

What to do: run `git status` in the folder to see what is wrong, and repair the repository. A job fetches nothing
for what it reads: in a partial clone that never took its `.pi/`, run `git sparse-checkout add .pi` there first.

### repository-altered

A job takes its instructions from a commit of its repository. What the repository holds is not what that commit says, as on a damaged
disk, so the job was not started.

What to do: run `git fsck` in the repository to see which object it is, and take the repository anew from its remote.

### local-folder-escaped

The folder is named inside a run root or a cron trigger's folder, but it now resolves outside it through a link. A
job can write inside its folder, so a link planted there must not carry another job out of it.

What to do: list the real folder as a run root or as the trigger's `run.folder`, or remove the link. See
[allocation.md](allocation.md).

### local-folder-holds-envelope

The folder is the budget envelope's folder, or a folder above it. A job there could edit the envelope.

What to do: keep the envelope file outside every job's folder. See [allocation.md](allocation.md).

### local-folder-holds-subscription-auth

The resolved local folder contains the private subscription credential store. Mounting that original folder
would expose refresh credentials, including untracked files. This protection applies to every local job when
subscription authentication is configured, even a job using an unbound API provider. A store that will be
created by a later login is protected too.

What to do: keep `PI_AUTH_STORE_DIR` outside every local job's folder, including any home or dotfiles repository.
See [subscription-auth.md](subscription-auth.md).

### local-folder-holds-mcp-sign-ins

The local folder contains this host's private sign-ins to MCP servers. Mounting it would hand them to the job.

What to do: keep the folder that holds them outside every local job's folder. See [backup.md](backup.md).

### local-folder-holds-model-keys

The local folder contains the deployment folder's `model-relay`, where [the model relay](model-relay.md) finds the model keys of the
jobs that run. Mounting it would hand them to the job.

What to do: keep the deployment folder outside every local job's folder, or take the relay away on this machine
(`pi-dispatch service uninstall --relay`, or `PI_MODEL_RELAY=off`): its jobs then hold their key themselves.

### local-folder-holds-scripts

The local folder is, holds or lies in a folder `PI_SCRIPT_ROOTS` names. The worker runs scripts from there itself, outside every
sandbox, so a file a job left behind could be run later.

What to do: keep every folder `PI_SCRIPT_ROOTS` names outside every job's folder. See [multi-host.md](multi-host.md).

### local-folder-project-changed

The folder now leads, through a link, into another project's folder than the one the job was billed to.

What to do: check the links inside the run root, and list the folder under the project it really belongs to. See
[projects.md](projects.md).

### pi-too-many-files

The repository's `.pi/` folder holds more files than a job may carry, in all or in one skill. The limits are
`PI_LIMITS` in `worker/src/materialize.mjs`. Nothing was spent.

What to do: remove files from `.pi/` on the default branch.

### pi-file-too-large

The repository's `.pi/` holds a single file larger than a job may carry.

What to do: move the large file out of `.pi/` on the default branch.

### pi-too-large

The repository's `.pi/` holds more bytes in all than a job may carry.

What to do: trim `.pi/` on the default branch.

### pi-path-collision

The repository's `.pi/` holds two paths that differ only in letter case, or a file and a folder of the same name. A
host that ignores case would write them as one.

What to do: rename one of the two paths on the default branch.

### package-canary-invalid

Refused: this canary does not name one package at one exact version. No container started and nothing was spent.

What to do: start the canary again from the [Updates](console.md#updates) page.

### package-canary-packages-off

Refused: this trigger sets `run.packages: false`, so it has no staged copy for a candidate to replace, and the run would say nothing about the jobs this package goes into. Nothing was spent.

What to do: run the canary as a trigger that loads staged packages.

### package-canary-excluded

Refused: this trigger leaves this package out in `run.excludeExtensions`, so the run would say nothing about the jobs this package goes into. Nothing was spent.

What to do: run the canary as a trigger that loads this package.

### package-canary-resume

Refused: this trigger resumes its transcript, so its next run would continue the candidate's work, and a canary is for one job. Nothing was spent.

What to do: run the canary as a trigger that does not resume.

### package-canary-not-staged

Refused: this package is not staged on the host that took the canary, so there is nothing for the candidate to replace. Nothing was spent.

What to do: stage the package on that host, or run the canary as a trigger served where it is staged.

### package-canary-adapter

Refused: this package is a reviewed subscription adapter, whose identity depends on its exact tree. Nothing was spent.

What to do: update an adapter with a reviewed pi-dispatch release.

### package-canary-version-missing

Refused: the registry has no such version of this package. Nothing was spent.

What to do: check the version on the [Updates](console.md#updates) page, and look again.

### package-canary-refused

Refused: the candidate installed, but failed staging's checks: it is not a pi package, its manifest leaves its own folder, or a dependency is not inside it. No container started and nothing was spent.

What to do: run `pi-dispatch import-pi --with-packages` with that version on a test overlay to read the reason.

### skills-dir-missing

The trigger sets `run.skillsDir`, and that path is not a directory on the worker host. The job would have run without
the skills its flow was written for.

What to do: create the directory on the worker, or fix `run.skillsDir`. See [triggers.md](triggers.md).

### skills-dir-empty

The skills directory holds no skill directory.

What to do: put the skills in it, or fix `run.skillsDir`.

### skills-dir-too-large

The skills directory holds more skill directories, or more bytes, than one trigger may inject. Every skill adds to
every job's prompt, so the limit is about the prompt, not the disk. The limits are `INJECT_LIMITS` in
`worker/src/copy-tree.mjs`.

What to do: remove the skills this trigger does not need, or split them across triggers.

### skills-dir-too-many-files

The skills directory holds more files than one trigger may inject.

What to do: remove files from the skills, or split them across triggers.

### skills-dir-too-deep

The skills directory nests folders deeper than one trigger may inject.

What to do: flatten the skills' folders.

### skills-dir-unreadable

The worker could not read the skills directory, or a file or folder inside it.

What to do: fix the permissions of the skills directory on the worker host.

## Sessions and secrets

### sessions-dir-unset

The trigger sets `run.resume`, and the worker has no session store (`PI_SESSIONS_DIR` is unset). The job would have run
with no session and still reported success.

What to do: set `PI_SESSIONS_DIR` to a private folder outside every repository, or drop `run.resume`. See
[sessions.md](sessions.md).

### secret-profile-unknown

The trigger sets `run.secrets`, and the resolver profile it names is not usable on this worker: none of that name is
declared, or its resolver is missing or not executable.

What to do: run `pi-dispatch doctor` on the worker to see which profiles it has, then declare the profile or fix the
name. See [secrets.md](secrets.md).

### secret-profile-ambiguous

The resolver profile is declared twice on this worker: once in the environment and once in the settings overlay.
Neither wins, on purpose.

What to do: remove one of the two. See [secrets.md](secrets.md).

### secret-name-reserved

A secret the job would receive uses a name the deployment already uses for the job's own credentials or configuration,
so one of the two values would be silently lost. The secret comes from the trigger's `run.secrets` or from the
project's bundle.

One name is allowed: the API-key variable of the job's own provider, in `run.secrets`, which becomes the job's key in
place of the host's. On a watch rule the API-key variable of its `decide` model's provider may be bound the same way,
as that model's key, and an answer rule's or the `zeroTouch` section's own `secrets` may bind the API-key variable of
the provider of a model its draft or grouping job runs. Each is still refused here when it is bound in `run.secretFiles` instead, when it is on `PI_FORWARD_ENV`, from a project's
bundle, on a provider that needs host authentication
(`amazon-bedrock`, `github-copilot`, `google-ai-ultra`, `google-vertex`, `openai-codex`), or when the provider is bound to a subscription
on this host (also one bound after the job was picked up). The provider's other variables, such as
`ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_OAUTH_TOKEN`, are always refused, and so is every other variable of a watch
rule's `decide` model's provider, of an answer draft's decision model's and of a grouping job's classifier's. On a host with no credential of its own for that provider, the worker refuses
such a job earlier, as [`provider-unconfigured`](#provider-unconfigured); both refuse before anything is spent. Every
variable of the provider of a model in `run.auxiliaryModels` is refused too, except its API-key variable bound in
`run.secrets` on the same terms as the job's own provider's, which is that model's key; a project's bundle may carry
none of them, so move a key a tool reads under its usual name from the bundle into the trigger's `run.secrets`.

What to do: rename the variable in the triggers file, or in the secrets manager. The worker log names it. See
[secrets.md](secrets.md#the-provider-key-as-a-run-secret).

### secret-unresolved

A secret resolver refused the reference, printed nothing, or printed something unusable. That is final, so it is not
retried. The job would have started without the secret, and an agent that gets a 401 tends to write a plausible report
and exit cleanly.

What to do: run the resolver by hand on the worker against the reference to see why. See [secrets.md](secrets.md).

### secret-resolver-unreachable

A secret resolver could not answer: it could not reach its manager, timed out, or exited in a way it does not use for a
refusal. The job was retried and did not start.

What to do: check that the secrets manager is reachable from the worker. See [secrets.md](secrets.md).

### secret-bundle-profile-unknown

The project's secret bundle names a resolver profile that is not usable on this worker.

What to do: declare the bundle profile on the worker, or fix its name. See [secrets.md](secrets.md).

### secret-bundle-profile-ambiguous

The bundle's resolver profile is declared twice on this worker, once in the environment and once in the settings
overlay.

What to do: remove one of the two. See [secrets.md](secrets.md).

### secret-bundle-resume

The trigger sets `run.resume`, and its project has a secret bundle. A resumed job replays a saved conversation, and
anything the agent echoed from the bundle would be fed into every later job on that key.

What to do: set `"secretBundle": false` on the trigger, or drop `run.resume`. See [secrets.md](secrets.md).

### secret-bundle-trigger-changed

The trigger that queued this job is no longer in the triggers file as it was, so whether it opted out of the bundle is
unknown.

What to do: run the job again from the current trigger. See [secrets.md](secrets.md).

## MCP servers

The first group is refused by the worker before the job starts, and nothing is spent. The second group is stopped by
the runner inside the container, before the agent's prompt. None of the comments names the server's host or a
variable; the worker log does. See [mcp.md](mcp.md).

### mcp-list-invalid

The job's list of MCP servers is not one the triggers file's loader writes. A service in the deployment may be at
another release.

What to do: run every service of the deployment at the same release.

### mcp-config-invalid

The list of MCP servers could not be used. Before the job starts, this is the overlay `mcp.json`, which the worker cannot
read or use. Inside the container, it is the list the worker wrote for the job, which the job image does not accept.

What to do: fix the overlay `mcp.json` (`pi-dispatch doctor` checks it), and run a worker and a job image of the same
release.

### mcp-server-unknown

The trigger names a server the deployment does not offer.

What to do: declare the server in the overlay `mcp.json`, or fix the name in `run.mcp`.

### mcp-secret-unmapped

A credential the server needs is not passed by the trigger.

What to do: pass it in the trigger's `run.secrets`.

### mcp-secret-reserved

The server would be handed a variable the deployment keeps for the job itself: one of its credentials, or a setting
the worker writes for it (such as `PI_JOB_SIZE_CPUS`).

What to do: give the server a variable of its own, not one the job keeps.

### mcp-excluded

The trigger's `run.excludeTools` removes every way the job could reach the server. See
[exclude-tools.md](exclude-tools.md).

What to do: remove the server from `run.mcp`, or keep a tool that reaches it.

### mcp-egress-unreachable

The egress policy does not let a job reach the server.

What to do: add the server's host to the egress allowlist, or drop the server. See [egress.md](egress.md).

### mcp-package-runner

The egress policy does not let a job reach the package registry the server is fetched from.

What to do: allow the registry in the egress allowlist, or install the server in the job image.

### mcp-sign-in-needed

The trigger names an MCP server its host signs in to, and nobody is signed in to it. Nothing was spent.

What to do: sign in on the console's MCP servers page, or run `pi-dispatch mcp login <server>` on the host that keeps the
sign-in. See [mcp.md](mcp.md#sign-in-to-a-server).

### mcp-sign-in-ended

The vendor ended the sign-in, or its token ran out and cannot be renewed. Nothing was spent.

What to do: sign in again, as above.

### mcp-sign-in-changed

The server's `url`, `signIn.host` or `signIn.scopes` in `mcp.json` changed after someone signed in, so the sign-in is not
used for it. Nothing was spent.

What to do: check that the entry is the server you mean, then sign in again.

### mcp-sign-in-unconfirmed

The server's access was due for renewal and its vendor did not answer, on the job's last try. Nothing was spent.

What to do: run the job again once the vendor answers. If it stays this way, sign in again.

### mcp-sign-in-other-host

Another host is signed in to the server, and only this host takes the job. Nothing was spent.

What to do: name this host in the server's `signIn` and sign in there, or let the automation run on the other host.

### mcp-sign-in-split

The trigger names servers whose sign-ins are kept on different hosts, and a job runs on one. Nothing was spent.

What to do: keep the sign-ins of the servers one automation uses on one host.

### mcp-sign-in-venue

The job runs in a venue that has no way to renew a token while it runs. Nothing was spent.

What to do: run the automation in the `local` or `podman` venue, or drop the server from `run.mcp`.

### mcp-unavailable

A server did not start, failed its handshake, or refused the connection (an authentication error among them).

What to do: check that the server starts and accepts the job's credentials. The run's Loaded card and the job log's `exit`
line name it. For a server you [sign in to](mcp.md#sign-in-to-a-server), sign in again: its vendor may have ended the access
before the token was due for renewal, which this host cannot see.

### mcp-config-mismatch

The servers the worker wrote for the job are not the ones it named for it.

What to do: run a worker and a job image of the same release.

### mcp-secret-missing

A credential a server needs was not set inside the job.

What to do: check the secrets the trigger passes.

### mcp-command-missing

The job image does not have the program a server runs.

What to do: install the server in the job image or the overlay.

### mcp-shadowed

Another extension in the job registers a tool or command that only the job's MCP servers may.

What to do: remove that extension, or the trigger's MCP servers.

## Answers, progress and steering

### await-input-shadowed

Another extension in the job registers the tool a run uses to stop and wait for an answer. The run ended before the
agent started.

What to do: remove that extension, or the trigger's `run.awaitInput`. See [sessions.md](sessions.md).

### await-input-without-session

The run may stop to wait for an answer, but had nowhere to keep its work. This is a worker and job image of different
releases.

What to do: run a worker and a job image of the same release.

### report-progress-shadowed

Another extension in the job registers the tool a run uses to report its progress.

What to do: remove that extension, or the trigger's `run.progress`. See [triggers.md](triggers.md).

### note-propose-shadowed

Another extension in this job registers `note_propose`, the tool a run of a trigger with `run.proposeNotes` proposes a note
with. The run ended before the agent started.

What to do: remove that extension, or this trigger's `run.proposeNotes`.

### exclude-tool-not-loaded

Stopped: run.excludeExtensionTools names a tool no staged package or overlay extension in this job registered when it loaded, so the run ended before the agent started. That key names what those bring: a repository's own tool of that name does not count, though the key still removes it from the session. The name may be misspelled, the package that brings the tool may be missing on this host, or the extension may register it later. The operator needs to fix the name, stage the package, exclude that extension, or take off a tool only a repository registers. Not retried.

The run's record names the tool, and the job log's `exclude_tools_unmatched` line says it too. An extension that called a model while it loaded is metered, so this stop may have cost that much: [what a stop costs](exclude-tools.md#an-extensions-tools-runexcludeextensiontools).

What to do: fix the name in `run.excludeExtensionTools`, stage the package that brings the tool on this host, or if the extension registers the tool after it loads, exclude that extension in `run.excludeExtensions`. If only a repository registers the tool, take the name off the key, since a job on every repository stops the same way. See [exclude-tools.md](exclude-tools.md).

### steer-inbox-missing

The run may receive messages while it works, but could not read where they arrive. This is a worker and job image of
different releases.

What to do: run a worker and a job image of the same release. See [steering.md](steering.md).

### steer-no-exit-key

The run may receive messages, but had no key to confirm their delivery with. The cause is the same.

What to do: run a worker and a job image of the same release. See [steering.md](steering.md).

## Durable runs

These are the reasons of `run.recover`, which continues a run from its last checkpoint when a worker or container is
lost. See [durable-runs.md](durable-runs.md).

### recover-store-unset

The trigger sets `run.recover`, and the worker has no checkpoint store (neither `PI_CHECKPOINTS_DIR` nor
`PI_SESSIONS_DIR` is set). A lost run could not be continued while the job still looked protected. Nothing was spent.

What to do: set one of the two, or drop `run.recover`.

### recovery-enqueued

This attempt was lost to an infrastructure fault, and the run is continuing from its last checkpoint in a recovery
job. The record says `failed` for this attempt only. No failure comment is posted and no failure hook runs.

What to do: nothing yet. Follow the recovery's own run.

### recovery-host-lost

The run stopped, and the worker that holds its checkpoint did not continue it in time: the worker has not come back, or the
run waited there for seven days.

What to do: check that worker, then run the job again.

### recovery-cap

The run was lost and continued as many times as allowed, so it is not continued again. Partial work may exist.

What to do: read the worker log for why each attempt was lost, then run the job again.

### recovery-checkpoint-absent

The run was lost, and its checkpoint could not be used: it is missing, damaged, or was taken on another host, pi
release or venue. Partial work may exist.

What to do: read the worker log for why, then run the job again.

### recovery-superseded

The run this recovery would continue had already finished, so there was nothing left to continue. Nothing is posted.

What to do: nothing to fix.

### recovery-unsafe-extensions

The run was lost, and it is not continued because the repository's `.pi/extensions/` could load code the agent wrote.
Partial work may exist.

What to do: run the job again from the start. A repository with `.pi/extensions/` is never recovered.

### recovery-failed

The run was lost, continued from its checkpoint, and the continuation was lost too. It is not continued again.

What to do: read the worker log for why, then run the job again.

## Session reasons

A record's `session.reason` says whether a job continued its saved conversation (`run.resume`), and if not, why not.
Most values are a cold start: the job ran from the start, and that is a correct run. See [sessions.md](sessions.md).

| Reason | What happened | What to do |
|---|---|---|
| `resumed` | The job continued its saved conversation. | Nothing. |
| `absent` | No saved conversation: the first run on this key, or the last one saved nothing. | Nothing. |
| `expired` | The saved conversation was older than `PI_SESSIONS_TTL_DAYS`. | Raise it if conversations should last longer. |
| `conversation-too-old` | The conversation began longer ago than `PI_SESSION_MAX_AGE_DAYS`. | Raise it if conversations should run longer. |
| `resume-chain-too-long` | The conversation had been continued `PI_SESSION_MAX_RESUME_CHAIN` times in a row. | Raise it if longer chains are wanted. |
| `context-too-full` | The saved conversation already filled `PI_SESSION_MAX_CONTEXT_PCT` of its model's context window. | Raise it, or use a model with a larger window. |
| `compaction-summary-empty` | The saved conversation holds a compaction with an empty summary, so continuing would silently lose turns. | Check the cap that cut the summary call short. |
| `too-large` | The saved conversation was over `PI_SESSION_MAX_BYTES`. | Raise it if larger conversations are wanted. |
| `unparseable` | The saved file is not a pi session. It is rejected on every run until it is replaced or expires. | Remove the key's transcript from the store. |
| `not-a-regular-file` | The saved file is not a regular file (a link, for one). | Remove what stands at the transcript's name. |
| `key-not-a-directory` | The key's folder in the store is not a folder. | Remove what stands at the key's name. |
| `transcript-diverted` | The worker could not confirm the conversation was saved at its key. | Check what else writes into the store. |
| `venue-changed` | The conversation was written on another venue. | Run the trigger on one venue. |
| `pi-version-changed` | The job image runs another pi than wrote the conversation. | Nothing to fix. |
| `transcript-replaced` | The conversation changed while this job read it, usually another run saving a new one. | Nothing to fix. |
| `locked` | Another job was saving this key's conversation at the same moment, so this one was not saved. | Nothing to fix. |
| `promote-failed` | Saving the conversation failed: a full disk, or a permission change in the store. | Check the store's disk and permissions. |
| `disabled` | The trigger does not set `run.resume`. | Set it if runs should continue one conversation. |

## Recovery skipped reasons

A record's `recoverSkipped` says why a job whose trigger sets `run.recover` ran without recovery. The job still ran,
exactly as it would without the setting. See [durable-runs.md](durable-runs.md).

| Reason | What happened | What to do |
|---|---|---|
| `local` | A folder job is never recovered. | Nothing to fix: only forge jobs are. |
| `no-run-id` | The job's queue id could not be derived from its data. | Check the worker log. |
| `base-unprimed` | The checkpoint store could not take the run's base commit. | Check the store's disk and permissions. |
| `workspace-extensions` | The base commit holds `.pi/extensions/`, whose imports could load code the agent wrote. | Nothing to fix: such a repository is never recovered. |

## Plan reasons

A portfolio job's record carries `plan`: whether its priorities plan applied, and if not, why. See
[allocation.md](allocation.md) and [portfolio-manager.md](portfolio-manager.md).

| Reason | What happened | What to do |
|---|---|---|
| `plan-absent` | The job completed without writing a plan. | Check the flow, and the next report's first line. |
| `plan-not-portfolio` | A job that is not a portfolio job wrote a plan. | Run the plan from the flagged trigger. |
| `plan-oversize` | The plan file was too large. | Check the flow: a plan is a small file. |
| `plan-not-regular-file` | The plan was not a plain file. | Check the flow. |
| `plan-unreadable` | The plan file could not be read. | Check the worker log. |
| `plan-parse-error` | The plan file was not valid JSON. | Check the flow's output. |
| `plan-collect-error` | The worker could not tell what became of the plan; it may have applied. | Read the allocation audit file. |
| `plan-invalid` | The plan broke a rule of the plan format. | Read the audit file for the field and rule. |
| `delegation-off` | The envelope does not delegate allocation. | Turn delegation on if plans should apply. |
| `writer-not-allowed` | The envelope does not list this writer. | Add `portfolio-job` to its writers. |
| `envelope-mismatch` | This worker's envelope differs from the split's. | Make the workers' envelopes agree. |
| `plan-duplicate` | The same plan had already been applied. | Nothing to fix. |
| `plan-stale` | Another plan applied after the one this plan was written against. | Nothing to fix. |
| `plan-too-soon` | The plan came sooner than `minIntervalHours` after the last one. | Wait, or shorten the interval. |
| `plan-incomplete` | The plan left out a project or member it must name. | Read the audit file for what was missing. |
| `plan-busy` | Another plan or a revert was being applied at the same moment. | Run the portfolio job again if this plan should still apply. |

## Roadmap update reasons

A roadmap job's record carries `roadmapUpdate`: whether its update applied, was kept as a proposal, or was refused,
and if refused, why. See [roadmaps.md](roadmaps.md).

| Reason | What happened | What to do |
|---|---|---|
| `plan-absent` | The job completed without writing an update. | Check the flow. |
| `plan-not-roadmap` | The job's trigger no longer keeps this project's roadmap. | Run it from the trigger that does. |
| `plan-oversize` | The update file was too large. | Check the flow: an update is a small file. |
| `plan-not-regular-file` | The update was not a plain file. | Check the flow. |
| `plan-unreadable` | The update file could not be read. | Check the worker log. |
| `roadmap-no-project` | The project left projects.json while the job ran. | Nothing, if it is gone for good. |
| `roadmap-command-not-allowed` | The project stopped naming the command that wrote it (`roadmap.command`) while the job ran. | Name it again if its updates should apply. |
| `roadmap-off` | The project's roadmap was turned off while the job ran. | Turn it on again if updates should apply. |
| `roadmap-unreadable` | The stored roadmap could not be read; nothing was written over it. | Check the worker log and the roadmap audit file. |
| `plan-invalid` | The update broke a rule of the roadmap format; nothing applied. | The run page names the field and rule. |
| `plan-stale` | The roadmap changed after the update was written against it. | Nothing to fix. |
| `plan-too-soon` | The update came less than 10 minutes after the last one. | Nothing to fix. |
| `plan-busy` | Another write held the roadmap at the same moment. | Run the roadmap job again if this update should still apply. |
| `plan-collect-error` | The worker could not finish judging the update; nothing was written. | Check the worker log. |

## View proposal reasons

A job whose trigger sets `run.proposeViews` may propose one view of its project. Its record then carries `viewProposal`: whether
the proposal was kept, said nothing new, or was refused, and if refused, why. See [project-views.md](project-views.md).

| Reason | What happened | What to do |
|---|---|---|
| `view-oversize` | The view was larger than 8 KiB. | Check the skill: a view is a small file. |
| `view-not-regular-file` | The view was not a plain file. | Check the skill: the `view_propose` tool writes it. |
| `view-unreadable` | The view could not be read. | Check the worker log. |
| `view-invalid` | The view broke a rule; the run page names the field. | Check the skill. |
| `view-full` | 20 proposals were waiting on the project already. | Adopt or dismiss some. |
| `view-busy` | Another change held the project's views at the same moment. | Run the job again if its view should still be proposed. |
| `view-store-unread` | The project's views could not be read; nothing was written over them. | Check the worker log and Valkey. |

## Bundle skipped reasons

A record's `bundleSkipped` says why a job ran without its project's secret bundle. See [secrets.md](secrets.md).

| Reason | What happened |
|---|---|
| `manual` | A manual run: no trigger made it. |
| `chained` | A job queued by another job's `/outbox`. The grant was to the trigger, not to what its job queues. |
| `opted-out` | The trigger sets `run.secretBundle: false`. |
| `fork` | A pull request from another repository, and the bundle does not set `forkReviews`. |
| `head-unverified` | The forge would not say whose pull request this is, so it ran as a fork's. |

## Steering skipped reasons

A record's `steerSkipped` says why a job whose trigger sets `run.steer` could not receive messages. The job still ran.
See [steering.md](steering.md).

| Reason | What happened |
|---|---|
| `venue-copies` | The venue copies the job's files, and the job image cannot take messages another way. |
| `no-exit-key` | The job image cannot verify a delivery. |
| `no-transcript` | Nothing could read the delivery confirmations. |
| `no-inbox` | The run's inbox folder could not be made. |

## Egress proxy lost reasons

A record's `egressProxy.lost.why` says why the egress proxy was off the job's network at the end of the run and could
not be put back, or why its grant there did not hold. A proxy that no check could read at all is not among them: the
record says that as `egressProxy.unread`, since such a check cannot tell whether the proxy left. See
[egress.md](egress.md#the-shape).

| Reason | What happened |
|---|---|
| `connect` | The proxy could not be connected to the job's network again. |
| `proxy-address-unread` | The proxy's address on the job's network could not be read. |
| `grant-folder-unreadable` | The grant folder could not be read. |
| `stale-grant-unremovable` | A grant left at the proxy's new address could not be removed. |
| `grant-unwritable` | The job's private endpoint grant could not be written again. |
| `grant-unreadable` | The job's private endpoint grant did not read back through the proxy. |

## Live transcript skipped reasons

A record's `liveSkipped` says why a run had no live transcript, and so no live progress. See
[console.md](console.md).

| Reason | What happened |
|---|---|
| `venue-copies` | The venue copies the job's files and does not stream the transcript back. |
| `no-capability` | The venue streams the transcript only from a job image that declares it, and this one does not. |
| `no-exit-key` | The job image cannot verify a streamed transcript. |

### awaiting-approval

Approval requested. Reply /approve, /decline followed by an optional reason, or ask a question. Only an authorized reply can continue the saved run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-config-invalid

Stopped: the approval gate configuration is invalid. Check the trigger declarations and rebuild a matching worker and job image. Not retried.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-without-session

Stopped: approval gates need a persisted session. Check the session store and job image. Not retried.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-shadowed

Stopped: another extension registered the reserved approval tool. Remove the conflicting registration and run again. Not retried.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-decision-invalid

Stopped: the decision does not match the parked tool result. Check the retained session and request before starting another run. Not retried.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-author-missing

Refused: this approval reply has no authorized actor identifier. Reply through an authenticated operator surface or the forge. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-expired

Refused: this approval expired. Its durable decline is continued by the expiry job. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-expiry-invalid

Refused: the expiry job does not match a durable system decline. Check the approval store. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-host-mismatch

Refused: the saved approval session belongs to another worker host. Route the reply to that host. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-job-id-missing

Refused: the approval continuation has no queue identifier. Check the worker wiring. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-park-invalid

The approval request did not match a declared gate and saved session. No approval is armed. Check the runner and trigger declaration.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-pending

Refused: this run is waiting for an approval decision. Approve, decline, or ask a question before starting more work. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-policy-changed

Refused: the approval declaration changed. Start a new authorized run under the current trigger policy. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-policy-unavailable

Refused: the current approval declaration could not be read. Check the triggers file before trying again. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-request-conflict

The saved approval request conflicts with this conversation. No new approval is armed. Check the session and durable request.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-request-stale

Refused: this reply names an approval request that is no longer pending. Reload the current request before answering. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-request-unbound

Refused: this reply is not bound to the pending approval request. Reply again after the approval is published. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-state-conflict

Refused: the approval was already decided, consumed, or superseded. Check its recorded decision before starting another run. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-state-unavailable

The approval could not be saved durably. No approval is armed. Check the session store and Valkey before starting another run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-store-unavailable

Refused: this worker has no durable approval store. Check the worker configuration. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-finish-unavailable

The approval continuation ended but its durable completion could not be saved. Check Valkey and the request before starting another run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-session-not-saved

The approval conversation could not be saved. No approval is armed. Check the retained session before starting another run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-session-unavailable

Refused: the approved session could not be resumed. No approval can be transferred to a new conversation. Check the retained session and its limits.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### approval-target-pending

Another run on this item already waits for an approval, so the one this run asked for was not saved, and nothing it asked for was done. Decide the first one, then ask pi again.

Decide the approval that waits on the task's page, then start the task again: pi asks once more.

### approval-change-console

Refused: a change to a protected file is approved in the console, under its lines. Reply to ask for something else, or /decline. Not run.

Open the task in the console: Approve and apply stands under the lines.

### protected-change-refused

The run proposed a change to a protected file that could not be put to a person, several times in a row, so nothing was changed. Look at the run, and make the change yourself or ask again.

Read the run's transcript for the patch and why it was refused, then make the change yourself or start the task again.

### job-image-approval-gates-unsupported

Refused: the job image does not declare approval gates. Rebuild the job image with approval support. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### job-image-approval-auth-unsupported

Refused: approval gates need an image with authenticated runner exits (exitAuth). Rebuild the job image. Not run.

Check the current approval, its saved session, and the trigger declaration; reload before replying again.

### model-pool-unknown

Refused: no shared model pool has the name this automation draws from, in its project or in the common row. Nothing was spent.

What to do: Add the pool to triggers.json modelPools, or choose a pool that is there on the automation, then run it again.

### model-role-unknown

Refused: the requested model role is not declared in the reviewed role map. Nothing was spent.

What to do: Add or correct the role in triggers.json modelRoles, then run the trigger again.

### model-role-unheld

Refused: this host holds none of the requested model role's candidates (no key, sign-in or local server for any of them, or none the catalog prices). Nothing was spent.

What to do: Add a key or a sign-in for one of the role's candidates on this host, or list a model it holds among the role's candidates in triggers.json modelRoles, then run the trigger again.

### model-role-provider-conflict

Refused: the trigger's provider conflicts with its mapped role provider. Nothing was spent.

What to do: Remove run.provider or make it agree with modelRoles.

### model-agents-invalid

Refused: the base commit's agent definitions are invalid. Fix their frontmatter and retry. Not run.

What to do: Correct the base commit's .pi/agents frontmatter and run again.

### model-roles-invalid

Stopped: the job image could not read its reviewed model roles and agent definitions. Rebuild the image and check its job inputs. Not retried.

What to do: Check the reviewed role map, its effective 16-model ceiling, and the job image inputs.

### model-roles-shadowed

Stopped: another extension registered the reserved subagent tool, so reviewed model role resolution cannot be guaranteed. Remove the conflicting extension. Not retried.

What to do: Remove the conflicting subagent extension or staged package and run again.

### job-image-model-roles-unsupported

Refused: the job image does not declare modelRoles support. Rebuild it before running role-mapped jobs. Not run.

What to do: Rebuild the job image from a release that declares the feature, or set the trigger's `run.image` to one that does.

### job-image-subscription-roles-unsupported

Refused: the job image does not declare subscription role children, so its runner would start this job's subagent as a separate pi process, which the subscription refuses, and the job would stop at the first child call. Rebuild the image from a version that has this feature. Not run.

The job runs on a subscription and its scope has a role map. An image from this release runs such a job's role child
inside the runner, on the subscription it admitted; an older one starts it as a separate pi process, which cannot use
the subscription. No container started and nothing was spent. See [model roles](model-roles.md#on-a-subscription).

What to do: Rebuild the job image from a release that declares the feature, or set the trigger's `run.image` to one that does.

## Watch findings and investigations

### watch-cooldown

The finding arrived during its fingerprint cooldown. No additional investigation started.

What to do: Wait for cooldown to end or inspect the existing finding.

### watch-cap

The source, rule or active-fingerprint cap refused the finding before paid work.

What to do: Inspect the source and caps before changing the reviewed limits.

### watch-unmatched

The finding matched no reviewed watch rule. No investigation started.

What to do: Check the source and structured match fields.

### watch-ignored

The reviewed decision selected ignore. Only the decision was charged.

What to do: Inspect its probabilities and thresholds if the outcome was unexpected.

### decide-refused

The decision model or its bounded price was refused.

What to do: Use a known input-only priced decision model (not a Radius one) and a sufficient reviewed cap.

### decide-unanswered

The decision did not produce a usable answer; its reviewed human fallback applies.

What to do: Inspect the decision trace and the fallback issue.

### watch-reference-invalid

The queued watch reference does not identify the reviewed finding. No investigation started.

What to do: Check the producer and worker versions and submit a new authenticated finding.

### watch-config-changed

The reviewed watch rule changed or disappeared before pickup. No investigation started.

What to do: Review the current configuration and submit the finding again if still wanted.

### watch-window-pending

The digest window is still open. No investigation started.

What to do: Wait until the finding is due and inspect delayed queue health.

### watch-threshold

The completed digest did not reach its minimum count. No investigation started.

What to do: Inspect the digest counts and review the configured threshold.

### watch-evidence-expired

The private finding evidence expired or is unavailable. No investigation started.

What to do: Check evidence retention and queue delay before submitting a new finding.

### watch-issue-target-missing

The selected action needs a reviewed issue target that is unavailable.

What to do: Configure an explicit supported forge issue target.

### watch-trace-unavailable

The investigation trace could not be collected completely.

What to do: Check the trace store and collector; treat the investigation record as incomplete.

### watch-output-unavailable

The completed investigation output could not be collected safely.

What to do: Check the output files, schema and store before retrying.

### watch-project-mismatch

The watch source project differs from the resolved investigation folder project. Nothing was spent.

What to do: Correct the reviewed source and folder project pairing.

### roadmap-drive-off

A run the roadmap's drive queued was not started: by the time it was picked up, drive's real starts for its project were off, every project's drive was stopped, or the roadmap was no longer in drive mode. Nothing was spent.

What to do: Switch real starts on again on the project's Roadmap tab, or resume drive, if the run is still wanted; drive starts the item again at its next update.

### dispatcher-start-off

A run a learning automation asked for was not started: by the time it was picked up, a person had put that automation back in shadow or taken it off the list, every start was stopped, or what a person had let it start had changed. Nothing was spent.

What to do: Open the learning automation: What it may start says where each one stands. It starts again once a person lets it, at the next event it follows.

### watch-config-invalid

The job image refused its watch isolation marker or incompatible integrations.

What to do: Use a current watch-capable image and read-only reviewed configuration.

### watch-issue-cap

The source reached its durable watch issue identity limit before calling the forge.

What to do: Inspect existing issue mappings and reduce fingerprint cardinality.

### watch-issue-uncertain

An earlier attempt to create this issue got no answer, and a search of the forge did not find it; no other was created.

What to do: Nothing is needed: the next finding looks for it again, and creates it once an hour has passed since that attempt and the forge says it is not there. If it stays, check that the worker may create issues in that repository.

### watch-issue-close-policy-changed

The quiet-close policy changed before the issue could be closed.

What to do: Inspect the current reviewed rule and issue status.

### watch-issue-close-raced

A new finding arrived during issue closure; the host reopened the issue.

What to do: Inspect the ongoing incident and its latest count.

### watch-issue-close-uncertain

The forge outcome of quiet closure is uncertain.

What to do: Inspect the issue on the forge and retry reconciliation.

### job-image-watch-unsupported

The job image does not declare read-only watch isolation. The investigation was refused.

What to do: Rebuild the image from a watch-capable release or select a compatible reviewed image.

### watch-board-invalid

The proposed watch board failed its inert block schema or trace provenance checks. The previous board remains.

What to do: Inspect the proposal and produce a schema-valid board with trace references.

### watch-board-oversize

The proposed watch board exceeded 16 KiB. The previous board remains.

What to do: Reduce the proposal before producing another board.

### watch-unavailable

The worker could not resolve the watch reference safely. No investigation started.

What to do: check watch runtime configuration and worker availability.

### watch-query-credential-missing

A reviewed log query requires a host credential that is unavailable. No investigation started.

What to do: configure the named read-only query credential on the worker host.

## Question grouping

### question-group-unavailable

Question grouping is not configured on this worker.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-config-changed

The reviewed question grouping settings changed.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-source-expired

The private source for this question expired.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-source-unavailable

The private source for this question could not be read.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-source-oversize

The private source exceeds the grouping input limit.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-candidates-expired

A group exemplar expired, so matching would be incomplete.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-limit

The repository has reached the bounded candidate group limit.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-stale

The question groups changed while a job was being prepared.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-refused

Stopped: the reviewed grouping model or private input could not be used. Check Zero touch status. Not retried.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-unanswered

Stopped: the classifier returned no confident grouping. Check Zero touch status. Not retried.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### question-group-output-invalid

The grouping result did not satisfy the closed result contract.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### job-image-question-grouping-unsupported

The job image does not declare isolated question grouping.

What to do: Check the Zero touch grouping status and reviewed configuration before trying again.

### dispatcher-unavailable

The dispatcher could not decide this event: dispatchers are not wired on this worker, its settings could not be read, or its state was unavailable. No call was made, or none can be shown.

What to do: Upgrade every worker to one release, check the settings file and Valkey, and read the dispatcher's journal.

### dispatcher-config-changed

The dispatcher was removed, changed its mode, or stopped naming the event's watch rule after the event was admitted, or a workflow's dispatcher changed its workflow block since the workflow started. No call was made.

What to do: Read the dispatchers block in the triggers file; a later event is decided by the dispatcher as it stands.

### dispatcher-paused

A person paused the dispatcher. The event is journaled as paused and no call was made.

What to do: Resume the dispatcher on its page in the console when its decisions should start again.

### dispatcher-day-limit

The dispatcher's own day limit (decisions or dollars) was reached, so the event was journaled as capped. No call was made.

What to do: Raise limits.decisionsPerDay or limits.maxUsdPerDay in the dispatchers block, or wait for the next UTC day.

### dispatcher-replay

The event was already decided, closed or is gone, so this pickup made no second call.

What to do: Nothing to do: each event is decided at most once.

### workflow-replay

The workflow was already at another step, finished or gone, so this pickup ran no second step.

What to do: Nothing to do: each step of a workflow runs at most once.

### workflow-expired

The workflow passed its whole-workflow age bound (workflow.limits.maxAgeHours), so its next step did not run. Nothing was spent on it.

What to do: Raise maxAgeHours in the dispatcher's workflow block if workflows should live longer; the next event starts a new one.

### workflow-steps-spent

The workflow ran as many steps as workflow.limits.maxSteps allows, so it stopped for a person before another.

What to do: Read its steps on the dispatcher's page, then cancel it, or raise maxSteps and resume it.

### workflow-spend-bound

Another step's cap would have passed the workflow's dollar bound (workflow.limits.maxUsdPerWorkflow), so it stopped for a person before the step.

What to do: Read its steps and spend on the dispatcher's page, then cancel it, or raise maxUsdPerWorkflow and resume it.

### workflow-wakes-bound

The workflow woke more often in an hour than workflow.limits.maxWakesPerHour allows, so it stopped for a person.

What to do: Check what keeps waking it on the dispatcher's page, then resume or cancel it.

### workflow-step-failed

The workflow's step did not complete (it failed, was stopped, or was refused before its container), so the workflow stopped for a person. A step that ran keeps its whole cap spent.

What to do: Read the step's run, then resume the workflow or cancel it.

### workflow-wait-unproven

The step left a wait file, but its run's signed exit line did not carry the file's digest, so the host did not trust it and the workflow stopped for a person. The step's whole cap stays spent.

What to do: Rebuild the job image if it does not declare dispatcherWorkflow; otherwise read the step's run, then resume or cancel the workflow.

### workflow-wait-invalid

The step asked for a wait outside its reviewed workflow (a time out of range, an event it does not name, an oversized checkpoint or an unknown field), so the workflow stopped for a person.

What to do: Read the step's run; the reviewed waits are in the dispatcher's workflow block. Resume or cancel the workflow.

### workflow-cancelled

A person cancelled the workflow. Its checkpoint was deleted and no later step runs.

What to do: Nothing to do; the next event its dispatcher's inputs admit starts a new workflow.

### workflow-reference-invalid

The queued workflow step reference was malformed, or its job was resolved by an earlier build. No step ran.

What to do: Nothing to do unless it repeats; then check what writes to the job queue.

### workflow-job-lost

The workflow's step was running when its worker stopped, and no job for it was left, so the workflow stopped for a person with the step's hold kept: there is no proof the step was not paid for, and it is never replayed.

What to do: Read the step's run if it has one, then resume the workflow or cancel it.

### job-image-dispatcher-workflow-unsupported

The job image does not declare workflow dispatcher steps, so its runner could not offer dispatcher_wait or prove a wait. No container started and nothing was spent.

What to do: Rebuild the job image from this release (it declares dispatcherWorkflow), then resume the workflow on its dispatcher's page.

### dispatcher-reference-invalid

The queued dispatcher reference was malformed. No call was made.

What to do: Nothing to do unless it repeats; then check what writes to the job queue.

### council-unavailable

The council could not be held (issue #1240): its record could not be read, or this worker cannot run one. No member was asked,
and the request waits for a person.

What to do: Check the worker's connection to Valkey and that every worker runs this release.

### council-not-needed

This council already ended, or another attempt started it, so no member was asked again.

What to do: Nothing to do.

### council-taken-over

A person decided the request first, or it ended, before any member was asked. Nothing was spent.

What to do: Nothing to do.

### council-request-changed

The request, or the project's council settings, changed before any member was asked. Nothing was spent, and the request as it
stands waits for a person.

What to do: Nothing to do.

### council-trigger-changed

The trigger the request was asked under changed, or is gone, before any member was asked, so no vote could stand. Nothing was
spent, and what becomes of the request is the trigger's to say. The council's record says `request-changed`, with this reason.

What to do: If the change was meant, nothing. Else put the trigger back as it was.

### council-no-files

Nothing of `AGENTS.md` or `README.md` would have reached the members, so they would have known nothing of the project: neither
could be read at the commit the run worked from, or the request and the notes left no room. Nobody was asked and nothing was
spent. The council's record says `thin-context`.

What to do: Give the repository an `AGENTS.md` or a `README.md` that is a plain file, not a link, of at most 64 KB. If it has
one, shorten the council's notes. See [councils](council.md#what-it-looks-at).

### council-no-class

The decision model the council names is none this worker can ask, so nothing would have said what kind of thing a roadmap's
request is. Nobody was asked and nothing was spent. The council's record says `no-class`.

What to do: Check the council's `decisionModel`: a decision model this worker has an entry and a key for. See
[councils](council.md#the-roadmaps-requests).

### council-day-cap

The project's councils have no room left in their day for another, so this one did not start and nothing was spent. Its
record says `cap-reached`.

What to do: Raise `dayUsd` in the project's `council`, or wait for the next UTC day. See [councils](council.md#what-it-costs).

### council-late

The council waited more than 6 hours for a slot, so it was not held. Nothing was spent.

What to do: Check what holds the job queue: a full host or a paused worker.

### council-refused

The council's input, or one of its members' models, could not be used in the job image, before any call. Nothing was spent,
and the request waits for a person.

What to do: Check that each member's model in the project's `council` is a chat model the job image knows.

### council-over-cap

What every member is asked first, the reading of what the request is about and one member's vote could together cost more than the whole
council may, so no member was asked and nothing was spent. The council's record says `cap-reached`, and the request waits for a person.

What to do: Raise `maxCostUsd` in the project's `council`: the job's log says what it needs to start (`council_over_cap`,
`needsMicros`, in millionths of a dollar). Or put the member on a cheaper model, or on one at Anthropic's, Google's or OpenAI's
own API: a member that thinks is counted there at the cap its vote is given, and at any other provider at all its model can
write. See [councils](council.md#what-it-costs).

### merge-review-invalid

The queued merge review was malformed, or this worker cannot prepare one. No call was made.

What to do: Nothing to do unless it repeats; then check what writes to the job queue.

### merge-review-grant-changed

The trigger no longer grants the run a review (issue #834), so none was made. The merge gate's next look judges the run
by the trigger as it stands.

What to do: Nothing to do: the trigger as it stands decides.

### merge-review-same-change

The pull request's newest commit is the change an earlier review judged with only the default branch brought in (issue #1568), so
that review's verdict stands for it ([what the same change is](follow-ups.md#the-same-change-is-reviewed-once)). No container
started, and nothing was spent.

What to do: Nothing to do.

### merge-review-not-needed

The merge gate no longer needs this review (issue #834): it already settled, for example its deadline passed while it
waited for a slot, or the gate is switched off (`PI_MERGE_GATE=off`). None was made, and nothing was spent.

What to do: Nothing to do.

### dispatcher-backlog-full

As many of the dispatcher's events wait for a decision as it may hold open, so this one was journaled as refused. No call was made.

What to do: Check that workers are picking up jobs; the dispatcher admits again once its open events are decided.

### model-pool-check-unavailable

Model pool checks are not wired on this worker. No call was made.

What to do: Upgrade the worker to the console's release, then start the check again from Models.

### model-pool-check-stale

The trigger row changed since the check was previewed, or no longer holds the candidate in its random pool. No call was made.

What to do: Open Models and preview the check again against the row as it is now.

### model-pool-check-refused

Stopped: the model pool check's model or input could not be used in the job image, before any call. Not retried.

What to do: Check that the candidate is a chat model the job image knows, then start the check again.

### job-image-model-pool-check-unsupported

The job image does not declare model pool checks, so it could not make the one capped call. No container started and nothing was spent.

What to do: Rebuild the job image from this release.


### agent-cancel

A delegated agent stopped this run through the bounded control surface. It is cancelled, not retried, and does not
count as a person’s intervention. An interactive tool proposal that a person confirms uses the human cancellation
origin instead, even though the tool’s audit actor is agent.

What to do: review the agent’s audit record before starting replacement work.

### answer-draft-refused

The reviewed answer-draft inputs or restricted execution profile could not be admitted. No answer was sent.
An absent, unsafe, oversized or invalid UTF-8 flow also refuses; the worker does not silently substitute a generic
flow. A known credential in source/flow/draft text is refused before it can become a cited proposal.

What to do: check the hand-written answer rule, committed flow and source run. The parked question still needs a
person. See [answer-rules.md](answer-rules.md).

### answer-draft-config-changed

The reviewed answer configuration, retained source or forge identity changed before the draft could be used. This is a determinate refusal,
not permission to replay an earlier rule.

What to do: review the current rule and answer the parked question as a person.

### answer-draft-unavailable

The draft’s private source or state could not be read or published. No answer was sent. Detailed store failures
remain separate from a source that has passed to a person.

What to do: check the deployment’s store and retained sources. Do not repeat a paid job merely to repair a metric.

### job-image-package-canary-unsupported

The job image does not declare package canaries, so it could not report whether the candidate loaded. No container started and nothing was spent.

What to do: rebuild the job image from this release. See [job-image.md](job-image.md).

### job-image-answer-draft-unsupported

The selected image does not declare the restricted, authenticated `answerDraft` capability. No draft container
starts and nothing is spent.

What to do: rebuild and verify the job image before enabling answer rules. See [job-image.md](job-image.md).

## Subscription connections and quota

See [subscription authentication](subscription-auth.md) for the owning-host commands, audited profiles and quota rules.

### auth-policy-invalid

Stopped before starting: the configured subscription connection cannot authorize this job (auth-policy-invalid). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-policy-google-client

Stopped before starting: the subscription connection policy has a Google AI Ultra row whose `client` is missing or malformed (auth-policy-google-client), so it cannot authorize any job on this host. No container was started and nothing was spent.

What to do: Set the row's `client` to "pi" (pi's own Google client) or to your own Google Desktop client `{ "id", "secret" }`, as docs/subscription-auth.md says, then run `pi-dispatch auth status` on the connection owner host.

### auth-policy-next-terms

Stopped before starting: the subscription connection policy lets work go on with the next login without saying that a person read the plans' terms (auth-policy-next-terms), so it cannot authorize any job on this host. No container was started and nothing was spent.

What to do: Read the terms of the plans on that list. Where they allow it, set `acceptsNextLoginTerms: true` beside its `logins`; else take the list out of `next`.

### auth-policy-credit

Stopped before starting: the subscription connection policy has a login whose included credit is not one (auth-policy-credit), so it cannot authorize any job on this host. No container was started and nothing was spent.

What to do: Give that login's `credit` its `usd`, `renews`, `nextBilling`, a `key` no other login names and `confirmsNoPaidCredits: true`. Only a Claude or a ChatGPT login has one. Else take `credit` out.

### auth-policy-unpaid-terms

Stopped before starting: the subscription connection policy has a Google AI Ultra row that does not accept Google's Unpaid Services terms (auth-policy-unpaid-terms), so it cannot authorize any job on this host. No container was started and nothing was spent.

What to do: Read Google's Unpaid Services terms (Google may log and review the plan's prompts and responses), then set `acceptsGoogleUnpaidServicesTerms: true` on the row, or take the row out of the policy.

### auth-adapter-unsupported

Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-unsupported). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-adapter-unapproved

Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-unapproved). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-owner-host

Stopped before starting: the configured subscription connection cannot authorize this job (auth-owner-host). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-adapter-unavailable

Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-unavailable). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-capability-unsupported

Stopped before starting: the configured subscription connection cannot authorize this job (auth-capability-unsupported). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-endpoint-unsupported

Stopped before starting: the configured subscription connection cannot authorize this job (auth-endpoint-unsupported). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-model-not-offered

Stopped before starting: the model is not one the configured subscription connection offers (auth-model-not-offered): a ChatGPT sign-in reaches only the models of its Codex catalog, and a Google AI Ultra sign-in only the plan's four models. No container was started and nothing was spent.

What to do: Name a model the connection offers (`pi-dispatch doctor` lists them under the connection), or bind the provider to an API key instead.

### auth-reauth-required

Stopped: the login this run uses was no longer accepted by its provider, or needs a person's sign-in again (auth-reauth-required). No other login and no API key took its place. A job whose login is signed out before it starts waits, at no cost, for a person to sign in, for up to seven days ([login-sign-in-expired](#login-sign-in-expired)).

What to do: Sign in on the machine that has the login (the console's sign-in, or `pi-dispatch auth login <connection>`; `pi-dispatch auth status` lists them), then start the work again.

### auth-connection-missing

Stopped before starting: the login this job uses is not one this host has for that provider (auth-connection-missing). No other login and no API key took its place. No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the host: its logins are the rows of its subscription connections file. Add the login there and sign it in, or let the job use one that is there.

### login-automation-changed

Stopped before starting: the automation that asked for this run is gone or was changed since, and it may have chosen the login that pays for it. No other login and no API key took its place. No container was started and nothing was spent.

What to do: Look at the automation as it is now. When it should still do this work, start it again: a new run takes the login the automation names today.

### login-project-unknown

Stopped before starting: this machine does not know the project whose council this is, so it cannot tell which login pays for it. No container was started and nothing was spent.

What to do: Put the project back in projects.json on this machine, or copy the file from the machine that has it, and ask the council again.

### login-pin-missing

Stopped before starting: this run was started on a login before, and the note of which one is gone or damaged. It does not go on with another one. No container was started and nothing was spent.

What to do: Start the work again as a new run, which chooses its login anew. After a restore of Valkey, check that the `dispatch:job-logins:*` keys came back with the queue.

### login-not-allowed

Stopped before starting: the login this run would use is not one its project lets it use (login-not-allowed). No other login and no API key took its place. No container was started and nothing was spent.

What to do: Look at both choices: the automation's login, on its Edit tab, and the project's, on its Settings. An automation can choose from the logins its project is held to and not from others. Change one of them, then start the work again.

### login-group-unknown

Stopped before starting: this work is held to a group of logins that does not exist, or that is a group of another provider (login-group-unknown). No other login and no API key took its place. No container was started and nothing was spent.

What to do: Make the group again under Connections, Subscriptions, or choose another one for the project or the automation that names it, then start the work again. In the file it is `loginGroups` in triggers.json.

### auth-refresh-uncertain

Stopped: the renewal of the login this run uses was cut short, and repeating it could end the sign-in, so a person must sign in again (auth-refresh-uncertain). No other login and no API key took its place. A job whose login is in this state before it starts does not end: it waits, at no cost, until a person signs in.

What to do: Sign in on the machine that has the login (the console's sign-in, or `pi-dispatch auth login <connection>`; `pi-dispatch auth status` lists them), then start the work again.

### auth-store-unavailable

Stopped before starting: the configured subscription connection cannot authorize this job (auth-store-unavailable). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-snapshot-too-short

Stopped before starting: the configured subscription connection cannot authorize this job (auth-snapshot-too-short). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-route-unbounded

Stopped before starting: a route this job may take has no bound. A subscription route needs a finite model allowlist; explicit `run.auxiliaryModels` also need exact entries in it and a positive `run.maxCostUsd`; and a random pool whose candidates mix subscription and API-key billing on the worker's host needs a positive `run.maxCostUsd` on its own trigger, or `"none"` there, since its draw may spend an API key. That cap bounds the calls that can be billed: an API-key draw, and a draw on a connection with paid extra usage; a draw on a subscription without paid extra usage is not counted against it ([what the cap counts](costs.md#what-the-cap-counts)). No container was started and nothing was spent.

What to do: For a random pool, set a positive `run.maxCostUsd` on the trigger (the deployment's `maxCostUsd` alone does not count), or [`"none"`](triggers.md#no-limit) to let the pool spend with no cap of its own, or keep the pool in one billing class; `pi-dispatch doctor` on the worker names the trigger. See [random pools](triggers.md#choosing-randomly-from-a-reviewed-pool). Otherwise run `pi-dispatch auth status` on the connection owner host and check its adapter, quota and finite model policy.

### auth-venue-unsupported

Stopped before starting: the configured subscription connection cannot authorize this job (auth-venue-unsupported). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-adapter-disabled

Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-disabled). No container was started and nothing was spent.

What to do: This job goes without the connection's adapter, so reconnecting cannot help. Take the adapter's package off the trigger's `run.excludeExtensions`. `"packages": false` does not leave it out. `pi-dispatch auth status` on the connection owner host names the adapter.

### auth-credit-cap-required

Stopped before starting: the configured subscription connection cannot authorize this job (auth-credit-cap-required). No container was started and nothing was spent.

The connection allows paid extra usage (`extraUsageCreditMicros`), so any of its calls may be billed: the job needs a per-job dollar cap no larger than that credit, and its calls count against the cap and the dollar windows. A connection without paid extra usage needs no cap for its calls, which are not counted ([what the cap counts](costs.md#what-the-cap-counts)).

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-binding-changed

Stopped before starting: the configured subscription connection cannot authorize this job (auth-binding-changed). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### auth-model-unverified

Stopped before starting: this subscription connection has no verified physical model and endpoint for the requested route. No container was started and nothing was spent.

What to do: Use a supported pinned model on the connection's direct provider endpoint and check the reviewed model list.

### auth-usage-unavailable

Stopped before starting: the subscription usage and paid-overage state could not be established. No container was started and nothing was spent.

What to do: Run `pi-dispatch auth usage` for this connection on its owner host; check authentication and the bounded usage endpoint before retrying.

### login-sign-in-expired

The login this job's AI model runs on was signed out, and nobody signed in to it for seven days. The job was not started. No other login and no API
key took its place, and the wait itself cost nothing. An earlier try of the same job may have run before it: its log and its cost are in the run's
record, which also names the login.

What to do: sign in to that login on the machine that keeps it, in the console or with `pi-dispatch auth login <connection>`. Then run the job again: Retry
on its run, or the work anew. It has seven days again. See [which work uses which login](subscription-auth.md#which-work-uses-which-login).

### plan-credit-closed

This run started on the [API credit that comes with a plan](subscription-auth.md#the-credit-that-comes-with-a-plan), and a run never changes what pays for
it. Since then the credit was closed in a way only a person can end: it is no longer set up or no longer for this work, its key is gone or was refused, or
what was spent of it is not known. Nobody opened it for seven days, so the run was not started again. The wait itself cost nothing.

What to do: look at what the earlier try left. Then look at the credit of the login in the run's record, on the machine that keeps it
(`pi-dispatch auth credit`). Retry goes on with the credit alone; the work anew asks the plan first.

### subscription-usage-unread

How much of the subscription this job's AI model runs on is used could not be read for six hours. The job was not
started, because without that reading nobody can say whether the plan or its paid extra usage would pay. The wait itself
cost nothing. An earlier try of the same job may have run before it: its log and its cost are in the run's record.

What to do: if an earlier try ran, look at what it left. Then run `pi-dispatch auth usage` for the connection on its owner host. It says what the provider answers. Then
run the job again. See [when the usage cannot be read](subscription-auth.md#when-the-usage-cannot-be-read).

### subscription-quota

Stopped before starting: the configured subscription connection cannot authorize this job (subscription-quota). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### subscription-extra-usage

Stopped before starting: the configured subscription connection cannot authorize this job (subscription-extra-usage). No container was started and nothing was spent.

What to do: Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate.

### job-image-subscription-auth-unsupported

Refused: the job image does not declare the subscription authentication this job's connection needs, so it cannot verify the admitted access snapshot, community adapter or final request cost, or carry the connection's token. Rebuild the image from a version that has this feature. Not run.

What to do: Rebuild the job image from a release that declares the feature, or set the trigger's `run.image` to one that does. A job on a Google AI Ultra connection needs `googleAiUltraAuth`, `subscriptionLease` and `credentialRefresh` beside `subscriptionAuth`.

### subscription-stale-binding

Stopped before starting: this subscription admission used an obsolete connection owner or credential generation. No container was started and nothing was spent.

What to do: Reload connection status on its owner host and retry through the current reviewed binding; do not copy an old credential snapshot.

### subscription-observation-required

Stopped before starting: a measured provider throttle invalidated this subscription connection's cached quota and paid-overage observations. No new container was started and nothing was spent on this admission.

What to do: Refresh usage on the connection's owning host before retrying. A provider throttle alone does not prove that the subscription plan is exhausted.

### auth-mixed-billing

Stopped before starting: this job's finite model routes mix a bound subscription connection with an unbound API billing route. A list whose job began on a plan ends here too, where somebody changed since what runs its models and only an API key is left for it. No container was started and nothing was spent.

What to do: Keep a fixed model, its fallback routes and its decision roles within one billing class, or use a separate job with only unbound API routes. A subscription fallback cannot spend an API key. A random pool may mix the two classes under a positive `run.maxCostUsd` on its trigger, or [`"none"`](triggers.md#no-limit) there, each draw billing its own candidate's class ([random pools](triggers.md#choosing-randomly-from-a-reviewed-pool)); a worker from before that refuses such a pool with this reason, so upgrade it. Where a list began on a plan, start the job again: a new job goes by the choices as they are now.

### auth-adapter-conflicting

Stopped before starting: the staged packages contain competing reviewed Claude subscription adapters. No container was started and nothing was spent.

What to do: Keep exactly one reviewed Claude adapter in pi-packages.json, restage with `pi-dispatch import-pi --with-packages`, and check the selected connection's root and digest before retrying.

### local-event-invalid

The queued command metadata does not match its reviewed trigger. Check that the receiver and worker run the same release. Nothing was spent.

### local-event-unavailable

This worker has no local event admission service. Upgrade and restart the named worker. Nothing was spent.

### local-event-wrong-worker

The local job belongs to another named worker. Route it to the trigger's `run.worker`. Nothing was spent.

### local-event-trigger-changed

The reviewed trigger was removed or changed while the command waited. A new matching event uses the current definition. Nothing was spent.

### local-event-config-invalid

The triggers file is invalid. Repair it before sending another matching event. Nothing was spent.

### local-event-superseded

This queued generation no longer owns its trigger signal. Inspect the current generation on the trigger page. Nothing was spent.

### local-folder-changed

The local folder changed identity between admission and preparation. Check its links and send a new event. Nothing was spent.

### model-selection-no-candidate

No model in the reviewed random pool can run safely. No container started.

Review the pool, allowed models, catalog, credentials, prices and egress; the worker logs a fixed reason for each rejected candidate.

### model-selection-state-unavailable

The durable model choice is missing or invalid, so this run cannot choose again safely.

Restore consistent queue and selection state, or create a fresh run after checking whether the original attempt ran.

### model-selection-policy-changed

The saved choice or random pool is no longer authorized by the current policy.

Review the pool and allowed models, then create a fresh run if the changed policy is intended.

### model-selection-continuation-unavailable

The original model cannot be bound to the saved continuation. Nothing was spent.

Inspect the parked or approval request and its saved session; do not replace its model by retrying a different pool.

## File secrets

### job-image-secret-files-unsupported

Refused: the job image does not declare secret files, so it cannot verify their owner, permissions and paths. Rebuild the image from a version that has this feature. Not run.

Rebuild the job image from a release that declares the feature, or set the trigger's `run.image` to one that does.

### secret-file-name-invalid

Refused: a file secret has an unsafe or unsupported file name. Use a portable environment name of at most 128 characters, excluding reserved device names. Not run.

Use a portable environment name of at most 128 characters, excluding reserved device names.

### secret-file-name-conflict

Refused: file secret names differ only by letter case, so they cannot be staged safely on every worker. Give them distinct names in the triggers file. Not run.

Give each file secret a distinct name, ignoring case.

### secret-file-endpoint-conflict

Refused: a secret cannot be delivered both as a file and as a bundle endpoint credential. Give them separate variable names in the triggers file. Not run.

Use distinct names for file secrets and endpoint credentials.

### secret-files-unusable

Stopped: the job could not verify its secret files, their ownership or their private permissions. Check the container mounts and rebuild the image. No agent call was made. Not retried.

Check the job mounts, ownership and permissions, then rebuild the image if needed.

### secret-files-placement-unsafe

Refused: the jobs directory overlaps a local workspace, skills source or global pi overlay. Keep PI_JOBS_DIR disjoint from every job-visible source. Nothing was spent.

Move PI_JOBS_DIR or narrow the local folder, skills source or global overlay; neither may contain the other, including through aliases.

## Resident refusal reasons

A [resident](residents.md) that cannot start shows `refused` with one of these words, in `pi-dispatch resident list`,
in doctor and in its status. Nothing was started and nothing was spent; the worker asks again, after 5 seconds and
then longer, at most a minute apart.

| Reason | What happened | What to do |
|---|---|---|
| `credentials-not-built` | A worker of an earlier release, which did not run a resident's credentials, refused an entry that names them. | Run this release on the entry's worker. |
| `console-not-local` | The [Assistant](fleet-chat.md)'s worker is not on the console's host: the console's address (`PI_CONSOLE_LISTEN`) is not a loopback address or a unix socket, or the console's tokens file is not on this host. Its worker makes its console token in the console's own tokens file and never sends it off the host. | Name the console host's worker in the entry's `worker`. |
| `egress-host-not-allowed` | A host in the entry's `egress` is not on the allowlist. | Add it to `egress-allowlist.conf`, or remove it. |
| `egress-provider-host` | A writer lists a host where a provider's models are served. | Remove that host: a writer holds no model key. |
| `private-endpoint-unknown` | The entry names an endpoint `private-endpoints.json` does not declare. | Declare it, or remove it. |
| `day-hold-above-cap` | The entry's `dayHoldUsd` is above `PI_DAILY_COST_USD`. | Lower the hold. |
| `size-above-max` | The entry's `memory` or `cpus` is above `PI_RESIDENT_MAX_MEMORY` or `PI_RESIDENT_MAX_CPUS`. | Lower the size, or raise the maximum. |
| `project-unknown` | The entry's `project` is not in the projects file. | Add the project, or remove it. |
| `folder-overlap` | Its folder or an exchange directory is, holds or lies inside a deployment folder, a trigger's folder or another resident's. | Move it apart. |
| `folder-unreadable` | One of those paths could not be read for a reason other than its absence. | Let the worker's account read it. |
| `host-budget` | One job of the default size would no longer fit beside it on this host. | Free room on this host, or make it smaller. |
| `egress-not-ready` | The running proxy cannot hold a resident to its hosts yet: its include or its helper is from before residents. | `pi-dispatch up`, then `pi-dispatch egress render` and the reload it prints. |
| `egress-off` | `PI_EGRESS=0`: residents need the egress policy. | Turn the policy on. |
| `image-capability` | The image does not declare the `resident` capability, or what it needs. | Build it from this release's job image. |
| `image-missing` | This host does not hold the image, and the worker never pulls one. | Build or pull it on this host. |
| `venue-unsupported` | This worker does not run the entry's venue. | Add it to `PI_BACKENDS`. |
| `runtime-unavailable` | The venue's runtime did not answer, or would not run it as a job would run. | Check the venue with `pi-dispatch doctor`. |
| `history-unwritable` | Its audit row or its record could not be written, and a start never goes ahead without them. | Let the worker write its logs folder. |
| `residents-dir-unwritable` | `PI_RESIDENTS_DIR` could not be made or is not this account's. | Point it at a folder this account owns. |
| `pause-unreadable` | The queues' pause flags or the residents' pauses could not be read, and a start never goes ahead on a guess. | Check Valkey. |
| `lease-unreadable` | The resident's lease could not be taken because Valkey did not answer. | Check Valkey. |
| `run-args-refused` | The worker would not build the resident's container on its venue: on Podman a resident runs with its user mapped and the venue gave no user to map, or a path could not be mounted. | Check the venue's job user with `pi-dispatch doctor`, and the entry's paths. |
| `model-unknown` | A listed model is in neither the catalog nor the overlay's `models.json`, or pi would not load that file. A Radius decision model is never in the catalog. | List a model pi knows, or fix `models.json`. |
| `model-unpriced` | The runner's cost bound cannot price a listed model: a classifier must be priced on input only with a known context window, and a chat model needs a priced api. | List a model the bound prices. |
| `model-fallback-unlisted` | A listed model declares server-side fallbacks the list does not name. | Add them to `models`, or list another model. |
| `model-overlay-unreadable` | The overlay's `models.json` could not be read just now. | Nothing: the worker asks again. |
| `secret-profile-unknown` | The entry's `secretsProfile` is not declared, or its resolver is not an executable file. | Declare it in `PI_SECRET_PROFILES` or the settings overlay. |
| `secret-profile-ambiguous` | The profile is declared in both `PI_SECRET_PROFILES` and the settings overlay. | Keep one of them. |
| `secret-name-reserved` | A key the entry declares is on `PI_FORWARD_ENV`, which already sets it. | Remove one of the two. |
| `secret-unresolved` | The resolver refused a reference the entry declares, or printed nothing for it. | Run the resolver by hand against that reference. |
| `secret-resolver-unreachable` | The resolver could not reach its store. | Nothing: the worker asks again. |
| `provider-unconfigured` | A listed model's provider has no declared key and no API key in the worker's environment, or its key is a subscription login. | Declare its API key in `secrets`, or set it for the worker. |
| `dollar-cap` | A dollar window would not take the segment's reservation. | Wait for the window, or raise the cap that refused it. |
| `budget-unreadable` | The segment's hold could not be reserved because Valkey did not answer. | Check Valkey. |
| `dollar-windows-too-many` | The segment's hold would cover more dollar windows than one hold's record keeps (60). A resident's own windows come to at most 27, so this is a defect. | Report it, with the worker's `resident_reserve_too_wide` log line. |
| `forge-profile-unknown` | A writer's `forge.profile` is not in `PI_RENEWABLE_PROFILES`, or its resolver is not an executable file. | Declare it there, with the path of your own App's resolver. |
| `forge-resolver-unreachable` | The renewable resolver did not answer: it exited 1, timed out or could not be started. | Nothing: the worker asks again. |
| `forge-token-refused` | The renewable resolver exited 2, or printed what the worker refuses: not one JSON object of `token` and `expiresAt`, not an installation token (`ghs_`), one that runs out within two minutes or more than 65 minutes ahead, or a credential pi-dispatch itself holds. | Run the resolver by hand with the resident's name; the worker's `resident_forge_refused` log line names the rule. |
| `credential-expired` | A running writer's token could not be renewed before it ran out, so the resident was stopped. | Run the resolver by hand: the worker starts it again once a start's resolve answers. |
| `model-endpoint-undeclared` | A listed model's server, its `baseUrl` in the overlay's `models.json`, is on a port other than 443, and neither `model-endpoints.json` nor a private endpoint the entry names covers that host and port, so its calls would be refused by the egress proxy. | Declare the server in `model-endpoints.json`, then run `pi-dispatch egress render` and the reload it prints. |
| `egress-grant-too-long` | The resident's hosts, its private endpoints and the model endpoints its models dial come to more than the 14 lines its egress grant holds. | List fewer hosts or endpoints in the entry. |
| `starter-missing` | The desk's starter has no `desk/` folder in the deployment's `starters/` folder on its worker's host: it was never applied there, or it was undone. | Apply the starter in the console on that host ([starters](starters.md)), or delete the desk's entry. |
| `auth-reauth-required` | The resident's ChatGPT or Claude sign-in needs signing in again, or its binding changed since the lease. | Sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`); the worker starts it again. |
| `auth-connection-missing` | The login the resident uses is not in its host's connections file. | Add the login there and sign it in, or let the entry use one that is there. |
| `auth-refresh-uncertain` | The resident's ChatGPT or Claude sign-in needs signing in again, or its binding changed since the lease. | Sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`); the worker starts it again. |
| `auth-snapshot-too-short` | The resident's ChatGPT or Claude sign-in needs signing in again, or its binding changed since the lease. | Sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`); the worker starts it again. |
| `auth-binding-changed` | The resident's ChatGPT or Claude sign-in needs signing in again, or its binding changed since the lease. | Sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`); the worker starts it again. |
| `subscription-stale-binding` | The resident's ChatGPT or Claude sign-in needs signing in again, or its binding changed since the lease. | Sign in on its owner host (the console's sign-in, or `pi-dispatch auth login <connection>`); the worker starts it again. |
| `auth-owner-host` | The subscription connection the resident's provider is bound to belongs to another host. | Name that host's worker in the entry. |
| `auth-adapter-unavailable` | The reviewed adapter a Claude sign-in needs is not staged as its connection names it, or another one conflicts. | Run `pi-dispatch import-pi --with-packages` and check the connection's digest. |
| `auth-adapter-conflicting` | The reviewed adapter a Claude sign-in needs is not staged as its connection names it, or another one conflicts. | Run `pi-dispatch import-pi --with-packages` and check the connection's digest. |
| `auth-adapter-unapproved` | The reviewed adapter a Claude sign-in needs is not staged as its connection names it, or another one conflicts. | Run `pi-dispatch import-pi --with-packages` and check the connection's digest. |
| `auth-adapter-unsupported` | The reviewed adapter a Claude sign-in needs is not staged as its connection names it, or another one conflicts. | Run `pi-dispatch import-pi --with-packages` and check the connection's digest. |
| `auth-adapter-disabled` | The reviewed adapter a Claude sign-in needs is not staged as its connection names it, or another one conflicts. | Run `pi-dispatch import-pi --with-packages` and check the connection's digest. |
| `auth-store-unavailable` | The subscription's store or its usage could not be read just then. | Nothing: the worker tries again. |
| `auth-usage-unavailable` | The subscription's store or its usage could not be read just then. | Nothing: the worker tries again. |
| `subscription-observation-required` | The subscription's store or its usage could not be read just then. | Nothing: the worker tries again. |
| `auth-policy-invalid` | The resident's models and its subscription connection do not fit together (a model the connection cannot serve, a venue it cannot run on, or a subscription beside a key). | Check `auth-connections.json` and the entry's models. |
| `auth-policy-google-client` | The connections file has a Google AI Ultra row without a valid `client`, which stops every subscription on its host, this resident's included. | Set the row's `client` to "pi" or your own Google client ([subscription authentication](subscription-auth.md#which-client-signs-in)). |
| `auth-policy-next-terms` | The connections file has a list of next logins without the word that a person read the plans' terms, which stops every subscription on its host, this resident's included. | Set `acceptsNextLoginTerms: true` beside the list's `logins`, or take the list out ([going on with the next login](subscription-auth.md#going-on-with-the-next-login)). |
| `auth-policy-credit` | The connections file has a login whose included credit is not one, which stops every subscription on its host, this resident's included. | Correct the login's `credit`, or take it out ([the credit that comes with a plan](subscription-auth.md#the-credit-that-comes-with-a-plan)). |
| `auth-policy-unpaid-terms` | The connections file has a Google AI Ultra row that does not accept Google's Unpaid Services terms, which stops every subscription on its host, this resident's included. | Set `acceptsGoogleUnpaidServicesTerms: true` on the row, or take the row out ([subscription authentication](subscription-auth.md#googles-unpaid-services-terms)). |
| `auth-model-unverified` | The resident's models and its subscription connection do not fit together (a model the connection cannot serve, a venue it cannot run on, or a subscription beside a key). | Check `auth-connections.json` and the entry's models. |
| `auth-capability-unsupported` | The resident's models and its subscription connection do not fit together (a model the connection cannot serve, a venue it cannot run on, or a subscription beside a key). | Check `auth-connections.json` and the entry's models. |
| `auth-endpoint-unsupported` | The resident's models and its subscription connection do not fit together (a model the connection cannot serve, a venue it cannot run on, or a subscription beside a key). | Check `auth-connections.json` and the entry's models. |
| `auth-model-not-offered` | The resident names a model its ChatGPT or Google AI Ultra sign-in does not offer: a ChatGPT sign-in reaches only the models of its Codex catalog, and a Google AI Ultra sign-in only the plan's four models. | Change the entry's models to ones the sign-in offers; `pi-dispatch doctor` lists them under the connection. |
| `auth-venue-unsupported` | The resident's models and its subscription connection do not fit together (a model the connection cannot serve, a venue it cannot run on, or a subscription beside a key). | Check `auth-connections.json` and the entry's models. |
| `auth-route-unbounded` | The resident's models and its subscription connection do not fit together (a model the connection cannot serve, a venue it cannot run on, or a subscription beside a key). | Check `auth-connections.json` and the entry's models. |
| `auth-mixed-billing` | The resident's models and its subscription connection do not fit together (a model the connection cannot serve, a venue it cannot run on, or a subscription beside a key). | Check `auth-connections.json` and the entry's models. |
| `auth-credit-cap-required` | The connection has paid extra usage, and the resident's day hold is above its credit, or extra usage is not as the connection says. | Lower `dayHoldUsd` to the connection's credit, or turn extra usage off. |
| `subscription-extra-usage` | The connection has paid extra usage, and the resident's day hold is above its credit, or extra usage is not as the connection says. | Lower `dayHoldUsd` to the connection's credit, or turn extra usage off. |
| `messages-not-built` | The entry has `messages`, and its worker is of a release that does not deliver a resident's messages yet ([messages](residents.md#its-messages)). | Run this release on the entry's worker, or take `messages` out of the entry. |
| `forge-read-not-built` | The entry has `forgeRead`, and its worker is of a release that does not read an item's text for a resident yet ([item reads](residents.md#an-items-text)). | Run this release on the entry's worker, or take `forgeRead` out of the entry. |
