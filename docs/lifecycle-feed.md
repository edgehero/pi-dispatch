# The job lifecycle feed

The job lifecycle feed is a file on each host that says what happened to each job: when it was admitted, folded into
another, dropped, deferred, started, parked and ended. A program on the host reads it after a cursor and learns a job's
course in seconds, without polling Valkey or reading forge comments. Every value on a line is an id, a time, a count or
a closed code. No title, body, comment, label text, message or path a payload chose is ever written. Nothing is sent
anywhere: the feed is a local file a reader tails (issue #1136, `INT-JOB-LIFECYCLE-FEED` in
[`specs/interfaces.md`](../specs/interfaces.md)).

It is on by default. `PI_LIFECYCLE_FEED=0` turns it off; the worker and the receiver each read the setting for their own
lines, so set it for both.

## Where it is

```
<PI_LOGS_DIR>/lifecycle/YYYY-MM-DD.jsonl
```

One file per UTC day, the day of each line's `ts`. The folder is created `0700` and each file `0600`, so the feed
belongs to one account: the worker, and a receiver or poller run on the host under the same account, write into the
same files. Each line is one append (`O_APPEND`) of at most 2048 bytes, newline included, so lines from two processes
never mix inside a line. That was measured with 2 to 8 processes appending lines of exactly 2048 bytes to one file on
macOS (APFS), 200,000 lines in all, and a test of two processes runs on Linux in CI. A receiver in a container run as
the override below shows writes through a bind mount of the host's folder, so its lines land on the host's own file
system too.

Each host's feed holds what its own processes wrote. Nothing merges feeds across hosts: a job queued by a receiver on one
host and run by a worker on another has its `admitted` line on the first and its `started` and `ended` lines on the
second.

## The lines

Every line starts with the same five keys:

| Key | Value |
|---|---|
| `v` | 1 |
| `ts` | When the line was written, an ISO time in UTC |
| `event` | One of the events below |
| `writer` | `worker`, `receiver` (the webhook receiver), `poller` (its GitHub poller), `cli` (`pi-dispatch cancel`), `console` or `panel` (the `/dispatch` panel and its tools). The last three write about a job they removed before it ran; `console` and `panel` also about one they started again |
| `host` | The writing process's host name, as `PI_WORKER_NAME` names it (or the default name a worker on that host takes) |

Then the event's own keys. A value that cannot be stated as its closed code is written as `null`, never as text.

| `event` | Written by | When | Keys |
|---|---|---|---|
| `admitted` | receiver, poller | right after it queued the job | `jobId`, `kind`, `trigger`, `target` |
| `admitted` | worker | at the job's first pickup, for every job the receiver did not queue | `jobId`, `kind`, `trigger`, `target` |
| `admitted` | cli, console, panel, worker | it removed a job that no worker had picked up and the receiver had not queued | `jobId`, `kind`, `trigger`, `target` |
| `admitted` | console, panel | it queued a re-run or a fork of a run, before any worker has it | `jobId`, `kind`, `trigger`, `target` |
| `deduplicated` | receiver, poller | a delivery folded into a job already queued on the same item and flow | `survivingJobId`, `windowEndsAt`, `trigger`, `target` |
| `dropped` | receiver, poller | a delivery whose signature verified and that queued nothing | `reason`, `forge`, `target` |
| `deferred` | worker | a job put back to wait | `jobId`, `recoveryOf`, `until`, `why`, `lock`, `holder`, `trigger`, `target`; `lock` and `holder` (the job holding it) only on a `lock-busy` wait ([named locks](locks.md)), else null |
| `deferred` | console, panel | a person or a tool retried a failed job: it waits for a worker | the same keys, `why` `retry`, `until` null |
| `started` | worker | an attempt took its slot on this host | `jobId`, `recoveryOf`, `venue`, `attempt`, `trigger`, `target` |
| `parked` | worker | a job stopped to wait for an answer | `jobId`, `recoveryOf`, `trigger`, `target` |
| `receipt` | worker | optional mirror of an original GitHub poll label job after the terminal queue transition | `jobId`, `finishedAt`, `end`, `reason`, `target` |
| `ended` | worker | the job ended: its run record ended it, or the queue ended it with no record | `jobId`, `recoveryOf`, `outcome`, `reason`, `budgetReservedMicros`, `costMicros`, `settledMicros`, `trigger`, `target` |
| `ended` | cli, console, panel, worker | a person or a tool removed the job before it ran | the same keys, `outcome` `removed` |
| `settled` | worker | a project's [council](council.md#let-it-decide) settled a request, with nobody asked | `jobId` (the run that goes on), `project`, `council`, `request` (`approval` or `question`), `trigger`, `target` |
| `switched` | worker | a project's council went back to shadow by itself | `project`, `switch` (`off`), `reason`: `bar` (fewer than 9 of its newest 10 agreed with you), `changed` (it is another council now) or `restored` (Valkey's data was put back) |

