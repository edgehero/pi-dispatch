# Residents

A resident is a long-running service of yours that pi-dispatch starts, watches, restarts, stops and records, outside
the job slots. It is a pi extension command baked into an image you build from the job image. It keeps its state in one
folder, reads the lifecycle lines of the jobs it follows from its own copy of the feed, and holds no slot, no folder
lock and no job's limits. A controller that reacts to job ends in seconds is the case it is made for: as a cron job it
would start a container every few minutes and spend most of its slot time doing nothing.

This release runs residents that hold **no credential**: no model key and no forge token. An entry that names
`models`, `secrets`, `secretsProfile`, `dayHoldUsd`, `forge` or `secretFiles` loads (the file is judged by its whole
schema, so no later file version is needed), but it is refused before its start as `credentials-not-built`. Not yet:
model keys with a day hold spent in segments, a writer's renewable forge token, decision models, and the console's
Residents tab come in later releases.

## What a resident gets, and what it does not

Each resident runs as one container, `pi-resident-<name>`, on its own `--internal` network `pi-resident-<name>-net`,
with the job's isolation flags (all capabilities dropped, no new privileges, a process limit, no pull), a read-only
root and a memory-backed `/tmp`. Its mounts are its own, none host-wide:

| Path | Mode | What |
|---|---|---|
| `/state` | read-write | the entry's `folder`, the only thing that survives a restart |
| `/run/pi-dispatch/heartbeat` | read-write | the folder of its beat file |
| `/feed` | read-only | its copy of the job lifecycle feed, only the lines its `reads` names |
| `/exchange/out`, `/exchange/in` | read-write, read-only | with an `exchange` only: its directory and its partner's |

There is no workspace, no `/job`, no overlay, no run record, no logs folder and no daemon socket. Nothing can steer it:
no published port, no terminal, no exec. Its standard input carries only the exit key, then closes, as a job's does.

