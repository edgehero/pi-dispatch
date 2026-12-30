# Sizing jobs

Every job runs in its own container, and every container has a **size**: the memory it may hold and the CPU weight
it gets (its **weight** is its share of the CPU when jobs compete for it, not a cap). Every worker also keeps a
**host budget**: how much memory and CPU its running jobs may hold together. A job starts only when its size fits
beside what already runs on that machine.

Out of the box every job is `4g` and `2` CPUs, and the budget is read from the machine. That is a sane start, and
this page is how you go from there to sizes that match your projects:

1. [Measure first](#1-measure-first): let the runs record what they use.
2. [Set a size per project](#2-set-a-size-per-project).
3. [The host budget](#3-the-host-budget): what a machine offers, and when a job waits or is refused.
4. [Fairness](#4-fairness-minjobs-and-hostshare): `minJobs`, `hostShare` and the room kept for a big job.
5. [The CPU reserve across all jobs](#5-the-cpu-reserve-across-all-jobs).
6. [Reading the suggestions](#6-reading-the-suggestions).

Then [a worked example](#a-worked-example) on one 64 GB machine with three projects. The reference for each setting
lives with its feature: [job sizes](scoped-limits.md#job-sizes-version-3) in scoped limits, [the host
budget](multi-host.md#the-host-budget) in multi host, and [what each run
records](insights.md#what-each-run-records-about-resources) in insights.

## What is isolated, and what is not

A size isolates **memory and CPU**, and nothing else.

- **Memory is a hard limit.** A job holds at most its `memory`, with no swap beyond it, and a job that needs more is
  stopped alone (`oom-killed`) while its neighbours keep running. Docker with `SwapLimit` false cannot hold the swap
  part; doctor warns there.
- **A sandbox that waits for an answer keeps its memory, and no slot and no CPU.** Its `memory` stays counted in the host
  budget ([a sandbox that waits](questions.md#a-sandbox-that-waits)). When a job does not fit, the one that has waited longest
  is put to sleep and its memory is free.
- **CPU is shared by weight, inside a ceiling.** Under contention a job with more `cpus` gets more CPU than one with
  fewer. No single job may use more than the host's CPU budget, and all jobs together stay inside it where the
  [CPU reserve](#5-the-cpu-reserve-across-all-jobs) is in place.
- **Processes** follow the job's memory too: [how many a job may have](#how-many-processes-a-job-may-have).
- **Disk I/O bandwidth is not isolated.** Jobs share the disk: one job that reads or writes a lot slows the others.
- **Disk space is not isolated.** A job's clone, its build output and its container's writable layer all land on the
  machine's disk, and one job can fill it for everyone.
- **Network bandwidth is not isolated.** Jobs share the machine's link and the egress proxy in front of it.
- **The page cache counts toward a job's memory.** The page cache is the kernel's copy, in memory, of files read or
  written recently. Files a job reads fill the cache, and that cache is charged to the
  job. So a job that reads many files shows a memory peak at its limit even when it was never short: the kernel gives
  cache back before it kills anything (measured: a `512m` container reading 1.2 GB of files peaked at exactly `512m`,
  with no kill). That is why a peak at the limit raises no suggestion, and only a confirmed out of memory kill does.

## Disk space in doctor

`pi-dispatch doctor` reads filesystem capacity for `PI_JOBS_DIR`, `PI_SANDBOX_DIR`, `PI_LOGS_DIR`
and `PI_ARTIFACTS_DIR`, with the same defaults as the worker. Each line shows MiB available to the
worker account, total MiB and the free percentage. Below the clean-up mark (15% or 30 GB, [below](#a-machine-keeps-its-own-disk-free)) is a
warning. Run doctor as the worker account so reserved blocks and directory access match.
If a directory does not exist yet, doctor measures its nearest existing ancestor and says so.
A permission error, I/O error or unsupported capacity read warns that space is unknown.

These are filesystem readings, not directory sizes. Several lines can describe the same disk;
do not add them together. Docker's own disk, which can be inside a Docker Desktop or OrbStack VM, has
a line of its own below them, from what the worker last read.

## A machine keeps its own disk free

Images, build cache, kept sandboxes and the files of runs fill a machine until no job can start. The worker looks at its
disks every five minutes, and at Docker's own disk too, and cleans up by itself.

**Below 15% or 30 GB free**, whichever is less, it removes, in this order, until there is room again:

1. Kept sandboxes, the oldest first, also before their time is over. One you pinned stays, and so does one a question is open on.
2. Files of runs whose time is over. Nothing younger goes.
3. Job images nothing names any more. The version before the one you use stays, so you can go back.
4. Docker's build cache that was not used in the last 72 hours.

**It removes only its own images**: the ones `pi-dispatch up` or `doctor --fix` pulled on this machine, and the ones a person
ticked. You tick one on the machine's [Settings](console.md#a-machines-settings), under Images it may remove. An image you built, or pulled by hand, stays until you tick it, and so does anything of another program. An image
stays as long as an automation (also one that is switched off), a resident, a kept sandbox, a job in line, an open question or `PI_JOB_IMAGE` names it, or
a container uses it, also a stopped one. If Docker, the triggers file, the kept sandboxes or the queue could not be read, or a file of
them is missing, no image goes. If you have no triggers file at all, no image goes either: write one with an empty list, `{ "version": 1, "triggers": [] }`.

Each thing goes only for the full disk it is on: a full logs disk removes no sandbox. After each clean-up the worker rests 15 minutes.

**Two deployments on one Docker** leave each other's images alone. Each keeps a small empty volume on that Docker
(`pi-dispatch-images-...`) that says which images it uses, written again within half a minute after your triggers, projects or pulled images change. An image both pulled goes for
neither. Remove the volume of a deployment that is gone, or its images stay for ever. Never remove that of one that still runs.

**Below 5% or 10 GB free**, whichever is less, this machine starts no new job. Running jobs finish, and jobs in line wait or go to another
machine. No queue is paused. It starts jobs again by itself a quarter above that limit, at least 2 GB above it, also after a restart in between.
You get at most one notice a day for a disk, through [`PI_ON_FAILURE`](notifications.md#pi_on_failure-one-command-wired-by-you):
`host-disk-docker failed disk-critical <host>`, with the disk in the first word. `pi-dispatch status` names the machine under `diskHolds`, and
the console says it on Fleet and on the overview.

Each disk has its own numbers:

| Disk | Cleans up below | Starts no job below | Starts jobs again at |
|---|---|---|---|
| 1 TB | 30 GB | 10 GB | 12.5 GB |
| 460 GB | 30 GB | 10 GB | 12.5 GB |
| 60 GB | 9 GB | 3 GB | 5 GB |
| 20 GB | 3 GB | 1 GB | 3 GB |
| 10 GB | 1.5 GB | 0.5 GB | 1.5 GB |

The limit is always under the clean-up mark. If your settings ask for more, it starts at four fifths of that mark, and doctor says so.

After `docker system prune -a` Docker may have no image left to measure its disk with. A machine that held its jobs then keeps
holding them until you pull the job image: its page in the console has the button, and doctor names the command. If Docker or Podman does not answer for a whole day, its disk holds no job any more.

On a disk under 20 GB, 2 GB above the limit would be more than the clean-up asks for. There jobs start again at the clean-up mark, 15%.

On a disk that other files fill, cleaning may not be enough: the machine then keeps
holding its jobs until you free space or lower the mark. **Before you upgrade, check the disk**: a machine that is
under 5% or 10 GB free starts no job after the upgrade.

| Setting | Default | What it does |
|---|---|---|
| `PI_DISK_LOW_PERCENT` | 15 | Clean up below this percentage free. `0` never cleans up for the disk's sake |
| `PI_DISK_LOW_GB` | 30 | Or below this many GB, where that is less. `0` is the percentage alone |
| `PI_DISK_CRITICAL_PERCENT` | 5 | Start no new job below this percentage free. `0` never holds a job |
| `PI_DISK_CRITICAL_GB` | 10 | Or below this many GB, where that is less. `0` is the percentage alone |
| `PI_BUILD_CACHE_KEEP_HOURS` | 72 | Build cache used within this many hours stays |

These work at every `PI_SWEEP_INTERVAL_HOURS`, `0` included: that setting says how often old things go by their age. Images whose
time is over also go on that timed sweep, on a disk with room too.

`pi-dispatch doctor` shows how much each part uses, what may go, which images would go and why the others stay. What was
removed is pulled or built again when a job needs it.

On Podman the worker looks at the disk, removes kept sandboxes and old files, and holds jobs, but it does not remove images or cache.

### When Docker stops while a job runs

A job that ran when Docker stopped, or when the disk had no room at all (under 1% or 2 GB), did not fail by itself. Its issue says that the
machine stopped it, and the job goes back in line **once**, by itself, when Docker has answered for half a minute.

**Only when the machine did cut it short.** A container can finish its work, and push it, while Docker is away. When Docker is back, the
worker looks: a container that still runs is stopped, and one that Docker says was killed counts too. Where nothing shows it, the
job does not run again. Its issue says so, and you decide. A job that you killed or cancelled, that ran out of time or out of
memory, never runs again by this.

It keeps the run it was counted for, so a limit on runs counts it once. If it fails that way again, it ends as failed. After a day without
its machine it ends as failed too, also when Docker is still down. Until then its page says "Waits for its machine", and you
can cancel it there or with `pi-dispatch cancel <job>`.

Such a run did use tokens before it was stopped, and the new run uses its own.

## How many CPUs a job's tools see

A job's memory is a hard limit at its size, but its CPUs are only a weight, and nothing inside the container can see a
weight. A tool that asks how many CPUs it has gets a number that is not the job's `cpus`, and usually a much larger one:

- With the job image's Node, on a host with cgroup v2, `os.availableParallelism()` reads the container's CPU limit,
  rounded down to a whole number. On Docker and Podman that limit is the host's CPU budget and the same for every job:
  15 on the machine of [the worked example](#a-worked-example), whatever the job's size. On OpenShell the limit is the
  job's size itself, so there it reads the size rounded down from one CPU up.
- Under one CPU (`0.25` to `0.99`) the limit rounds down to 0, which Node ignores, and on a host with cgroup v1 it
  cannot find the limit at all: in both cases it reads every CPU of the runtime instead. On OpenShell that is any job
  sized under one CPU: its tools see the gateway's whole machine while `PI_JOB_SIZE_CPUS` says 1.
- `nproc` reads every CPU of the container runtime, the reserve included, on every venue.

So a tool counts at least the limit rounded down, and sometimes more. A Node of another version in your own image may
count differently: this repository's CI checks that the job image's Node bundles the libuv this was read at.

A tool that starts one worker per CPU it sees therefore starts far more workers than the size was planned for, and all
of them share the job's memory. jest 30 and vitest 2 both start one worker per CPU less one by default, so on that
machine a default job (`4g`, 2 CPUs) runs 14 of them in its `4g`, and can end `oom-killed`.

So every job carries its size in two variables, which the job's commands, a flow or a repository's own scripts can read:

| Variable | What it holds |
|---|---|
| `PI_JOB_SIZE_CPUS` | the job's `cpus`, rounded up to a whole number (`1.5` is `2`, `0.25` is `1`) |
| `PI_JOB_SIZE_MEMORY_MIB` | the job's `memory` in MiB (`4g` is `4096`) |

They describe the size and limit nothing: the container's own limits do that. Neither a trigger's `run.secrets` nor
`PI_FORWARD_ENV` can set them, and a [sandbox](sandbox.md) carries them for the size it records. Size a per-CPU
pool from them, with a fallback for a job on a worker from before them:

```sh
npx jest --maxWorkers="${PI_JOB_SIZE_CPUS:-2}"
make -j"${PI_JOB_SIZE_CPUS:-2}"
VITEST_MAX_FORKS="${PI_JOB_SIZE_CPUS:-2}" VITEST_MIN_FORKS=1 npx vitest run
```

Use the variable where a script would write `$(nproc)`. vitest 2 needs `VITEST_MIN_FORKS` beside `VITEST_MAX_FORKS`,
because it refuses a minimum above the maximum. A job that was killed for its memory while a pool like this ran may
need a smaller pool rather than a larger size, so the size suggestion for such a run names how many CPUs its tools
counted at least (see [Reading the suggestions](#6-reading-the-suggestions)).

## 1. Measure first

Change nothing yet. Every run already records what it was given and what it used:

- **`size`**: the memory and CPUs the job got (`memMiB`, `cpuCenti` in hundredths of a CPU) and where they came from
  (`trigger`, `project`, `env` or `default`).
- **`resources`**: what its container used, read from its own cgroup (the kernel's group that holds a container's
  processes and keeps count of, and limits, what they use) at the end of the run: the memory peak, CPU time,
  how long the CPU ceiling held it back, out of memory kills, memory pressure and the process peak. The fields are
  listed in [insights](insights.md#what-each-run-records-about-resources). A run on a job image from before sizes
  records `null` here, so pull or rebuild the job image first.

Where to see them:

- **The run record** itself, `<PI_LOGS_DIR>/<jobId>.json`.
- **The project's page** in the console (a project's Settings, [Money and size](console.md#a-projects-job-size)): **One job gets** draws the memory peaks
  of its runs over the last 30 days against the size each was given.
- **The panel's PROJECTS view** (`j` in `/dispatch`): each project's size and the p95 of its runs' memory peaks and
  cores used (the p95 is the value 95 of every 100 runs stay at or below, so one odd run does not move it).
- **`pi-dispatch doctor`**: one line per project with its size and what its runs suggest.

A run record written by a newer pi-dispatch (issue #761) counts toward no suggestion, since its numbers may mean
something else in that release. Doctor and the panel's PROJECTS view say how many they left out ("2 records from a newer
pi-dispatch not read"); the project's page does not say so yet.

Only runs that carry both `size` and `resources` count, which means runs of an upgraded worker with an upgraded job
image: the count starts when you upgrade, not before. Only runs at the current size or larger decide, so after a
change the count starts again: "not enough runs at 4g (0; 20 at smaller sizes)" says how many it counted and how many
smaller ones the chart draws but the verdict does not. A lowering needs at least 10 such runs of the project in the
last 30 days (until then doctor says "not enough runs to suggest a size yet"), and a raise needs one confirmed out of
memory kill. A run's CPU time counts even where the venue reports no throttled time (cgroup v2 writes it only with the
cpu controller on); the "held back by the CPU ceiling" fact reads only the runs that report it, and needs at least 10
of them. These numbers are produced inside the job's container, which runs code the job controls, so read them
as advisory: a job can inflate them or report less.

## 2. Set a size per project

A size lives on a project's row in the scoped-limits file, so first group the repos and folders into projects
([projects](projects.md)). Then give the row a `memory`, a `cpus`, or both:

```json
{
  "version": 3,
  "limits": [
    { "scope": "project:shop", "memory": "8g", "cpus": 4 },
    { "scope": "project:docs", "memory": "1g", "cpus": 0.5 }
  ]
}
```

- **`memory`** is a whole number of megabytes or gigabytes: `"512m"`, `"1536m"`, `"8g"`. At least `512m`.
- **`cpus`** is a number with at most two decimals, at least `0.25`. It is a weight, not a cap: it decides how CPU is
  split when jobs compete, and an idle machine lets any job use the free cores up to the host's CPU budget.
- **Everything else gets the default:** `PI_JOB_MEMORY` and `PI_JOB_CPUS` in `.env`, `4g` and `2` unless you set
  them. A row that sets only one of the two takes the other from there. A bad value stops the worker at boot.
- **No swap beyond memory.** A job that needs more memory needs a bigger size, not swap.
- **`/dev/shm`** is half the job's memory, at most `1g`. Nothing sets it separately, and what a job writes there
  counts toward its memory.
- **Processes** follow the memory: 512 up to `4g`, then 128 for each GB, at most 4096
  ([how many a job may have](#how-many-processes-a-job-may-have)). Nothing sets it separately.
- **A size needs `"version": 3`,** and only a `project:<id>` row may carry one. The tools (`dispatch_limit_add`,
  `dispatch_limit_edit`) write the version for you, behind your confirm. The panel's limit dialogs (`m`) keep a row's
  size as it is and cannot set one.
- **Upgrade and restart every worker before you write a size** ([the order](upgrading.md#the-order)). An older
  worker refuses a version 3 file when it starts, and one already running keeps its last good file, so neither the
  size nor any later edit applies on it.
  Doctor warns about such a worker on a fleet.
- **An edit applies to the next pickup.** A running job keeps its size. A retry or a deferred job is a new pickup and
  takes the size in force then.

- **One flow can have a size of its own.** Where a project's flows differ a lot, set `memory` or `cpus` on that flow's
  trigger instead ([its own job size](triggers.md#its-own-job-size)). The trigger's value wins over the project's, each of the
  two by itself.

The full rules are in [job sizes](scoped-limits.md#job-sizes-version-3).

### How many processes a job may have

A job may have so many processes and threads at once, so that one job cannot fill the machine with them:

| Memory | Processes and threads |
|---|---|
| up to `4g` | 512 |
| `8g` | 1,024 |
| `10g` | 1,280 |
| `32g` and more | 4,096 |

**A job at this limit may hang and give no error.** `node` that cannot start a thread waits for it forever. A large build gets there: a Java
language server alone took 142 threads. To see it, open the run and look under Resources for **Process limit**: it says how many
starts were refused. The run's record has the number in `pidsRefused`.

**Give such a job more memory.** For one that runs now, `docker update --pids-limit 1024 <job container>` lets it start more at once, without a
restart. A program that hangs already may stay so.
`pi-dispatch triggers check` shows the limit of each trigger that sets a memory of its own.

The OpenShell venue has a limit of its own, 2,048 for every size.

## 3. The host budget

`PI_CONCURRENCY` counts jobs, and a count cannot tell a `20g` job from a `2g` one. So each worker also keeps a budget
in memory and in CPU, set by four `.env` settings ([the full table](multi-host.md#the-host-budget)):

- **`PI_HOST_MEMORY_BUDGET` and `PI_HOST_CPU_BUDGET`** default to `auto`. `auto` reads the container runtime's own
  memory and CPU count (on Docker Desktop that is the VM's; on rootless Podman also the limits on the account's
  systemd user service), takes a reserve off for the machine itself, and never goes below one job of the default
  size.
- **The reserve** (`PI_HOST_RESERVE_MEMORY`, `PI_HOST_RESERVE_CPUS`, default `auto`) is 10% of the memory, at least
  `1g` and at most `4g`, and 1 CPU on a machine with 4 or more (else none). It is left for the system, the egress
  proxy, Valkey and the worker.
- **A value** (`64g`, `49152m`, `12`, `3.5`) is the budget itself: no reserve is taken from it. A value below one
  default job stops the worker at boot.
- **`off`** puts no limit on that resource. Only `PI_CONCURRENCY` then bounds it.
- The four budget settings are read from `.env` only, never from the panel's settings, and only when the worker
  starts, so a budget never moves under running jobs. Restart the worker after you change one.

To turn the budget off, so that only `PI_CONCURRENCY` bounds the jobs, put these lines in `.env` and restart the
worker:

```sh
PI_HOST_MEMORY_BUDGET=off
PI_HOST_CPU_BUDGET=off
```

To keep `auto` but change what it leaves for the machine, give a reserve a value: a memory amount such as `2g` or
`1536m`, a number of CPUs such as `0.5`, or `0` for none (`0g` is refused):

```sh
PI_HOST_RESERVE_MEMORY=2g
PI_HOST_RESERVE_CPUS=0.5
```

**On Docker Desktop the budget is the VM's,** not your computer's. To give jobs more, raise the memory and CPUs of
the VM in Docker Desktop's settings (Resources), then restart the worker so it reads the new size at once.

**Leave your computer headroom outside the VM.** On macOS and Windows every container runtime (Docker Desktop,
OrbStack, Podman machine) runs its daemon in a VM, and the VM's memory limit is memory your computer may have to give
it. A limit close to the computer's own memory leaves too little for macOS or Windows, their file cache and your other
programs: the computer swaps, and a swapping computer makes the daemon slow. On one such host (issue #1022, OrbStack
with `memory_mib` at 48 GiB) creating a container took 30 to 130 seconds, CPU-reserve reads timed out and helpers were
left behind; after the VM was restarted with its memory back, the same `docker run` took a quarter of a second. Keep
the VM's memory limit below three quarters of the computer's memory: `pi-dispatch doctor` warns, right after its host
budget lines, when the daemon of the local Docker venue (Docker Desktop, OrbStack, or a Podman machine that serves the
Docker API on this computer) runs in a VM with 75% of it or more, with both sizes and the setting to lower (OrbStack's
`memory_mib`, or the memory limit in the runtime's settings). On Linux the daemon is no VM, and nothing is said.

**`PI_CONCURRENCY` is the third dimension.** The budget counts it beside memory and CPU, and whichever is reached
first applies. Doctor says which one binds on this machine. Smaller sizes make it the one that binds: on a budget of
32 GiB, two jobs of 10 GiB and two of 6 GiB run together only when `PI_CONCURRENCY` is 4 or more. On a small machine the budget may run fewer jobs than
`PI_CONCURRENCY` allows: a 4 CPU machine has a CPU budget of 3, which holds one default job of 2 CPUs at a time.

**A job's `cpus` count as CPU set aside for it**, although the runtime only uses them as a weight. So a job's `cpus`
must fit the CPU budget beside what already runs, even on an idle machine.

**A job waits** when its size could fit this machine but does not fit right now. It goes back to the queue, asks
again about every nine seconds, keeps its place in line, and is never dropped or billed while it waits. The worker's
log says `host_budget_deferred` with its `why` when the wait starts, again only if the `why` changes, and
`host_budget_ended` when the job starts, with how many times it was put back (`deferrals`) and `waitedMs`.

**A job is refused** when its size can never fit: larger than the budget (`job-size-exceeds-host`), or larger than its
project's `hostShare` of it (`job-size-exceeds-share`). It is refused before anything is spent, no container starts,
and the forge comment names neither size (the worker log and the run record do). When that happens depends on the
setup:

- **A single machine** (no `PI_WORKER_NAME`) refuses every such job: there is no other machine to wait for.
- **A fleet** (`PI_WORKER_NAME` set) refuses only a job on this machine's own queue (its folders, its wait checks),
  which can run nowhere else. A job on the shared queue is never refused for its size: it is put back for 60 seconds
  for a machine it fits on, and doctor warns about a project that fits on no live machine. See [the host
  budget](multi-host.md#the-host-budget).

## 4. Fairness: `minJobs` and `hostShare`

Without anything more, a stream of small jobs could take every core the moment it frees, and a big job behind them
would wait forever. Two optional fields on a project row, and one rule that needs no setting, prevent that.

- **Room kept for the oldest waiting job.** The worker keeps room for the oldest job that waits for the budget, in
  memory, CPU and a job slot, so a smaller job that arrives later cannot take it. While that room is kept the machine
  may run below full for a moment: that is the price of not starving the big job. The oldest is the job that was due
  first: when it was queued, or the time of its schedule or its date when that came later. A start that failed, a
  Retry and a restart of the worker do not change that.
- **`minJobs`** (an integer, at least 1) is a soft minimum per machine. While the project runs fewer than that many
  jobs here, its oldest waiting job has room kept for it ahead of the oldest waiting job of all. It never stops a job
  that is already running. It needs a `memory` or `cpus` on the same row and may not be above the row's
  `concurrent`.
- **`hostShare`** (a whole percentage, 1 to 100) caps how much of one machine's budget the project's running jobs may
  hold together, in memory and in CPU (not in job slots). A job that would take its project past it waits, and keeps
  no room while it does.
- **Room is not kept for a job something else holds back.** A job deferred by another gate (a full scope, a busy model
  server, a pause window) keeps its place in line but no room. A job that stops coming back (finished elsewhere,
  removed) loses its place after a check of the queue.

Whether a machine can keep every minimum depends on its budget, so the file accepts any `minJobs`, and doctor warns
when a project's `minJobs` times its size is more than its `hostShare` of the budget, or when all projects' minimums
together are more than the budget. It counts the largest size a project's jobs can have on that machine, a trigger's own
size included.

## 5. The CPU reserve across all jobs

A job's `--cpus` ceiling bounds that one job. Several busy jobs together could still use every core, the reserved one
included. So every job container, sandbox and doctor probe runs inside one parent cgroup, `pidispatch.slice`, whose
CPU quota is the CPU budget. All jobs together then stay inside the budget, and the reserve stays free for the egress
proxy, Valkey, the worker and the rest of the machine.

Who sets that quota, and whether doctor can read it back, depends on the container runtime:

| Runtime | Who sets the quota | Does doctor read it back |
|---|---|---|
| Rootless Podman | The worker, at start and whenever the budget changes, through your account's systemd user manager. It survives a reboot. | Yes |
| Docker Desktop, and Docker with the `cgroupfs` driver | The worker, at start, through a short helper container of the job image. A Docker Desktop restart drops it; the worker checks it every ten minutes and writes it again. | Yes |
| Docker with systemd on this machine | You, once, as root. It survives a reboot. Doctor prints the exact command with your budget. | Yes |
| Rootful Podman, and a Docker daemon with systemd on another machine | You, once, as root on the machine the containers run on. It survives a reboot. Doctor prints the command. | No |
| Rootless Docker | You, once, as the daemon's account, with `systemctl --user`. Doctor prints the command. | No |

For a CPU budget of 15 the root command is:

```sh
sudo systemctl set-property pidispatch.slice CPUQuota=1500%
```

**What that command does.** It puts a CPU limit on `pidispatch.slice`, the systemd group every job container runs
in: all jobs together may use at most 15 CPUs (`1500%` is 15 times one CPU). systemd saves the setting, so it
survives a reboot, and you run it once. When the CPU budget changes (a bigger machine, a new `PI_HOST_CPU_BUDGET`),
run it again with the new number; on Docker with systemd doctor tells you when the quota differs from the budget. To
remove it, run the same command with nothing after the `=`:

```sh
sudo systemctl set-property pidispatch.slice CPUQuota=
```

**Where doctor reads the quota back** (rootless Podman, Docker Desktop and Docker's `cgroupfs` driver, Docker with
systemd on this machine), it warns "no host CPU reserve across jobs" with the command when the quota is missing or
differs from the budget, and the warning goes away once the quota is right. **Where it cannot** (rootful Podman,
rootless Docker, a Docker daemon on another machine), nothing can read the quota from here: doctor always warns "no
host CPU reserve across jobs" and says why (the worker does not manage that slice, or it cannot be read from here),
even after you ran the command, and the worker logs `cpu_reserve_fail_open` with the status `unmanaged`. On a host
with cgroup v1 no quota is kept at all. Jobs run in every case, inside the parent. Where rootless Podman uses the
`cgroupfs` cgroup manager, jobs run without the parent and each job's CPU weight is capped at the default, so the
proxy and Valkey get a fair share of the CPU, not a reserve.

On Docker Desktop and Docker's `cgroupfs` driver the helper is a container of the job image, so the job image must be
present: without it doctor says "the quota of pidispatch.slice was not readable (job-image-absent)", and the worker
cannot write the quota either. Pull or build the job image, then restart the worker.

**On a slow daemon a helper can be left in `created`** (issue #1113): the helper's start is cut off at 15 seconds, and
when even the removal after it takes longer, the daemon can still create the container afterwards. Doctor then runs
one more `docker rm -f` of its own helper at the end of its run, and when the helper is still there it warns "this
doctor run's CPU-reserve helper ... is still on the daemon" with the command that removes it now. That warning prints
at the end of doctor's output, after any `--live` lines; its published results file it under sizing. Otherwise the next
doctor removes it (on a daemon on this machine), and the worker removes a helper left in `created` for ten minutes at
its next ten-minute check that the daemon answers in time, for as long as it runs.

**With `PI_HOST_CPU_BUDGET=off`** the worker clears the quota only where it sets it itself (rootless Podman, Docker
Desktop and Docker's `cgroupfs` driver). A quota set with `sudo` stays, and keeps all jobs together under it, until
you clear it with `sudo systemctl set-property pidispatch.slice CPUQuota=`. On Docker with systemd doctor warns about
it: "the CPU budget is off, but pidispatch.slice still has a quota of 15 CPUs, so jobs together are held to it".

There is no memory limit across all jobs, on purpose: when a group of containers runs out of memory together, the
kernel kills the largest job in the group, not the one that grew. The budget keeps the sizes inside the memory budget
instead. The details per runtime are in [the CPU reserve across all
jobs](multi-host.md#the-cpu-reserve-across-all-jobs) and, for Podman, [the CPU reserve on this
venue](podman.md#the-cpu-reserve-on-this-venue).

## 6. Reading the suggestions

pi-dispatch suggests a size for each project from its measured runs of the last 30 days (the newest 50 at most).
It reads the run records of this machine only (`PI_LOGS_DIR`), so on a fleet each machine suggests from its own runs
unless the machines share that directory. The same runs and the same rules show in four places:

- **`pi-dispatch doctor`**: one line per project, with the exact call that applies it.
- **The panel's PROJECTS view** (`j`): the size, the p95 peaks, the suggestion and the call.
- **The project's page** in the console: the suggestion under its chart of peaks against the size.
- **`dispatch_limit_edit`**: when you change a project row's `memory` or `cpus`, its confirm shows the project's
  peaks and what they suggest.

How to read one:

- **Memory is raised only after a confirmed out of memory kill** at the current size or larger (a kill at a smaller
  size, from before an earlier raise, does not raise it again). A run that ended `oom-killed` suggests 1.5 times
  the larger of the size and the largest size killed in the window. A peak at the limit raises nothing (the page
  cache, above); when such runs were also stalled for memory, the line says so as a fact, with no call.
- **A kill also says how many CPUs the killed runs' tools counted at least**, when that was more than
  `PI_JOB_SIZE_CPUS` told them: a line or clause after the suggestion pointing to the variable, with that count (the
  CPU ceiling their record names, rounded down, or the whole machine under one CPU) and their `cpus`
  ([How many CPUs a job's tools see](#how-many-cpus-a-jobs-tools-see)). The raise is the same either way. It is left
  out for a run on OpenShell, whose CPU limit is the size itself, and for a run recorded before pi-dispatch kept what
  the host offered (`capacity` in the record). An OpenShell job sized under one CPU is the one case it misses: its
  tools see the gateway's whole machine, and the record does not say how many CPUs that has. Size such a job's pools
  from `PI_JOB_SIZE_CPUS` all the same.
- **Memory is lowered** when 1.25 times the p95 peak is at most 0.75 times the size, never below 1.25 times the
  largest peak in the window, nor 1.5 times the largest size killed, nor `512m`.
- **CPUs are only ever lowered**, when the p95 of the cores used is below 0.4 times the size. Raising `cpus` cannot
  help a job the ceiling holds back: the ceiling is the host's CPU budget, the same for every job. When the median run
  was held back more than 25% of its time, the line says so as a fact about the host.
- **A suggestion is capped at what the host offers:** the budget, or the project's `hostShare` of it. Where the runs
  ask for more, the line says "this project's runs need more than this host offers". Nothing ever suggests growing
  the host's budget: that budget is what the machine promised every other project.
- **A call is offered exactly when the suggested size could ever start on this host.** Where it could not, the line
  names what does not fit and offers no call.
- **Nothing is applied automatically.** The numbers come from inside the job, so a job could make them up. You apply
  a suggestion with the call it names, `dispatch_limit_edit` (or `dispatch_limit_add` for a project without a row),
  behind your confirm.

**How to apply a call.** Open pi with the admin extension (the one that gives you `/dispatch`) and ask it to run the
call, for example "run dispatch_limit_edit {"index":1,"memory":"12g"}". It shows you the row before and after, with
the project's peaks, and asks you to confirm; nothing is written until you do, and it refuses where nobody can
confirm. The panel's limit dialogs (`m` in `/dispatch`) cannot do this: they edit a row's counts and keep its size.

### A size per flow

Doctor also reads a project's runs per flow, for the flows its triggers run:

- **A flow whose trigger has [its own size](triggers.md#its-own-job-size)** gets its own line, judged on that flow's runs at that size,
  by the same rules and the same caps. Its runs do not count for the project's own suggestion: they were not at the project's size.
  Where every trigger of the flow that sets a size sets only one of the two, its runs still count for the other.
- **Any other flow** gets a line only where the project's triggers run more than one flow, and only when it suggests a change. That is
  where a size of its own would help.
- **The call** is `dispatch_trigger_edit {"index":1,"memory":"6g"}`, with the trigger's index in the file. Where more than one trigger
  runs the flow, or the one trigger also ran it for another project, the line says in words what to set. One size then serves both, so
  read the other project's line too before you lower it. A watch rule can set no size, so where one runs the flow its jobs keep the
  project's, and the line says that too.

The project's page and the panel say the same per flow.

A project whose triggers run one flow, with no size on any trigger, reads exactly as it did.

The rules in full, with their rounding steps, are in [choosing a size from the
runs](scoped-limits.md#choosing-a-size-from-the-runs).

**How busy each host is** is a separate report, from the same run records plus the jobs running now: busy and idle
time, jobs at once, the memory and CPU promised against the budget and the CPU used. It shows in five places:

- **`pi-dispatch capacity`** (`--since 24h|7d|30d`, `--host`, `--json`).
- **`pi-dispatch doctor`**: one line per host for the last 7 days, never a warning.
- **`dispatch_capacity`**: the same report to a model in pi.
- **The panel's HOSTS view** (`u`): each host's slots, budget and running jobs now, with its last 7 days.
- **Spend > Capacity** in the console: a chart per host of the jobs at once over the page's window, with the same numbers
  ([Spend](insights.md)).

It counts this deployment's jobs only, so a machine busy with other work reads as idle; see
[Spend](insights.md).

## A worked example

One Linux machine with 64 GB of memory and 16 CPUs, Docker with systemd, a single worker (no `PI_WORKER_NAME`), and
three projects:

| Project | Size | Why |
|---|---|---|
| `heavy` | `20g`, 4 CPUs | a monorepo whose test suite needs the memory |
| `medium` | `8g`, 2 CPUs | an API service |
| `light` | `2g`, 1 CPU | docs and a static site, many small jobs |

`projects.json`:

```json
{
  "version": 1,
  "projects": [
    { "id": "heavy", "members": ["github:acme/monorepo"] },
    { "id": "medium", "members": ["github:acme/api"] },
    { "id": "light", "members": ["github:acme/docs", "github:acme/site"] }
  ]
}
```

`scoped-limits.json`:

```json
{
  "version": 3,
  "limits": [
    { "scope": "project:heavy", "memory": "20g", "cpus": 4, "minJobs": 1, "concurrent": 2 },
    { "scope": "project:medium", "memory": "8g", "cpus": 2, "minJobs": 1 },
    { "scope": "project:light", "memory": "2g", "cpus": 1, "hostShare": 50 }
  ]
}
```

`.env` (the budget settings are left unset, so all four are `auto`):

```sh
PI_PROJECTS_FILE=/srv/pi-dispatch/projects.json
PI_SCOPED_LIMITS_FILE=/srv/pi-dispatch/scoped-limits.json
PI_CONCURRENCY=10
```

### What doctor shows

Say `docker info` reports 64204m of memory (the kernel keeps part of the 64 GB for itself) and 16 CPUs. The reserve
is then `4g` (10% would be more than the `4g` maximum) and 1 CPU, so the budget is 60108m and 15 CPUs. Doctor's sizing
lines, before any run and before the CPU quota is set:

```text
✓ Job size: 4g of memory with no swap beyond it, and the CPU weight of 2 CPUs, per job (the built-in default; a project row's memory and cpus override it, docs/scoped-limits.md); codemode workers: 8 (PI_CODEMODE_MAX_WORKERS, half the memory reserved for pi, tools and worker overhead; a sizing heuristic, not an RSS guarantee)
✓ local: any one job may use at most 15 of this runtime's 16 CPUs (--cpus); under contention a larger size gets more CPU than a smaller one (--cpu-shares)
✓ Host budget: memory 60108m (auto: 64204m here, 4g kept for the host), CPUs 15 (auto: 16 here, 1 kept for the host); a job starts only when its size fits beside what already runs on this host
✓ The budget counts each job's cpus as CPU reserved for it, although the runtime uses them as a weight (a busy job may use idle cores beyond them): so a job's cpus must fit the CPU budget beside what runs, even on an idle host
✓ The host budget binds first: it holds 7 jobs of the default size (4g, 2 CPUs) at once, fewer than PI_CONCURRENCY (10); bigger sizes fit fewer
✓ project heavy: size 20g, 4 CPUs: not enough runs to suggest a size yet (0 of the 10 runs with measurements at 20g or larger it needs in the last 30 days)
✓ project medium: size 8g, 2 CPUs: not enough runs to suggest a size yet (0 of the 10 runs with measurements at 8g or larger it needs in the last 30 days)
✓ project light: size 2g, 1 CPU: not enough runs to suggest a size yet (0 of the 10 runs with measurements at 2g or larger it needs in the last 30 days)
⚠ local: no host CPU reserve across jobs: pidispatch.slice has no CPU quota, not the CPU budget of 15 CPUs
    → run once, as root (persistent across reboots): `sudo systemctl set-property pidispatch.slice CPUQuota=1500%`
```

No size is larger than the budget, no `minJobs` is out of reach, and the two minimums together (`28g`, 6 CPUs) fit,
so doctor warns about none of them. Run the `sudo` command once, and the last line becomes:

```text
✓ local: every job runs under pidispatch.slice, whose quota is 15 CPUs, the host's CPU budget, so all jobs together leave the reserve free (set by the operator with systemctl, and kept across reboots)
```

### What happens under a flood

**Thirty `light` jobs arrive at once.** Seven start: `light`'s `hostShare` of 50% allows 7.5 CPUs, and each job counts
1 CPU. The other 23 wait and keep no room, because their own project's share is what stops them. Then a `heavy` and a
`medium` job arrive, and both start at once: 7 light jobs (`14g`, 7 CPUs) plus `20g` and 4 CPUs plus `8g` and 2 CPUs
is `42g`, 13 CPUs and 9 jobs, all inside the budget. Without the share, the light jobs would have taken every job
slot, and the `heavy` job would have waited for the first of them to end.

**A stream of `medium` jobs arrives.** Seven start, which fills the budget in both memory (`56g` of 60108m) and CPU
(14 of 15). Then a `heavy` job arrives. It does not fit, so it waits. The `medium` jobs still queued arrived before
it, but `heavy` runs fewer jobs here than its `minJobs` (1), so the room is kept for the `heavy` job first. When one
`medium` job ends, the next `medium` job does not start, because that would take the room kept for the `heavy` one.
When three have ended, 4 medium jobs (`32g`, 8 CPUs) leave room for `20g` and 4 CPUs, and the `heavy` job starts at
its next check, within about nine seconds. From then on the `medium` jobs start again as others end. Without
`minJobs` it would not starve either, but it would wait its turn: room is kept for the oldest waiting job, so every
`medium` job queued before it would start first.

**A size that can never fit.** If `heavy` were set to `64g`, it would be larger than this machine's budget of 60108m.
On this single worker its jobs would be refused before anything is spent (`job-size-exceeds-host`), and doctor would
warn about the project before any job arrives. With `PI_WORKER_NAME` set and a bigger machine in the fleet, a job of
it on the shared queue would wait for that machine instead.

**A week later** the runs have something to say. Say one `medium` run ended `oom-killed` at `8g`, and its other runs
peaked well below. Doctor's line for it:

```text
⚠ project medium: size 8g, 2 CPUs; its runs in the last 30 days suggest memory 12g (oom-killed: 1 run ended oom-killed (the largest size killed 8g)); size per-CPU worker pools from PI_JOB_SIZE_CPUS: the killed run's tools counted at least 15 CPUs at a size of 2 CPUs
    → apply it in the admin panel with dispatch_limit_edit {"index":1,"memory":"12g"} (an operator confirms it; nothing applies a size by itself)
```

The index is the row's place in the file, counted from 0. Nothing changes until you run that call and confirm it,
and the next `medium` job picked up after that gets `12g`. If that run's tests start a worker per CPU, sizing them
from `PI_JOB_SIZE_CPUS` may keep it inside `8g` instead.