The last two say nothing of a job's own course. A reader that does not know them can leave them out.


- `kind` is the job's kind: `local` or a forge (`github`, `gitlab`, `forgejo`, `azure`). A watch job's, an answer
  draft's and any other kind outside that list is null.
- `trigger` is the trigger that queued the job: a forge trigger's position in the triggers file (a number, as the run
  record's `triggerIndex`), or a cron schedule's, a local event listener's or a watch rule's id (a string). Every cron id
  the triggers file takes is written, one that starts with `.`, `_` or `-` included.
- `target` is `{ "repo": "github:acme/web", "type": "issue", "number": 12 }` for a forge item, the repository written
  with its forge first and `type` either `issue` or `pull_request` (a GitLab merge request and an Azure pull request are
  `pull_request` too), so a GitLab issue and merge request with the same number are two targets; `{ "folder": "/srv/app" }`
  for a local job; or null.
- `recoveryOf` is the run a recovery job continues. A durable run that a recovery picks up after its worker died goes on
  under a new job id, `<run id>.r1`, and each of that job's lines names the run it continues, so a reader joins them to
  the run's own lines. It is null on every other job's lines.
- `reason` on `dropped` is the filter's reason, one of the receiver's fixed list (`RECEIVER_DROP_REASONS` in
  `worker/src/lifecycle-feed.mjs`: `self`, `no-allowlisted-label`, `author-not-allowed` and the others), or `other`. On
  `ended` it is the run record's reason ([reasons](reasons.md)), or null when the record has none or there is no record.
- `why` is the deferral's reason, one of the waiting reasons the console shows (`DEFER_WHYS`, `INT-DEFER-REASON-KEY`).
- `until` and `windowEndsAt` are ISO times in UTC: when the job is due again, and when the window that folded the
  delivery ends (null when it was not read).
- `outcome` is the record's, `completed`, `policy` or `failed`, or `removed` for a job removed before it ran, which has
  no record. `budgetReservedMicros` is the dollar hold the job reserved, `costMicros` its metered cost, and
  `settledMicros` what the dollar windows were charged when the job settled, all in micro-dollars (a millionth of a
  dollar), null when the record has none. The two costs differ when the job settled at a floor: a call the provider never
  answered is charged its bound, so `settledMicros` is more than `costMicros`.

A retry confirmed by the queue writes `deferred` with `why` set to `retry` under the same job id.
The time in `until` estimates when a known backoff ends. It is null for an immediate or unknown delay.
Keep the job outstanding until it ends, and count it as running only after another `started` line.

### A job that is started again

A retry in the console goes on under the same job id, and a re-run is a new job with an id of its own. Both can wait long
where every slot is taken, so the console, or the panel, says so as soon as the queue took it:

- A retry writes `deferred`, `why` `retry`, `until` null, after the job's earlier `ended` line. A new `started` and `ended`
  follow, and no second `admitted`. So `ended` is the last word on a job until such a line comes after it.
- A re-run, and a fork of a run, writes `admitted` for the new job. The worker that takes it writes that line once more, with
  the same id: count jobs by `jobId`, never by line.

The line is left out in three cases, and a reader then learns of the job at the worker's first line for it: the queue gave no
answer, so whether it took the job is not known; a worker on this host took the job so fast that its own line is there
already; or the feed could not be read to see that.

The line is in the feed of the host the console runs on. Where the job runs on another host, its `started` and `ended` are in
that host's feed, as with a receiver on another host. A console from before this release writes neither line.

### Compare scheduling receipts