It reaches the network only through the egress proxy, and from its own network the proxy admits a CONNECT to port 443
of a host its entry lists, and nothing else: no plain HTTP, no other port, no other host, even one the allowlist holds
for jobs ([egress](egress.md#residents)). A host it lists must still be on the allowlist.

Its size is its own: `memory` and `cpus` (default `1g` and `0.5`, at most `PI_RESIDENT_MAX_MEMORY` and
`PI_RESIDENT_MAX_CPUS`), a hard `--cpus` under its own parent cgroup `piresident.slice`. The host budget sets it aside:
a resident starts only while one job of the default size still fits beside it, and from then on jobs see the budget
less its size, while it runs and while it waits to restart, until it is refused, paused, stopped as a crash loop or
stopped ([sizing](sizing.md)). Residents start one at a time, so each start is judged with the ones before it counted.
A resident is never a job, so `PI_CONCURRENCY` does not count it.

## Build its image

A resident's image is derived from the job image of the same release, which declares the `resident` capability, and
it bakes its extension into pi's own user folder, `~/.pi/agent/extensions`. Only extensions baked there load: no
repository, overlay or package tier, and nothing under `/state` is read as configuration.

```dockerfile
FROM ghcr.io/edgehero/pi-job:<version>
COPY --chown=pi:pi controller.js /home/pi/.pi/agent/extensions/controller.js
```

Build it on each host that runs the resident and pin it by digest in the entry. The worker never pulls an image: one
this host does not hold is refused as `image-missing`. `docker images --digests` (or `podman images --digests`) shows
the digest. If it shows `<none>` for your image, push the image to a registry first (a local `registry:2` container is
enough) and pin the digest the push printed, under that registry's name, for example
`localhost:5000/triage@sha256:<64 hex>`.

The extension registers the command the entry names and is expected to run until it is stopped. The worker sets:

- `PI_RESIDENT_NAME`: the entry's name.
- `PI_RESIDENT_HEARTBEAT`: the beat file's path. Touch it at least every `heartbeat.missedAfterSeconds`; without a
  beat in that window (counted from the container's start for the first one) the container is restarted. Only the
  file's time is read, never its content, and a link in its place counts as no beat.
- The proxy variables a job gets, so a `fetch` through Node goes through the proxy.

What it can rely on: `/state` persists across restarts and nothing else does; `/feed` grows by appended lines, so keep
your own cursor in `/state`. A line may appear twice after the worker crashed. Lines can also be missed: a cursor of
the worker's that it cannot read starts the copy again at the start of the current UTC day, and day files older than
`PI_LOG_RETENTION_DAYS` are removed. A command that returns counts as a crash and is restarted. Exiting 2 stops the
resident until a person resumes it.

## The entry

Residents live in the `residents` block of `triggers.json`, keyed by name. The block needs file version 14
([triggers](triggers.md#residents)).

```json
{
  "version": 14,
  "triggers": [],
  "residents": {
    "triage": {
      "purpose": "Label new issues on acme/app",
      "image": "ghcr.io/acme/triage@sha256:<64 hex>",
      "command": "/triage --watch",
      "folder": "/srv/residents/triage",
      "worker": "mini2",
      "venue": "local",
      "egress": ["api.github.com"],
      "reads": { "repos": ["github:acme/app"] },
      "heartbeat": { "missedAfterSeconds": 120 },
      "restart": { "maxRestarts": 5, "withinMinutes": 10 }
    }
  }
}
```

- The name is 2 to 24 of `a-z`, `0-9` and `-`, starting with a letter, and never holds `pi-`.
- `worker` names the one worker that runs it. Every other worker leaves it alone.
- `venue` is `local` or `podman`. The OpenShell venues are refused.
- `folder` and the exchange directories are absolute paths without `:` or `,`, which a mount cannot carry.
- `reads` names what its feed copy holds: trigger ids (cron, local events and watch rules), forge repositories as
  `<forge>:<owner>/<name>`, and local folders (a job in that folder or below it). A forge trigger has no id, so follow
  its jobs by their repository. Without `reads` the copy stays empty.
- `exchange` joins two residents of one worker: each names the other, with `out` and `in` swapped.
- Only a person widens an entry, by editing the file. No console form, tool or worker writes the block, and every
  writer of the file keeps it as it is. A changed entry restarts the resident from the new entry at once.

## Before a start

Each start is judged again. A refused resident shows `refused` with one of these reasons and waits (5 seconds, then
longer, at most a minute between tries). [Reasons](reasons.md#resident-refusal-reasons) says what each means.

| Reason | What to do |
|---|---|
| `credentials-not-built` | Remove the credential and spend fields: this release runs residents without them |
| `egress-host-not-allowed` | Add the host to `egress-allowlist.conf`, or remove it from `egress` |
| `private-endpoint-unknown` | Declare the endpoint in `private-endpoints.json` |
| `size-above-max` | Lower `memory` or `cpus`, or raise `PI_RESIDENT_MAX_MEMORY` or `PI_RESIDENT_MAX_CPUS` |
| `project-unknown` | Add the project to the projects file |
| `folder-overlap`, `folder-unreadable` | Keep its folder and exchange directories apart from the deployment's folders, the stores no local job may use (the subscription store, the kept sandboxes, the envelope's folder), the artifacts store, the settings file's folder, every trigger's folder and skills folder, and every other resident's |
| `host-budget` | Free room on this host: one job of the default size must still fit beside it |
| `egress-off` | Residents need the egress policy: remove `PI_EGRESS=0` |
| `egress-not-ready` | `pi-dispatch up`, then `pi-dispatch egress render` and the reload it prints |
| `image-capability`, `image-missing` | Build the image from this release's job image, on this host, and pin its digest |
| `venue-unsupported` | Add the venue to `PI_BACKENDS` |
| `history-unwritable`, `residents-dir-unwritable` | Let the worker write its logs folder and `PI_RESIDENTS_DIR` |
| `pause-unreadable`, `lease-unreadable`, `runtime-unavailable` | Valkey or the runtime did not answer; it tries again |
| `run-args-refused` | The worker would not build its container on that venue (on Podman, no job user to map): check the venue's job-user lines in doctor |

A job whose folder is, holds or lies inside a resident's folder or exchange directory is refused before anything is
spent (`resident-folder`). Residents never take the folder lock.

## Running, restarting and stopping

The supervisor ticks every 5 seconds. A crash, a missed beat or a command that returned restarts the container after a
backoff of 5 seconds, doubling to 5 minutes, which starts over after 10 healthy minutes. When a failure would be
restart number `maxRestarts + 1` inside `withinMinutes`, the resident is stopped as `crash-loop` instead and stays
stopped until a person resumes it. Exit 2 stops it as `exit-2` the same way.

A segment is one container's life, and ends at the latest at 00:00:00 UTC: the worker then stops it and starts a fresh
one at once. That is not a restart and counts as none. Once the worker is stopping, nothing is restarted: a container
that ends then is recorded `worker-stop`.

Every stop runs in one order: the credential is withdrawn (residents hold none yet), the container is stopped with a
30-second grace, its grant and network go, then its record and audit row are written. A start's audit row is written
last, right before its container, so a start refused at any step writes none. The record is
`<logs>/residents/<name>.s<n>.json`, its output beside it as `.log` (kept to 16 MiB, its newest part), and every start,
stop, pause and proxy re-attach is a line of `<logs>/residents/audit/YYYY-MM.jsonl` ([backup](backup.md)).

## Pause, resume and the kill switch

```
pi-dispatch resident list
pi-dispatch resident pause triage
pi-dispatch resident resume triage        # asks to confirm, or --yes
pi-dispatch resident logs triage
```

A pause stops the resident on its worker's next tick and holds until its resume. Resume clears any stored stop (a
person's pause, an exit 2 or a crash loop) and starts it again from the current entry.

The fleet's kill switch covers residents: while `pi-dispatch pause` holds (the `pi-jobs` queue), or this worker's own
host queue is paused, its residents are stopped, and they start again on the first tick after both are resumed. A
pause flag the worker cannot read starts nothing.

## Two workers, one name

Only the worker the entry names tries to run it, and it holds a lease in Valkey while it does: renewed every 5 seconds
and lost after 30. A worker that has not renewed it for 15 seconds stops the container with a 5-second grace, so it is
gone before the lease can pass to another, and writes nothing more. If two workers carry the same name by mistake, one
runs it and the other shows `elsewhere`. A worker that dies leaves its container running until the next UTC midnight
at most: the runner ends the segment itself a minute after midnight if no stop came.

When the worker starts again, before it takes any lease and whether or not an entry still names it, it lists every
`pi-resident-*` container and network on its venues. A container lives on one host's runtime, so one whose lease
another process on this host holds is left alone (a second worker carrying the same name on this host, or the dead
worker's own lease, which lapses within 30 seconds and is then swept). Every other one is stopped, its network and
grant removed, and its open segment recorded as crashed. Right after the worker takes a lease, a container of that name
still there is stopped the same way before the resident starts. A listing that fails is asked again every few seconds,
and no resident starts on that venue until one succeeds ([multi host](multi-host.md#residents)).

## Doctor

`pi-dispatch doctor` prints one line per resident this host serves: its state, its segment, its heartbeat's age (from
its last beat, or from its container's start when there is none yet) and its restarts, or why it is refused and what
to do, and one line on whether the running proxy holds the residents' rules. Its host budget line and the jobs' CPU
quota line are the budget less what the residents this host's worker serves set aside, the paused ones left out, and
the budget line says how much that is.

## Upgrading

The `residents` block needs triggers file version 14. Every worker must run this release before the file holds the
block, then every receiver, then the console; only then add it. An older worker holds every job while the file is
stamped 14, an older receiver keeps its last good file on a live reload and refuses to start on a restart, and an
older console refuses to write the file ([upgrading](upgrading.md)). The job image moves with the worker: a resident's
image is built from it.
