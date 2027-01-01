# Notifications: being told when a paid job dies, or when something waits for you

Every free refusal already announces itself: the pre-spend ladder posts a comment on the issue that
asked for the job, saying why nothing ran. This page is the other half, added by issue #288, and it
covers exactly the failures that used to be silent: the ones that already cost a container and tokens.

Two independent pieces. The comments are always on (they discharge a promise the spec already made);
only the hook has a knob, and a deployment that leaves `PI_ON_FAILURE` unset gets no hook,
byte-identically. So the one visible change on upgrading, with nothing configured, is that these
previously-silent failures now comment.

**When something waits for you** there is a second script, `PI_ON_NEEDS_PERSON` ([below](#pi_on_needs_person-when-something-waits-for-you),
#1326): a question, an approval, a step only a person can do, a fault that holds work back. One script can serve both.

Every reason a run record can carry, and what to do about it, is explained in [reasons.md](reasons.md). Each
reason below has its own entry there.

## Inspect notifications in the console

`/settings/notifications` leads with each machine: whether it has a script, how the last one ended, and one button to choose or change
it. A script that did not end well stands first. One file may serve both kinds, so they are one line until you give a machine two.
**A script to start from** opens an example for ntfy, Slack or Pushover. **The last ones** are those of 7 days, four of them and the rest
a press away. An operator changes a script there; a viewer reads which machines have one.

A result that could not be read is said as that, never as "none". The lists go seven days after their last entry. An exit code says
how your script ended, never that a message arrived. The agent's `dispatch_connections` reads the same facts, with no path.
See [Connections](console.md#connections).

## The switches

On Settings (`/settings`), **When it tells you** has a switch for each kind: **When something needs you**, **When a job fails**, **When a machine
with work goes away**, **When a task takes much longer than usual** and **When a task you asked about is done**. Each is for the whole deployment, on until an operator turns it off. A press applies at once, writes an audit row and can be undone.

- **Off runs no script** of that kind, on any machine. The scripts stay where they are, in each machine's `.env`. The comments on an issue go on.
- **What happens while it is off is not told later.** Turning it on again starts no burst.
- **The last three are for the same script as the first**, and each is held back alone. While the one for a task you asked about is off, its page does not offer Tell me when it is done.
- **"A machine stops taking jobs" is of the second kind**, since it runs `PI_ON_FAILURE`. Fleet and Home say it either way.
- **A worker of 5.9.0 or earlier does not listen** and runs its scripts whatever the switch says. Settings names such a machine, and Notifications says it in the machine's row.
- **When Valkey gives no answer the script runs**: one push too many costs a glance, one that never came costs the wait.

The worker logs `notify_switched_off` for each script it did not run, with the kind and the id.

## The worker's own terminal comments

These are always on, because they discharge a promise the spec already made ("exactly one completion or
failure comment exists on the issue", REQ-JOB-STATUS-COMMENTS):

| What happened | The comment |
|---|---|
| a worker shutdown stopped the run | `Stopped: the worker ended this run before it finished ... Not retried.` |
| a limit stopped the run ([job limits](job-limits.md)): too little happened for its idle limit (`idle`), the AI took no step for its stall limit (`stalled`), or it reached its time limit (`max-minutes`) | `Stopped: too little happened in this run for its idle limit ...`, `Stopped: the AI took no step in this run for its stall limit ...` or `Stopped: this run reached its time limit. ...`, each ending `Not retried.` |
| the machine stopped answering, or its disk was full, while the job ran | `Interrupted by the machine it ran on, not by this task: ...`, and it runs once more by itself where the machine did cut it short ([sizing](sizing.md#when-docker-stops-while-a-job-runs)) |
| the same work was started again before such a run could go on | `Stopped by a fault that stopped other tasks too. This run does not start again: ...` |
| a fault that stopped other tasks too stopped this run | `Stopped by a fault that stopped other tasks too, ...`. The task waits and goes on by itself, and then the same comment says so ([one fault](reasons.md#what-happens-when-several-runs-stop-for-one-fault)) |
| that job does not run again: nothing shows it was cut short, a day went by, or a person cancelled it | `Failed: the machine this job ran on ...`, or `Cancelled while it waited for its machine. ...` |
| the operator cancelled the run (`pi-dispatch cancel`) | `Stopped: the operator cancelled this run. ... Not retried.` |
| the run ended inside the container (turn or token budget, an in-container config refusal, exit 2), for every runner reason except the ones named below | `Stopped: the run ended inside the container before finishing ... Not retried.` |
| the AI provider refused the key as an authentication or permission error (exit 2, reason `provider-auth-refused`): a bad or revoked key, or a key that may not use this model or route | `Stopped: the AI provider refused this worker's credentials or access (an authentication or permission error). The operator needs to check the provider key and what it is allowed to use. Not retried.` |
| the AI model refused the request and its provider ended the reply with an explicit refusal (exit 2, reason `provider-stop-refusal`; Anthropic's `refusal` stop or a recognized direct OpenAI policy denial): the same request is likely to be refused again, so it is not retried and no other model is tried | `Stopped: the AI model refused to continue this request, and its provider ended the reply with a refusal. The same request is likely to be refused again. Partial work may exist. Not retried.` |
| the model relay on the worker's machine refused a call (exit 2, reason `model-relay-refused`), so no provider was asked | `Stopped: the model relay on the worker's machine refused one of this run's AI calls, so it was not made. The provider was not asked and its key is not the cause. Partial work may exist. Not retried.` |
| a per-job cost limit or an allowed-model list stopped the next AI call (exit 2, reasons `cost-cap` and `model-not-allowed`; `cost-cap` is live on a job image that declares `costCap`, `model-not-allowed` on one that declares `modelPolicy`. The worker also uses `model-not-allowed` for a job it refuses before starting, when the model it would run on is not on the job's list; that refusal posts its own comment, spends nothing and pages nobody. A runner stop whose record has `modelRefused: 0` means the runner could no longer judge calls (its provider registry was replaced mid-run), not that a listed call was refused) | `Stopped: the next AI call could have taken this run past its cost limit ...` or `Stopped: the run tried to call an AI model this trigger does not allow, or to change an AI request in a way it does not allow ...`, each ending `Not retried.` |
| the run reached its allowance for subscription AI calls, or a subscription call's cost could not be read (exit 2, reason `subscription-allowance`): the trigger's `run.maxSubscriptionUsd`, the list price of its calls on a subscription with no paid extra usage, live on a job image that declares `subscriptionAllowance` ([subscription authentication](subscription-auth.md)) | `Stopped: this run reached its allowance for subscription AI calls, counted at list price, or could no longer count against it because a subscription call's cost could not be read, so its next subscription call was not made. Partial work may exist. Not retried.` |
| the job image could not enforce a cost limit, a subscription allowance or an allowed-model list before each AI call, so it refused before calling the provider (exit 2, reasons `cost-cap-unenforceable` and `model-policy-unenforceable`) | `Stopped: this run has a cost limit, and the job image could not enforce it ...` or `Stopped: this run is limited to certain AI models, and the job image could not enforce that ...`, each ending `The operator needs to update the job image. Not retried.` |
| the worker refused a job before starting because the deployment's overlay `models.json` cannot be used (reason `model-unknown`, with a `why` starting `overlay-` in the worker log and the run record: a file pi would drop, a folder, a file the worker cannot read, a link, a named pipe or device, or a provider entry pi will not put together). Spends nothing and pages nobody | `Refused before starting: the deployment's model settings file (models.json in the overlay) cannot be used for this job, so no container was started and nothing was spent. The operator needs to fix that file. Not run.` |
| a server the trigger names in `run.mcp` stopped the job before its prompt (exit 2, reasons `mcp-unavailable`, `mcp-config-invalid`, `mcp-config-mismatch`, `mcp-secret-missing`, `mcp-command-missing` and `mcp-shadowed`, [mcp.md](mcp.md)). The pickup's own `mcp-config-invalid`, for an overlay `mcp.json` it cannot read, is a refusal before starting: it posts its own comment, spends nothing and pages nobody | one fixed sentence per reason, such as `Stopped: an MCP server this trigger names could not be used (...), so the run ended before the agent started. The operator needs to check that server and the job image. Not retried.` None names the server, a host or a variable; the worker's log has them, on the job's `exit` line |
| a job armed with `run.awaitInput` stopped before its prompt (exit 2): another extension registers the tool a parked run ends on (`await-input-shadowed`), or the job had no transcript to park (`await-input-without-session`, a worker and image of different releases) | `Stopped: another extension in this job registers the tool a run uses to stop and wait for an answer, ...` and `Stopped: this run may stop to wait for an answer but had nowhere to keep its work, ...`, each ending `Not retried.` |
| a job armed with `run.progress` stopped before its prompt (exit 2): another extension registers the tool a run reports its progress with (`report-progress-shadowed`) | `Stopped: another extension in this job registers the tool a run uses to report its progress, so the run ended before the agent started. The operator needs to remove that extension or this trigger's run.progress. Not retried.` |
| a job armed with `run.proposeNotes` stopped before its prompt (exit 2): another extension registers the tool a run proposes a note with (`note-propose-shadowed`) | `Stopped: another extension in this job registers the tool a run uses to propose a note about its project, so the run ended before the agent started. The operator needs to remove that extension or this trigger's run.proposeNotes. Not retried.` |
| no staged package or overlay extension brought a tool named in `run.excludeExtensionTools`, on a job that held nothing back, and it stopped before its prompt (exit 2, reason `exclude-tool-not-loaded`, [exclude-tools.md](exclude-tools.md)) | `Stopped: run.excludeExtensionTools names a tool no staged package or overlay extension in this job registered when it loaded, so the run ended before the agent started. ...` |
| a job armed with `run.awaitInput` asked a question and ended to wait for the answer (exit 0, reason `awaiting-input`). The agent posts the question itself; this is the one comment pi-dispatch adds on a completed run | On an issue: `This run stopped to wait for an answer to the question above. Reply here, and the next run continues from here.` On a pull request the reply must start with the comment phrase, and the comment says so. For a [To do](questions.md#a-to-do) no reply continues it, and the comment says that instead: an operator reports it in the console or with `pi-dispatch chat` |
| the run an answer or a person's report started was refused before its container ([questions.md](questions.md#asking-again-and-the-caps)) | After the refusal's own comment: `The run that was to go on with this answer did not start, so the question is open again and can be answered again.` For a To do: `The run that was to go on with this report did not start, so the To do is open again. ...` |
| the job's container ran out of memory and the kernel killed the runner (exit 137, reason `oom-killed`). Only on a job image whose supervisor reports it: the worker reads it from the signed exit line, never from Docker's events (which also fire when only a child was killed), and only when the job's memory peak reached 90% of its limit (a kill by the host's own out-of-memory killer retries instead) | `Stopped: the job's container ran out of memory and was stopped. Partial work may exist. Not retried, because the same size would stop the same way. The operator can raise this job's memory size.` The comment names no size and no project; the run record and the worker log carry them |
| the FINAL infrastructure failure (retries exhausted, a stalled worker's job, an internal error) | `Failed: an error stopped this job and it will not be retried further. Ask the operator to check the worker log.` |

What deliberately does NOT comment here:

- **A completed run.** Exit 0 is where the agent's own status comment lives; the flow instructs it,
  including for "I looked and cannot fix this".
- **A retried attempt.** Only the final failed attempt comments, once, so a flaky docker daemon cannot
  post three comments for one recovery. The worker reads BullMQ's own terminal decision (`finishedOn`),
  never its own retry arithmetic.
- **The prepare-stage policy refusals** (`sha-gone`, the `.pi/` size caps). That silence is a separately
  recorded accepted risk (`OQ-023`), with its own hazard: a repo whose `.pi/` breaches a cap would
  comment on every delivery.

Every sentence is fixed text. No error message, no path, no payload word ever rides a comment: for a
local (cron) job the same text lands as a `comment` line in the worker's own log, which is a persistent
file on a shared host.

One more comment exists only when a trigger asks for it: with `"statusComment": true` the worker posts a status
comment when the container starts and edits it as the run goes, ending with how the run ended (as its run record
says) or, when the attempt will be retried, that it ended and is being retried
([triggers](triggers.md#optional-run-fields)). It holds numbers and fixed words only and comes on top of the comments
above; it is not the completion or failure comment, and it pages nobody.

And one more when a forge job kept or dropped files in `/artifacts`: once its outcome is final, the worker posts a
comment listing each kept file by name and size, why any file was not kept, and a link to the run page when
`PI_CONSOLE_PUBLIC_URL` is set ([artifacts](artifacts.md#on-the-issue-or-pull-request)). Its file names are the one
thing a job chose that a worker comment carries, held to letters, digits, dot, dash and underscore.

## `PI_ON_FAILURE`: one command, wired by you

```sh
# .env
PI_ON_FAILURE=/opt/pi/notify.sh
```

It is changed in this machine's `.env` or on this machine's own console. Where the machine also names the folders
its scripts live in (`PI_SCRIPT_ROOTS`), a person can choose it
[from any console](multi-host.md#a-machines-own-scripts-from-any-console), and the machine runs it only from those folders.

When a paid job reaches a terminal failure, the worker runs your command, once, with four id-only
arguments:

```
/opt/pi/notify.sh <jobId> <outcome> <reason> <host>
```

- `outcome` is `failed` (final infrastructure failure) or `policy` (a worker abort or an in-container
  policy stop).
- `jobId` is `host-disk-` and the disk (`jobs`, `sandboxes`, `logs`, `artifacts`, `checkpoints`, `docker` or `podman`), and no job, when a
  machine stops taking jobs because that disk is nearly full: at most once a day for a disk, with `failed disk-critical` ([a machine keeps its own disk free](sizing.md#a-machine-keeps-its-own-disk-free)).
- `reason` is a fixed token, never a message: `worker-abort`, `runner-policy`, `provider-auth-refused`
  (the AI provider refused the key as an authentication or permission error: the key is bad, revoked, or
  not allowed this model or route, and every job fails the same way until the operator fixes it),
  `provider-stop-refusal` (the AI model refused the request and its provider ended the reply with a refusal, above),
  `model-relay-refused` (the machine's own model relay refused a call, above),
  `cost-cap`, `model-not-allowed`, `subscription-allowance`, `cost-cap-unenforceable`, `model-policy-unenforceable` (the cost
  limit, subscription allowance and allowed-model rows above; the hook fires only for a run that took its budget slot, so the worker's free
  `model-not-allowed` refusal never reaches it), `mcp-unavailable`, `mcp-config-invalid`, `mcp-config-mismatch`,
  `mcp-secret-missing`, `mcp-command-missing`, `mcp-shadowed` (a job's MCP server stopped it before its prompt, above;
  the pickup's free `mcp-config-invalid` never reaches it), `await-input-shadowed`, `await-input-without-session` (a job
  armed with `run.awaitInput` stopped before its prompt, below), `report-progress-shadowed` (a job armed with
  `run.progress` stopped before its prompt, above), `note-propose-shadowed` (one armed with `run.proposeNotes`, above), `exclude-tool-not-loaded` (a tool name no staged package or overlay extension brought stopped a job
  before its prompt, above), `oom-killed` (the job ran out of memory, above), `container-never-started`, `container-detached`, `secret-resolver-unreachable`,
  `container-infra-exit` (the job's container ended on the runner's infrastructure exit: a provider error or rate
  limit, a lost network, a crash inside the container), `subscription-limit-after-tools` (the job's subscription reached
  its limit after the job had used its tools, so it is not started again), `plan-credit-after-tools` (the same for any failure of a job
  on the credit that comes with a plan), `container-exit-unknown` (it ended with an exit code the
  runner never uses), any other fixed token a failure legitimately carries, or `infra` when it carried no token (a
  forge call that failed, or a fault in the worker: the run record says `worker-error` for those). A reason reaches
  your argv only as a run record's reason token (lowercase letters, digits and `-`, starting with a letter or digit, at
  most 64 characters), so every reason the run record keeps arrives as itself; anything else, a message included, is
  flattened to `infra` first. A script that matched `infra` for a container that ended on exit 1 or an unknown code now
  sees one of those two tokens instead, and one that matched `infra` for a token longer than 40 characters (which was
  flattened before) now sees the token.
- `host` is the worker's declared name, possibly empty.

It fires for: a stop by a job limit (`idle`, `stalled`, `max-minutes`), a worker shutdown, an in-container policy stop (exit 2, including a provider's refusal of
the key), a job killed for memory (`oom-killed`), and the final infrastructure
failure, including a job killed by a worker crash (the stall path fails it at the next pickup, and the
observing worker fires the hook). It does NOT fire for completions, for free pre-spend refusals (they
are free, they already comment, and a delivery storm against a spent cap must not page anyone), for
retried attempts that later recover, or for an operator's own cancel.

The whole notification feature is that argv. You wire the transport yourself:

```sh
#!/bin/sh
# ntfy
exec curl -fsS -d "pi-dispatch: job $1 ended $2 ($3) on ${4:-this host}" ntfy.sh/my-topic
```

```sh
#!/bin/sh
# Slack incoming webhook
exec curl -fsS -X POST -H 'Content-type: application/json' \
  --data "{\"text\":\"pi-dispatch: job $1 ended $2 ($3) on ${4:-this host}\"}" "$SLACK_WEBHOOK_URL"
```

## The contract, precisely

- **Exec'd, never a shell.** An argv array with `shell: false`; nothing interpolates.
- **Fire and forget.** The job's outcome is decided before the hook runs, and a hook fault cannot change
  it. A hook that cannot spawn, times out (`PI_ON_FAILURE_TIMEOUT_MS`, default 10s, then SIGTERM and
  SIGKILL 2s later), or exits nonzero produces one unchanged `on_failure` log line and a best-effort display record.
- **All three stdio streams are ignored.** Nothing is entitled to read a notification's output.
- **At most once per job, best effort.** Delivery is not guaranteed: a whole-deployment death in the
  instant between the terminal transition and the listener loses the notification (a single crashed
  worker does not; the stall path covers it). Your exit code is logged and published for display; no worker decision reads it. A broken script can lose notifications, with its log and history as evidence. Both residuals are recorded in the spec register.
- **Runs as the worker, with the worker's environment.** The same blast radius as a wait profile or a
  secret resolver, bounded the same way: only someone who can already edit `.env` can name the script.

## `PI_ON_NEEDS_PERSON`: when something waits for you

```sh
# .env
PI_ON_NEEDS_PERSON=/opt/pi/needs-you.sh
```

The worker runs this script once each time something starts to wait for a person:

```
/opt/pi/needs-you.sh <jobId> <event> <cue> <host> <priority> <steps> <where> <project> <goals> <address> <tasks>
```

| `event` | When | `cue` | First argument |
|---|---|---|---|
| `question` | a run stops to ask, or a question opens beside a run that went on | `input`, `decision`, `owner-decision` or `information` | the job |
| `approval` | a run waits for a yes or no, or proposes a change to a protected file | `approval`, or `change` for a protected file | the job |
| `resident-question` | an always-on automation asks on its page | `page` | the automation's name |
| `todo` | a step only a person can do | `action` | the job |
| `fault` | several runs stopped for one fault, and work waits for it ([one fault](reasons.md#what-happens-when-several-runs-stop-for-one-fault)) | what broke, such as `provider` | the fault |
| `sign-in` | a login's [sign-in](subscription-auth.md#signing-in-again-before-it-ends) ends soon (the first morning, at 8 o'clock on its machine, and not for one that lasts less than a day and a half), or has ended | `ends`, or `ended` | the login's id |
| `main` | main stays broken after a merge and pi stops fixing it by itself, or it opened the pull request that takes a merge out ([after a merge](triggers.md#after-a-merge)) | `question`, or `take-out` for that pull request | the automation's id |
| `late` | a task takes longer than the longest of the last 20 like it ([about when a task is done](work.md#about-when-a-task-is-done)) | the step it is at: `build`, `test`, `review`, `merge` or `main` | its run, or the last one it had |
| `done` | a task is done that you asked to hear of, with **Tell me when it is done** on its page | `merged`, or `closed` | the task's last run |
| `machine` | another machine has not answered for 10 minutes while work waits for it, and once more when it is back ([a machine that does not answer](multi-host.md#a-machine-that-does-not-answer)) | `away`, or `back` | the machine's name |

- **`priority`** is `blocking`, `high`, `normal` or `low`. Your script decides what to do with it.
- **`steps` and `where`** are there for a To do whose steps say where they are done: how many there are, and `computer`, `page`, `message`,
  `place`, or `several` where they are not all in one place. So your message can say "2 steps, on your computer".
- **`project`** is the id of its project in `projects.json`, and **`goals`** how many goals wait for this one answer, `0` for none.
- **`address`** is where the console shows this request, such as `/tasks/github%3Aacme%2Fapi%23131#p-wkc-ask`. Put it after your console's own address.
- **`tasks`** is how many tasks wait for a machine that does not answer. It is empty for every other event.
- **There are always eleven.** One that is not known is empty and keeps its place, so `${10}` is the address whatever else is missing.
- **The message of a machine comes from another one**, so with one machine there is none. Switch it off on **Settings > Notifications**, under When it tells you.
- **Ids and fixed words only.** No question, title or answer is ever an argument. Your message says that something waits, and the
  [Needs you page](console.md#needs-you) says what.
- **Once for each request**, also with several machines. A set of questions is one. A run that asks again later is a new one. So is a change to a protected
  file that you approved and that comes back, because the branch moved before the worker could apply it, for example. Nothing is sent when it comes back while you press Approve: you see it there.
- **With a council that may answer first**, the script runs only when the council leaves the question to you, or can no longer be asked.
- **A task that takes long is told once**, whatever comes after: another run, or a task that is opened again. One that became late more than a day ago, while no machine had a script, is not told any more.
- **An end of a sign-in is told once.** Who heard that it ends does not hear again that it ended, unless the login was signed in to in between, or for ChatGPT renewed. Two that end on one morning are one message, with the id of one of them. A login you signed out yourself is not told.
- **It does not run** for a finished job or task you did not ask to hear of, a refusal before a run, a question that a held reply answers already, a drafted answer, or a
  question that is taken back.
- **A fault calls both scripts**, `PI_ON_FAILURE` for the run that failed and this one for the work that waits. If one script serves
  both, ignore the event you do not want.
- **Without Valkey** the worker cannot see whether another machine told you already, so you may hear of one request twice rather than not at all.

It is set, run and stopped as `PI_ON_FAILURE` is ([the contract](#the-contract-precisely)): an absolute path, no shell, no output read,
`PI_ON_NEEDS_PERSON_TIMEOUT_MS` (10 seconds), and nothing about the job depends on it. Each run is one `on_needs_person` log line.
It can be chosen [from any console](multi-host.md#a-machines-own-scripts-from-any-console) in the same way. `pi-dispatch doctor` checks
that the script is there and can be run. Unset, nothing changes.

### Pushover

One script for both variables. The two tokens and the console's address are in the worker's own environment (`.env`), so no argument
holds them:

```sh
#!/bin/sh
case "$2" in
  failed|policy) text="Job $1 ended $2 ($3) on ${4:-this host}"; page="/run?id=$1" ;;
  done)          text="${8:+$8: }your task is done"; page="${10}" ;;
  late)          text="${8:+$8: }a task takes longer than usual"; page="${10}" ;;
  machine)       [ "$3" = back ] && text="$1 is back" || text="$1 does not answer, and ${11:-some} of your tasks wait for it"; page="${10}" ;;
  *)             text="${8:+$8: }$2 waits for you ($3)"; page="${10}"
                 case "$9" in ""|0) ;; 1) text="$text. It holds up 1 goal" ;; *) text="$text. It holds up $9 goals" ;; esac ;;
esac
case "$7" in computer) text="$text: $6 on your computer" ;; page) text="$text: $6 on a web page" ;; message) text="$text: $6 to send" ;; ?*) text="$text: $6 to do" ;; esac
case "$5" in blocking) priority=1 ;; low) priority=-1 ;; *) priority=0 ;; esac
exec curl -fsS --max-time 8 https://api.pushover.net/1/messages.json \
  --form-string "token=$PUSHOVER_TOKEN" --form-string "user=$PUSHOVER_USER" \
  --form-string "message=$text" --form-string "priority=$priority" \
  --form-string "url=$PI_CONSOLE_PUBLIC_URL$page" --form-string "url_title=Open pi-dispatch"
```

With ntfy the last lines are `exec curl -fsS -H "Click: $PI_CONSOLE_PUBLIC_URL$page" -d "$text" ntfy.sh/my-topic`.

### Following the job feed instead

A program of your own can follow the [job feed](lifecycle-feed.md) and send a push for each run that parks. Use it where you already
follow the feed; otherwise the script above is simpler and hears more.

```js
// follow-parked.mjs, in the deployment's folder. Start it beside the worker, on each machine: a feed holds its own machine's runs only.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { readLifecycleFeed } from "@edgehero/pi-dispatch/lifecycle-feed";

const logsDir = process.env.PI_LOGS_DIR ?? join(homedir(), ".pi-dispatch", "logs");
const since = new Date().toISOString();
let after = null;
for (;;) {
  const read = readLifecycleFeed({ logsDir, after });
  for (const line of read.lines ?? []) {
    if (line.event !== "parked" || line.ts < since) continue;
    const text = `Job ${line.jobId} waits for you: ${process.env.PI_CONSOLE_PUBLIC_URL}/parked`;
    spawn("curl", ["-fsS", "--max-time", "8", "-d", text, "ntfy.sh/my-topic"], { stdio: "ignore" }).on("error", () => {});
  }
  after = read.next ?? after;
  if ((read.lines ?? []).length < 500) await new Promise((r) => setTimeout(r, 5000));
}
```

The feed has a `parked` line only for a run that stops to wait. A question that opens beside a run that went on, and one that an
always-on automation asks on its page, are not in it. The script above hears both.

## What is kept of each run

Display publication cannot delay a hook or job. It uses at most 64 pending records in memory, never retries a failed append, and logs fixed `hook_runs_publish_failed` diagnostics (`unavailable`, `full`, `invalid-host` or `invalid-time`). Deleting `hook:*` loses the display evidence and changes no firing rule. Which requests a person was told of is kept apart, in `needs:*` for 35 days ([backup.md](backup.md)). `dispatch_connections` returns the same safe records and counts; `/api/state` is unchanged.
