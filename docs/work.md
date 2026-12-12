# Work items

One piece of work is many runs: the run a label started, the run an answer resumed, a comment's run, a merge review.
pi-dispatch keeps one **work record** per issue or pull request, so every run on it, its cause and what the item cost
so far are in one place (issue #1309).

## What the record holds

The record is kept by the worker in Valkey, one per item, under `work:i:<item>`. The item is written forge first and
in lower case, as the roadmap writes its references: `github:acme/web#12`, `gitlab:acme/web!7`. Every forge here reads
a repository's path without case, so `Acme/Web` and `acme/web` are one item.

| Field | What it holds |
|---|---|
| `runs` | The newest 50 runs on the item, newest first: the run id, its flow, the trigger row that started it, its outcome and reason words, what it cost and why it started (below) |
| `spentMicros` | What every run on the item cost, in millionths of a dollar: the amount the dollar windows settled, or the metered cost where no window applied. Runs past the newest 50 still count |
| `pr`, `checks`, `review`, `mergeable`, `gate` | The item's pull request and where it stands. Empty until the pull request look fills them |
| `since`, `updatedAt`, `lookedAt`, `closedAt` | When the record began, its last write, the last look, and when the item closed |

A run's cause is one of `start` (the trigger that started the work), `answer` (a question or approval answered, or a
reply to a parked run), `comment`, `review` (a merge review of the pull request), `drive` (the roadmap's drive) and
`follow-up`. It is read from the job itself, never from what anyone wrote.

The record holds no title, no comment text and no branch name: references, run ids, numbers, closed words and times.
The flow is the operator's own name for it.

**Which runs are listed.** Every run on an issue or a pull request, a refusal before it started included, since a
refusal is an answer to someone's request on that item. A merge review is listed on the item whose change it reviewed.
Runs on no item are not listed: a cron run on a repository (until the look finds its pull request), a roadmap's own
jobs, local jobs, and pi-dispatch's internal runs (grouping questions, drafting answers, a dispatcher's decision, a
model check). An attempt the queue retries, or a run that continues as a recovery, adds what it cost and stays open
until its last record ends it. A record written twice adds nothing twice.

A run on a pull request has a record of its own for now. Once the pull request look lands (a later part of #1309), a
run on a job's own pull request (a review trigger, a comment on it) is listed with its issue's runs instead, after the
look has joined the pull request to its issue.

## How long it is kept

35 days after its last write. Every run and every look writes it again, so an item still being worked on keeps its
record; one that closed, or that nothing touched for 35 days, lets it go. The value is `WORK_KEPT_MS` in
`worker/src/retention.mjs`.

## Reading it

On the worker's host:

```sh
pi-dispatch status --target owner/repo#12
```

The one JSON line gains `work`: the item's record on each forge that holds one (normally one; a repository of the same
path may exist on two forges). `work` is `[]` when nothing was recorded. When the store did not answer in time, or a
record was written by a newer release, the line says `workUnavailable` with a code instead, never an empty list that
reads as no work.

## Upgrading

The record is new state in Valkey: see [upgrading](upgrading.md#unreleased-work-records-1309). Workers of an earlier
release write no record, so in a mixed fleet an item lists the runs that ended on upgraded workers only.
