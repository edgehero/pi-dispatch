# Named locks

A named lock makes the jobs of several triggers run one at a time. Every job of every trigger that names the same
lock waits for the one before it, whichever repository or item it is for and whichever host takes it.

Use one when jobs share something that only one of them may use at once: a test stack that a deploy job publishes to
and then tests end to end, a shared test login, one test customer in a payment sandbox.

```json
{
  "on": { "type": "label", "any": ["pi:deploy-check"] },
  "run": { "kind": "github", "flow": "deploy-check", "locks": ["web-test-stack"] }
}
```

Put the same name on every trigger whose jobs must not overlap, in every repository. Nothing else declares a lock.

## Choose one lock by repository

When two repositories can work independently, keep one GitHub issue label rule and let each job take the
name for its repository. Upgrade all readers before using triggers file version 23.

```json
{
  "version": 23,
  "triggers": [{
    "on": { "type": "label", "any": ["work"] },
    "run": {
      "kind": "github", "flow": "fix",
      "repositoryLock": {
        "default": "shared",
        "byRepo": { "github:acme/web": "web-work", "github:acme/api": "api-work" }
      }
    }
  }]
}
```

Two issues in `acme/web` wait for each other. A job in `acme/api` can run at the same time. Every other
valid repository uses `shared`. Use an ordinary `locks` list for resources all jobs share, such as a test
environment. Project limits, host slots and spending caps still apply.

Write the map in the triggers file. Use a mandatory `default` and at least one exact `github:owner/name` entry.
Repository names ignore case. Each value is one literal lock name. Duplicate repositories differing only in
case, invalid names, a missing default, other trigger types and combinations with `locks` or `replicas` are
refused. An absent or malformed job repository cannot take the default. The receiver queues the chosen
name and the worker checks again at pickup. The console and doctor list all possible names.
Drain queued and running jobs before changing which repositories must exclude each other.

## What a lock does

- **It is held for the job's whole life.** A job takes it when a worker picks it up, before anything is spent, and
  holds it until its container is gone. For a deploy job that covers the deploy and the end-to-end tests inside it.
- **It is given back on every end**: success, failure, a cancel, a timeout, and a crash (see below).
- **Waiting is never a refusal.** A job that finds the lock held waits and asks again after 5, then 10, then 20 seconds.
  It holds nothing while it waits: no project slot, no host slot, no budget. So the project's other jobs keep running.
- **Oldest first.** When a lock is given back, the job that was made first gets it, on any host. A console retry keeps
  its job's age, and a recovery takes the place of the run it recovers. A job that has not asked for a minute (it was
  cancelled, or every host is full) leaves the line until it asks again, and then goes back to its place by age.
- **Several locks at once.** A job that names more than one lock takes them all together, once it is first in line for
  every one of them. Until then it holds none of them, and keeps its place in each line.
- **On any host.** The holder and the line live in Valkey, so two hosts never run two jobs that hold one lock.
- **It fails closed.** When Valkey cannot be read, a job that names a lock waits ("who holds it is not known"). It never
  starts on a guess. This is the one fleet bound that does not let jobs through when Valkey is down.

## Where you see it

- **The console:** a waiting job says "Waits for a named lock another job holds", with the lock, the run that holds it
  (a link), its place in line, when it gives up, and that it holds no project slot. Fleet > Locks lists every lock with its
  holder and its line, and says of a holder that waits for an answer which question that is, since when and until when at most.
- **`/feed`:** the job's `deferred` line has `why: "lock-busy"`, `lock` and `holder` (the holding job's id), so a
  program that reads the [lifecycle feed](lifecycle-feed.md) knows what it waits for.
- **`pi-dispatch status`** lists it among the waiting jobs.
- **`pi-dispatch doctor`** lists each lock the triggers file names: free, or held by which job on which host with its
  claim's time left, and how many jobs wait. It warns when the holder's host publishes no live row (its worker stopped:
  the lock comes back when it starts again, or when the claim lapses) and when Valkey cannot be read.

## How long a job waits

At most `PI_LOCK_WAIT_MAX_MS`, two hours by default, counted from when the job first met any of its locks (on
Valkey's clock, so hosts whose clocks differ agree). After that it ends
`lock-wait-expired`: nothing was reserved or spent, and the comment on its item names the lock and the job that held
it. Run it again when the lock is free.

The setting is per host, read by the worker that picks the job up. Set it the same on every host, in the host's `.env`
or from the console (Settings, Connections, the host's environment). A change takes effect when that host's worker
restarts.

## While a question waits

A run that [waits in its sandbox](questions.md#a-sandbox-that-waits) for an answer (`run.pauseHours`) keeps the locks of `run.locks`
for at most 15 minutes, over all its questions together. Then its sandbox is closed and the lock is free: something half finished may stand behind it, so nothing goes on
there after another job had its turn. Fleet > Locks shows such a lock with its question and **Free it now**, which closes the sandbox
at once and leaves the question open.

A lock that protects nothing shared and only makes jobs take turns can be given back at once. Write the entry as an object:

```json
"locks": ["staging-stack", { "name": "billing-turns", "whilePaused": "give-back" }]
```

`"whilePaused": "keep"` is what a bare name means. The run takes the lock again before it goes on, and stands in line for it as
long as its sandbox may wait: `PI_LOCK_WAIT_MAX_MS` does not end that wait. The lock of a `run.repositoryLock` is always given back. A run that
names both kinds follows the first rule. In the browser it is the box **Given back while it waits** under Shares a lock on the automation's Edit tab. An
entry written as an object needs triggers file version 24.

## When a job's container does not stop

If a job's container cannot be confirmed stopped (the runtime did not answer a stop), the job keeps its locks, renewed
every 5 minutes, until the runtime says the container is gone. Another job never starts beside a container that may
still be deploying.

If a worker dies while its job holds a lock, the lock is held until that worker starts again: its boot reaper stops
the old containers first, then it gives back the locks of its own jobs. If the worker does not come back, the lock is
given back 35 minutes after its last renewal.

## Changing a trigger's locks

The jobs a trigger queues carry its lock names, and the worker also reads them from its own triggers file when it
picks a job up. A job takes both lists. So:

- a lock you add to a trigger also holds the jobs it already queued;
- a lock you remove still holds the jobs it queued before; cancel one, or let it run;
- a host whose triggers file differs, or that has none, still holds the lock a job was queued with. Keep the same
  `triggers.json` on every host all the same.

A job whose trigger was edited so that it no longer matches still waits for the locks it was queued with. A lock you
added to that trigger after the job was queued is the one it does not take.

## Rules

- A name is 1 to 32 of `a` to `z`, `0` to `9` and `-`. A static list names at most 4. A repository map selects one per job.
- `run.locks` cannot be combined with `run.replicas`, and a watch rule takes none.
- A near miss such as `run.lock` is refused, never dropped.
- `pi-dispatch triggers check` lists each lock with the triggers that name it.
- A `scoped-limits.json` row cannot start with `lock:`.

## What it does not cover yet

- **A job chained after a run takes no lock**, and neither does a fork. A deploy job that chains a second job lets that
  job run beside another deploy.
- **There is no shared mode**, where a deploy takes a lock alone and end-to-end runs of the same commit share it.
- **The wait limit is one per host**, not per trigger.

## Upgrading

`run.locks` makes the triggers file version 19, and a job that carries lock names is job data version 19. A worker from
before named locks holds every job of such a file, and a receiver from before keeps its last good file. Upgrade the
worker, the receiver and the console on every host before you name the first lock ([upgrading](upgrading.md)).