On a worker, `PI_LIFECYCLE_RECEIPTS=1` adds a diagnostic `receipt` event to the existing v1 feed. It needs the
feed enabled. Unset, empty or `0` keeps the old feed. Other values stop startup. Upgrade feed consumers first.
The resident copies keep the same repository filter. Job history, retention, cost and GitHub posting are unchanged.

Use only `writer: worker` lines with an exact GitHub repository, target kind and number, original job ID and
`finishedAt` (the queue transition time in UTC). Compare `end` (`completed`, `failed`, `refused` or `stopped`) and
the optional reason to the [forge receipt](github.md#completion-receipts-for-polled-label-jobs).
Keep the newest transition per target and job. Treat ties that disagree, missing lines and feed gaps as unknown.
A retry of the comment emits no new transition. A queue retry of the job can emit a later one.

An `ended` event can precede queue confirmation. Neither event proves that tests passed or that a revision was
approved. This mirror is for comparison only. Replaying a feed must never start work. A lost copy is logged
as `receipt_mirror_unavailable` and the independent comment delivery continues.

### Every job that is admitted ends

Each job a host's feed admits ends in exactly one `ended` line, and each `ended` line is of a job that was admitted:

- The receiver and its poller write `admitted` for every job they queue from a delivery, one line per replica, right
  after that replica was added. When a later replica cannot be added, the replicas that were added are admitted.
- The worker writes `admitted` at a job's first pickup (attempt 0, the first time the job reaches a worker, never a
  recovery of a run already admitted) for everything else: cron jobs, local events, `pi-dispatch run`, the console's
  runs, re-runs and answers, chained and forked jobs, watch jobs, and the jobs that continue a question or a late
  message. A job whose delivery id starts with `console-` is taken to be the console's; the delivery header is not
  checked further, so a signed delivery sent again with such an id is admitted by both the receiver and the worker.
- The worker writes `ended` when a job's run record ends it. An attempt the queue retries, or a durable run continued by
  a recovery, writes no `ended` line; the last attempt does, and the last line of a recovered run is its recovery's
  `ended`. A job the queue ended with no record still ends: a failure before its pickup wrote one, or a worker that
  died running it, as `failed` with a null reason, and a job that returned without one with the outcome it returned.
- A job removed while it waits (queued, delayed for a retry or a deferral, or held on a wait condition) by
  `pi-dispatch cancel`, the console or the panel ends where it was removed: that process writes `ended` with outcome
  `removed` into its own host's feed, and writes the job's `admitted` line first when no worker ever picked it up. The
  console or panel may run on another host than the one the job was queued for, so a removal's lines can be on a
  different host's feed than the job's other lines. A cancelled local event whose job the worker's own sweep removes
  ends the same way, in the worker's feed.

A `started` line marks the attempt's start on this host, the instant the run record calls `startedAt`. A refusal before
any container (a model the deployment does not know, a missing image) still ends that attempt with an `ended` line. A
job that parks writes `parked`, then `ended` right after it, `completed` with the reason `awaiting-input` or
`awaiting-approval`; the answer that resumes it is a new job, with its own lines.

What the rule does not cover:

- A delivery sent again while its job is still queued writes the same `admitted` line again, with the same job id. One
  sent again within the job retention after its job ended does too, after that job's `ended` line, and no other line
  follows. A reader keys on `jobId` and treats `ended` as final, unless a `deferred` or `started` line follows it.
- A failed job that the console or the panel retries goes on after its `ended` line: `deferred`, unless it was left out
  ([above](#a-job-that-is-started-again)), then a new `started` and `ended`, and no second `admitted`. A re-run has two
  `admitted` lines with one id.
- A watch job's `admitted` line names its rule with a null target; once the watch resolves it into a local run, its
  later lines carry that run's folder.
- An attempt whose infrastructure failure the queue would have retried, and whose retry was then lost to a stall, has
  its own `failed` record and writes no `ended` line.
- A host whose worker or receiver predates the feed writes none of that process's lines.

### When a line is too long

A line is never cut. The only value with no length limit is the target: a folder path or a repository name as long as
the triggers file allows. A line that would pass 2048 bytes is written again with `target: null`, and a line still too
long is not written and the process says `lifecycle_line_too_long` at most once an hour. So a reader that picks lines
by their target does not see the lines of a folder or repository whose name is that long.

## Reading it

A reader keeps a cursor, `YYYY-MM-DD:<byte offset>`, and asks for the lines after it. The console serves this host's feed:

```bash
curl -sS -b ~/.pdc-cookies 'http://127.0.0.1:4790/api/lifecycle-feed?limit=100'
curl -sS -b ~/.pdc-cookies 'http://127.0.0.1:4790/api/lifecycle-feed?after=2026-11-29:40960&limit=100'
```

The answer is `{ "lines": [...], "next": "<cursor>" }`: at most `limit` lines (1 to 500, 500 when left out) and the
cursor to ask with next. Signing in is as for [the state API](console.md#the-state-api); a viewer and an agent token may
read it (an agent's copy names a local job's folder by its last part and always leaves out a drop's `forge`; a drop's
`target` names its forge when it has one). A malformed cursor is a `400`, never read as the start. A well-formed cursor
past the end of the feed answers no lines and itself as `next`.

A program on the host can read the files itself the same way, through `readLifecycleFeed` in
`@edgehero/pi-dispatch/lifecycle-feed`: start without a cursor, keep the `next` it returns, and ask again with it. A
read returns at most 500 lines and 1 MiB. A line still being written is left for the next read, which returns it whole.
At the end of a day's file the read moves on to the next day's file only a minute after that day ended, so a line
landing at 23:59:59 is not stepped over. A cursor on a day whose file was pruned goes on with the next day's file.

Each line is one JSON object, so `tail -F` and a JSON tool read it too:

```bash
tail -F ~/.pi-dispatch/logs/lifecycle/$(date -u +%F).jsonl | jq -c 'select(.event == "ended")'
```

## The receiver on another host, or in a container

A receiver run as a service on the worker's host, under the worker's account, writes into the worker's logs folder and
needs nothing more. A receiver on another host writes into that host's logs folder, which is that host's feed.

The receiver in `deploy/docker-compose.yml` runs as the image's own non-root user with only `triggers.json` mounted, so
without the override below its lines never reach the host's feed, in one of two ways:

- With no `PI_LOGS_DIR` in the `.env` it reads, it writes into its own home inside the container
  (`/home/receiver/.pi-dispatch/logs`). It says nothing, and those lines are lost when the container is recreated.
- With a `PI_LOGS_DIR` that names a host path (as `pi-dispatch up` writes it) that is not mounted into the container
  writable for its user, the writes fail. It serves on and says `lifecycle_feed_unwritable` at most once an hour.

Either way the host's feed shows the worker's lines alone: the receiver's `admitted`, `deduplicated` and `dropped`
lines are missing, and a job the receiver queued is first seen at the worker's first line for it (`deferred`,
`started` or `ended`). To keep them, run it as the host account and mount the host's `lifecycle/` folder at its logs
folder, with an override file beside the compose file:

```bash
mkdir -p -m 700 ~/.pi-dispatch/logs/lifecycle
id -u; id -g        # the host account's uid and gid, for the file below
```

```yaml
# lifecycle-feed.override.yml, in your deployment folder
services:
  receiver:
    user: "1000:1000"            # the host account's uid and gid from `id -u` and `id -g`
    environment:
      PI_LOGS_DIR: /logs
    volumes:
      - /home/you/.pi-dispatch/logs/lifecycle:/logs/lifecycle:z
```

```bash
docker compose --env-file .env -f deploy/docker-compose.yml -f lifecycle-feed.override.yml --profile receiver up -d
```

The receiver's lines then name the host as `PI_WORKER_NAME` in your `.env` names it; without it they name the
container's own host name. Only the `lifecycle/` folder is mounted, so the receiver sees no other part of the run
history.

## Retention

The day files are pruned on `PI_LOG_RETENTION_DAYS` (30 by default, 0 keeps everything), by the worker at its start and
on its retention sweep, and by the receiver and its poller at their start and once a day. The receiver and the poller
never refuse to start over that setting: a value the worker would refuse keeps 30 days there, and they say
`lifecycle_retention_invalid` once. Only names of the `YYYY-MM-DD.jsonl` shape are removed, and a symbolic link in the
folder is never followed. The feed is history: a [backup](backup.md) may keep it, and nothing needs it to restore.

## Upgrading

The feed starts on the first release that has it, with no setting to change. A worker and a receiver from before it
write no lines, so on a host where one of them is older the feed is missing that process's lines. Release the worker,
the receiver and the console together ([upgrading](upgrading.md)).
