# Container backends

A **backend** is where a job's container gets built. There are three you can bless today: `local`, which is the
Docker daemon on the worker's own host and is what every deployment has always used, `podman`, which is this
worker account's own rootless Podman on the same host (issue #354, [`docs/podman.md`](podman.md)), and `openshell`,
an NVIDIA OpenShell sandbox per job on this host's gateway, blessable since issue #684 (below).

This page is the contract. If you are adding a venue, everything you need is here: you should not have to
read the worker's source.

## The shape

### Step 1: add a table entry

**Do this first.** Nothing else works without it. Add your venue to `BACKENDS_TABLE` in
`worker/src/backends.mjs`:

```js
mine: {
  describe: "the Acme container service",
  remote: true,                  // true unless the container runs on the worker's own host
  declares: { /* all fourteen properties, see below */ },
  // what the venue does for an operator, each "yes", "no" or "image" (see "What a backend serves" below)
  serves: { liveTranscript: "yes", steering: "yes", recovery: "yes", sandboxShell: "no" },
  asserts: { nonRoot: "the Acme image spec's USER field" },   // required for every `asserted` word
  // observedBy: only for a word earned by observing THIS host (see `credentialTransit` below)
},
```

`parseBackendList` refuses a `PI_BACKENDS` naming a venue with no entry, `validateBackend` refuses a
trigger naming one, and the conformance harness refuses a bundle whose name the table does not know. This
is deliberate: the declaration is what an operator reads, so a venue that runs jobs without one would be a
venue nobody can reason about. **An adapter is therefore not purely out-of-tree today** — the code can live
anywhere, but the declaration lands here.

### Step 2: build the bundle

```js
{
  name: "mine",                        // must match the table entry
  declares: BACKENDS.mine.declares,    // READ from the table, never re-typed
  neverStartedExits: [],               // integers this runtime uses for "the runner never ran"
  containerName: (jobId) => `acme-${jobId}`,   // the registry calls this; the abort stops what it returns
  namePrefix: "acme-",                 // your own sweep filter, if you have one
  binds: false,                        // true if you bind-mount, false if you copy. REQUIRED to earn
                                       // readOnlyJobInputs: enforced; omitting it makes the harness abstain

  runContainer,     // start one job container
  imagePreflight,   // free, credential-less: is the image usable on this venue?
  egressPreflight,  // free: is the egress policy serviceable here?
  stopContainer,    // stop a running job by name (a job limit, a cancel, and shutdown)
  reap,             // boot sweep: clear strays, and say whether you ENUMERATED
  listJobContainers,  // host budget, at boot: your job containers that may still run, with their sizes
  containerGone,      // host budget: is this orphan's container gone, so its room can be given back?

  // OPTIONAL. Leave any out and your venue gets the answer every non-local venue has always had.
  observationPreflight,   // free: does this host still show what your `observedBy` words need?
  jobUserPreflight,       // free: which uid this job's container runs as
  bundleGate,             // free: can this venue hold this job's project secret bundle as declared? (issue #704)
}
```

`worker/src/backend-local.mjs` is the worked example, though note that `makeLocalBackend` is a factory for
*that* backend: it takes the five functions and sets the rest itself (its `listJobContainers` and
`containerGone` ask docker). Your adapter builds the whole object.
`local`'s two optional preflights are added beside that factory in `start.mjs`, because they read this host's
docker CLI and the job-user decision built there. `worker/src/backend-podman.mjs` is the second example, and the
closer one for a new runtime: `makePodmanBackend` builds the whole bundle, both optional preflights included, from
the same parts with the runtime's binary and argv builder swapped in.

`listJobContainers` and `containerGone` are required (issue #681), and the worker refuses to boot with a bundle
that lacks either. The host budget asks every venue both: which of its job containers still hold room when the
worker starts, and whether a container whose stop did not take is gone before its room is freed. Only your bundle
can answer for your runtime. The worker used to guess from the venue's name and asked docker about every venue but
`podman`, so another venue's container could be counted as gone while it still ran.

The optional members are optional for a reason: an adapter written against the other required functions keeps
working, unchanged. Absent, `observationPreflight` admits every job, `jobUserPreflight` runs the image's own
`USER`, and `bundleGate` admits every secret bundle (right for a venue whose container holds its env as values, where a
bundle's variables simply join the env). The one exception is a venue whose table entry names an `observedBy`: its words hold only while
something is observed, so the worker refuses to boot with that venue registered and no `observationPreflight`
to observe it. A venue that carries one is dispatched to it per job, through the registry, exactly like the
required functions.

### What each function must return

The worker reads specific keys. Returning a different shape does not error; it is **ignored**, which is
worse.

| Function | Called with | Must return |
|---|---|---|
| `imagePreflight` | the job | `{ missing }` when the image is absent (a string, the ref, refuses pre-spend), `{ forgeUnsupported, kind, declared }` when the image cannot serve that forge, `{ piVersion }` with the image's pi version or absent. **`ok` is not read.** A bare `{ ok: true }` cold-starts every resume, because a null `piVersion` means "never resume". |
| `egressPreflight` | the job | `{ proxyMissing }` or `{ proxyStopped }` to refuse; anything else admits. `ok` is not read here either. |
| `runContainer` | `{ job, token, prepared, secrets, name, signal }` | `{ code, aborted, turns, tokens, session, usage, context }`. `code` is the container's integer; `aborted` says the WORKER stopped it. The last five may be `null`, but a missing `session` breaks resume silently. Must honour `signal`. The shared `makeRunContainer` kills its CLI child 10 s after the abort when the child is still there, and then adds `clientKilled: true` and `started` (issue #1104, [job limits](job-limits.md#when-the-runtime-does-not-answer)). |
| `stopContainer` | `(name, job)` | anything. It is not awaited for its value: the abort's effect arrives through the container's own exit. Bound it: the shared `makeStopContainer` kills its own child after 10 s (issue #1104). |
| `reap` | nothing | `{ reaped: true }` only if you ENUMERATED. See below. |
| `containerName` | the job id | the name `stopContainer` will be given |
| `listJobContainers` | nothing | `[{ name, memMiB, cpuCenti }]`: every job container of yours that may still run (leave out the ones in a state that runs nothing), with the size it was started at. **Throw when your runtime does not answer.** An empty array says you hold none, so the budget admits jobs on your venue as if nothing ran there. |
| `containerGone` | `(name, venue, options)`: the container name, the job's venue, and `{ force: true }` for a job whose CLI client was killed, `{}` otherwise (issue #1104) | `true` when it is gone (no such container, one in a state that runs nothing, or one not started and removed), `false` when it is listed in any other state, `null` when you could not ask. Only `true` gives the orphan's room back. With `force`, remove a container listed in any other state too, by its exact name, and answer `true` once the removal is answered: that job has ended and nothing is attached to its container. |
| `observationPreflight` (optional) | the job | `{ ok: true }` to admit, `{ refused: true, message, observations }` when a floor needs an observation this host does not show (`message` goes to the operator's log only; `observations` names which, from the closed list), `{ unavailable: true, reason }` when it could not be read yet (retried). Anything carried beside `ok` is handed to `jobUserPreflight` as `observed`. Beside `ok`, `jobUserRefused: { refused: "job-user-unmappable", cause }` refuses the job before the image preflight, for a venue that already knows no uid can run there whatever the image (the `podman` venue uses it: its image probe asks the same runtime and would otherwise misname the fault), and so does `podmanConfRefused: { reason, key, message }`, the `podman` venue's refusal of a widening containers.conf (`podman-conf-widens-job`, issue #428), which `local` also hands back, marked `rootful: true`, for rootful Podman's own containers.conf (issue #448). |
| `bundleGate` (optional, issue #704) | `(job, { endpoints, vars, shadowed })`, asked twice inside the bundle read: `vars` null before the resolver runs (judge the hosts), then the received variables | `{ ok: true }` to admit, optionally with `placeholders` and `plain` counts for the run record; `{ venueRefused: { reason, comment } }` to refuse before spend (the comment is fixed text); `{ unavailable: true }` when a source could not be read (retried). The call bag of `runContainer` then carries `bundleKeys: { endpoints, plain }`, the received variables' split, which a venue holding its env as values ignores. The ask also carries `credentialHosts` (the hosts the job's own model and MCP credentials go to) and the image's `capabilities`. |
| `jobUserPreflight` (optional) | `(job, { capabilities, observed })` | `{ user, home }` (`user` null means the image's own `USER`), plus `relabel: true` where the job's own mounts must carry a private SELinux label (the processor hands it to `runContainer`), `{ refused: "job-user-unmappable", cause }` or `{ refused: "job-image-any-uid-unsupported" }` to refuse, `{ unavailable: true, reason }` to retry. |

## What a backend declares

Every backend declares fourteen properties, each in one of three words. The words are not a rating. They say
**who is asserting the property**:

| Word | Meaning |
|---|---|
| `enforced` | this worker builds it, in its own code, and a test can read it back off what was produced |
| `asserted` | something outside the worker provides it (an image's `USER`, a vendor's documentation). Unverifiable from here |
| `absent` | not provided at all. A deployment that needs it is refused rather than silently downgraded |

An unknown or misspelled word ranks with `absent`: a backend that declares nothing gets no benefit of the
doubt. A property you omit is a property you are not admitted for, which is why the list is closed.

`asserted` must name **who** asserts it, in the entry's `asserts` map. "Not us" without "them" leaves an
operator nothing to go and check, and `pi-dispatch doctor` prints the source beside the word.

### The fourteen

`isolation`, `ephemeral`, `mountSet`, `egress`, `jobToJobIsolation`, `imagePinning`, `exitCodes`,
`abortable`, `readOnlyJobInputs`, `nonRoot`, `secretsCustody`, `credentialTransit`, `localFolders`, `pausable`.

Each carries the question an operator is actually asking; read them in `worker/src/backends.mjs`. These are the
ones adapters get wrong:

- **`egress` and `jobToJobIsolation` carry `armedBy: "PI_EGRESS"`.** A declaration is a **capability**, not a
  posture. `local` can enforce egress; a deployment with `PI_EGRESS=0` is not getting it. Those are two
  different sentences and doctor prints both.
- **`abortable`** is the worker's stop: a job limit ([job limits](job-limits.md)), a cancel, a shutdown. Declaring it means `stopContainer` actually ends the container.
- **`pausable`** is the cgroup freezer (`docker pause`, `podman pause`). It exists so the host can read a job's
  workspace while nothing in the container runs, and so that a run can wait for a person's answer without running
  ([a sandbox that waits](questions.md#a-sandbox-that-waits), which also asks that the venue binds its folders and that
  `kill` ends a frozen container). It grants the container nothing. Declaring it means the bundle
  carries `pause(name)` and `unpause(name)`, each resolving `{ ok: true }` or `{ ok: false, reason }` and never
  throwing. `absent` is an honest word for a venue that cannot freeze: nothing a job needs rests on it. Rootless
  Podman on cgroup v1 cannot freeze, so the `podman` bundle answers no there before spawning anything, from the
  `podman info` read every job is admitted on. A name that is not a container name is refused first, on both venues,
  and the only process a verb starts is the CLI's own `pause` or `unpause`, bounded at 15 s.
- **`local`'s `credentialTransit` is `enforced` only while observed.** It holds while the docker CLI sends
  containers to a daemon on this host, which the worker checks at boot and before each job. On a CLI pointed
  elsewhere it counts as `asserted`, by you, and doctor says so. The table entry says this with
  `observedBy: { credentialTransit: "dockerEndpointLocal" }`. That observation is a fact about this host's
  docker CLI, so an entry for a remote venue leaves `observedBy` out and declares its own word.
- **Podman**: rootful Podman through its Docker API is the `local` backend, with the differences
  [`docs/podman.md`](podman.md) measures. Rootless Podman is the `podman` backend, its own table entry: the
  worker runs the `podman` CLI as its own account and each job as that account's uid with `--userns=keep-id`.
  Rootless Podman through its Docker API is still refused.
- **`podman` declares every word `enforced`**, three of them only while observed from `podman info` and this
  account's Podman files: `isolation` (`podmanBoundsDelegated`: cgroup v2, the account's systemd user manager
  running with the pids, memory and cpu controllers delegated to it, and Podman putting containers under it, through
  the `systemd` cgroup manager or a worker running inside that manager; otherwise rootless Podman accepts the bounds
  and applies none, measured in issue #453 and `docs/podman.md` step 3),
  `mountSet` (`podmanAddsNoMounts`: the mounts.conf that applies is empty and nothing else adds a mount) and
  `credentialTransit` (`podmanServiceLocal`: `serviceIsRemote` is false). `nonRoot` is `enforced` there, where
  `local` only asserts it, because the argv always carries the worker's own non-zero uid and keep-id maps it
  unchanged, whatever the image's `USER` says. `egress` and `jobToJobIsolation` are armed by `PI_EGRESS` as on
  `local`.
- **`local`'s `isolation` and `mountSet` are `enforced` only while observed too** (issue #345). `isolation` needs
  the daemon to report that it applies pid and memory bounds, and to be neither rootless nor Podman, whose Docker
  API reports those booleans whether or not they apply (`daemonAppliesBounds`). `mountSet` needs the runtime to add
  no mounts of its own: always on Docker, and on rootful Podman only with an empty `/etc/containers/mounts.conf`,
  no `volumes`, `mounts`, `devices` or `hooks_dir` key (in any spelling or letter case) in containers.conf or its
  drop-ins, no OCI hook installed, those files readable, FIPS off, and the service's socket on this host
  (`runtimeAddsNoMounts`). Where either is not observed the word
  counts as `asserted`, doctor prints what it saw, and a floor asking for `enforced` refuses. `pi-dispatch doctor
  --live` reads what these cannot: `pids.max`, `memory.max`, `memory.swap.max`, `cpu.max` and `cpu.weight` inside
  a real container, and its `/proc/self/mountinfo`.
- **Every venue on this host runs a job at its size** (issue #596): `--memory` with an equal `--memory-swap` (no
  swap beyond it), `--cpu-shares` for its CPU weight, `--shm-size` at most half its memory, one `--cpus` ceiling on
  each job (the host's CPU budget, by default the runtime's CPU count minus one core when it has four or more), and
  two labels with its size (`pi.dispatch.mem`, `pi.dispatch.cpu`) that doctor holds the [host
  budget](multi-host.md#the-host-budget) against. The ceiling bounds a single job; every job container also runs
  under the one parent cgroup `pidispatch.slice` (`--cgroup-parent`), whose CPU quota is the CPU budget, so all jobs
  together keep the reserve ([the CPU reserve across all jobs](multi-host.md#the-cpu-reserve-across-all-jobs)). The
  egress proxy and Valkey never run under it. Who sets that quota depends on the venue: the worker itself on
  rootless Podman (`systemctl --user`) and on Docker's `cgroupfs` driver, Docker Desktop included (a short helper
  container that writes `cpu.max`, written again after a Docker Desktop restart), the operator once as root on
  Docker with systemd and on rootful Podman, and as the daemon's account on rootless Docker (doctor prints the
  command). A quota that is not in place never stops a job: doctor warns "no host CPU reserve across jobs" and the
  worker logs `cpu_reserve_fail_open`. Doctor reads the quota back on rootless Podman, on the `cgroupfs` driver and
  on Docker with systemd on this host; on rootful Podman, rootless Docker and a daemon on another machine nothing
  can read it from here, so that warning stays even after the command ran. There is no memory limit across jobs (the
  kernel would kill the largest job, not the one that grew); the budget's admission bounds memory. Both builders
  emit the same flags. A venue's `info` gives the budget's `auto` its memory and CPU count; a venue that gives
  neither leaves the budget unknown, and the worker then holds no job back on it and says so
  (`host_budget_unknown`). A container whose stop fails keeps its room in the budget until the venue's own `ps -a`
  no longer lists it or lists it as `exited`, `dead` or `stopped` (one still `created` is removed first), so a
  venue's container names and its `{{.State}}` words must stay exact. When the worker starts, it lists the venue's
  job containers left after its reaper (`ps -a` with `{{.State}}` and the two size labels) and counts each until it
  is gone; while that listing fails, it admits no job on that venue (the other venues' jobs still run). A venue
  whose binary is not installed, or whose job user is refused, holds no container and counts as none. The size is
  the job's project row's, else `PI_JOB_MEMORY` and `PI_JOB_CPUS` ([job
  sizes](scoped-limits.md#job-sizes-version-3)). Where Docker reports `SwapLimit` or `CPUShares` false, it drops
  that flag: doctor warns, and the worker logs `size_bound_unenforced` for each job. Where the runtime gives no CPU
  count, jobs run with no `--cpus` and doctor warns. On Docker Desktop, after you give the VM fewer CPUs the first
  job loses one attempt (refunded and retried) and the worker logs `cpu_ceiling_stale`; the next pickup reads the
  new count. How to choose sizes and a budget, and what is not isolated (disk I/O, disk space, network bandwidth),
  is in [sizing jobs](sizing.md).
- **`local`'s `nonRoot` and `localFolders` depend on which uid the job runs as** (issue #341). On macOS, Windows
  and Docker Desktop the image's own `USER` runs. On a daemon that enforces bind-mount ownership (native Linux
  Docker, rootful Podman) the worker runs the job as its own uid with `--user` and `HOME=/home/pi`, because
  only the uid that owns the job's files can use them (a uid-1001 worker, the image's own uid, needs no flag).
  The worker decides this from facts at boot and before each job, never by starting a probe container, and
  refuses by name what no uid can serve. **When that refusal fires depends on which cause it is**, so both
  sets are named here rather than one:

  <!-- worker/test/backends-doc.test.mjs GENERATES the two list lines below from `JOB_USER_FIX` and
       `jobUserBootRefusal` and requires each verbatim, so edit them by pasting what that test prints when it
       fails. Each
       cause name may appear exactly once on this page; to say more about one, say it without the name. -->
  - **Stops the boot**: `rootless`, `userns-remap`, `worker-is-root`, `desktop-linux-userns`. Nothing a job
    may run as works, so the worker exits rather than picking up work it could only refuse. Three of these
    are read off the daemon, though one of them can instead be inferred from the socket this worker was
    pointed at; the root-worker case is a fact about the account the worker itself runs as, and is fixed by
    changing that account rather than the host. Docker Desktop is refused only on Linux outside WSL, and
    WSL2 is not affected. That exit
    is conditional, and the condition is real rather than decorative: it happens while `local` is the default
    venue (`BOOT_REFUSING_JOB_USER_CAUSES` in `worker/src/job-user.mjs`, read by `jobUserBootRefusal` in
    `start.mjs`), and a deployment whose default venue was elsewhere would boot and refuse each local job
    instead. With `PI_BACKENDS=podman,local`, for one, the default is `podman`, and these refuse each local job.
  - **Refuses each job**: `runtime-unreadable`, `root-group`, `docker-group`, `any-uid-unsupported`. The
    worker boots, and each local job returns a policy refusal naming the cause. The first of those is a
    daemon whose answer cannot be read at all, which is not the same as one that has not answered yet.
    The last three are on the `--user` path only, so a worker that is already uid 1001, the image's own
    uid, meets none of them: nothing is passed, and its primary group is not compared.

  A daemon that has not answered YET is in neither set. The decision is `unknown`, it is never cached and never a
  boot exit, so a unit carrying `RestartPreventExitStatus=2` is not stranded by a daemon that is still
  starting. A job picked up while the answer is still unknown is an infrastructure **retry**, not a refusal
  (`CONST-RETRY-INFRA-ONLY`): the processor throws, so the queue tries again once the daemon answers, where a
  policy refusal returns and is final.

  `pi-dispatch doctor` names the answer for the shell it runs in, and `pi-dispatch doctor --live` runs its
  probe as that user and reads it back. An adapter for another runtime answers the same question in its own
  terms.

  Apart from the job user, where the docker CLI reaches rootful Podman through its Docker API on this host,
  `local` also refuses while a containers.conf that Podman service reads sets one of the keys that reach a job there
  (docs/podman.md lists them, measured key by key), or while the running service started before one of those files last changed, at the same
  two points (issue #448, docs/podman.md, "What rootful Podman's containers.conf must not set").

- **`podman`'s job user is decided from `podman info`**, and the answer is always the worker's own
  `<uid>:<gid>` with keep-id, or a refusal. Its texts are its own, in `PODMAN_JOB_USER_FIX`
  (`worker/src/backend-podman.mjs`), and when each fires is the same shape as above, with `podman` in `local`'s
  place (`podmanBootRefusal` in `start.mjs`):

  <!-- worker/test/backends-doc.test.mjs GENERATES these two lines too, from `PODMAN_JOB_USER_FIX` and
       `podmanBootRefusal`, listing only the causes `local` does not already name above. -->
  - **Stops the boot while `podman` is the default venue**: `podman-platform`, `podman-not-found`, `podman-remote`, `podman-rootful`.
  - **Refuses each job on `podman`**: `podman-unreadable`.

  The three names the venue shares with the lists above (the root worker, the gid-0 primary group and the image
  without `anyUid`) fire at the same point on `podman` as on `local`, with the venue's own text. An unanswered
  `podman info` is in neither list, exactly as above: `unknown`, never kept, and a job picked up meanwhile is
  retried. Apart from the job user, the venue also refuses while a containers.conf its account reads sets
  `pasta_options`, `network_cmd_options`, `annotations`, `env`, `helper_binaries_dir`, `network_cmd_path`, `default_sysctls`, `default_ulimits`, `seccomp_profile`, `init_path`, `dns_servers`, `dns_options`, `dns_searches`, `base_hosts_file`, `oom_score_adj`, `privileged`, `label`, `cgroup_conf`, `host_containers_internal_ip`, `runtimes`, `conmon_path`, `cgroups` or `umask`, or while
  its running rootless network still carries such an option, at the same two points (issues #428 and #450,
  docs/podman.md step 4).

## What a backend serves

Beside the fourteen properties, each entry says which run-time features it serves, in `serves`:

| Entry | What it means |
|---|---|
| `liveTranscript` | the live transcript, and the run progress read from it |
| `steering` | messages sent into a running job (`run.steer`) |
| `recovery` | a lost run continued from its checkpoint (`run.recover`) |
| `sandboxShell` | `pi-dispatch sandbox <id>` reopening a run's retained workspace |

Each is `yes`, `no`, or `image`. `yes` means the venue carries the feature itself; `no` that it never does. `image`
means the venue skips the feature, and says so by name on the run record, unless the job image declares the capability
that carries it and an exit key (on `openshell`: `transcriptStderr` for the live transcript, and `steerStdin` plus
`transcriptStderr` for steering, since the acks come back over the transcript). `yes` is about the venue only: on any
venue a feature can still be refused before the job spends when the image lacks what it needs (the `steer` or
`recover` capability, or `exitAuth`). These are not on the three-word scale, and `PI_BACKEND_FLOOR` never compares them: they say what the venue can
do for you, not what it guarantees. The console and the `/dispatch` panel word them from this table (a run on a venue
with no sandbox shell is shown no `pi-dispatch sandbox` command, for example), and a trigger that names a venue whose
`recovery` is `no` together with `run.recover` is refused when the triggers file loads.

They restate facts the code already has, so `worker/test/backends-serves.test.mjs` holds each to its source: your
bundle's `binds` and the `transcript` mode its runContainer uses (a binding venue serves the live transcript and
steering; a copying one needs the image's `transcriptStderr`, and for steering `steerStdin` too), the `SANDBOX_LAUNCHERS` table, and
whether your `observationPreflight` refuses `run.recover`. A new venue must be built in that test too.

| Venue | Live transcript | Steering | Recovery | Sandbox shell |
|---|---|---|---|---|
| `local` | yes | yes | yes | yes |
| `podman` | yes | yes | yes | yes |
| `openshell` | image | image | no | no |
| `openshell-bind` | yes | yes | yes | no |

**Where to see them.** The console has Fleet > Venues (`/fleet/venues`), and the `/dispatch` panel a VENUES view (`u` for
the hosts, then `v`): every venue with the hosts that bless it and use it as their default, each host's floor, every
property in words with its word, what the venue serves, who holds its credentials, and for the OpenShell venues each
host's engine, mode and whether its gateway was on that host when its worker started. Each worker publishes its own
part when it starts (the `backends` field of its registry row, names and fixed words only); nothing is checked live
from either surface.

## A declaration is not a claim that the property holds

It is a claim about who is asserting it. The reason is in the constitution, and it is the sentence this
whole feature is built around:

> A control whose presence is unobservable to the thing that starts the containers is indistinguishable,
> from every angle this project can see, from no control at all, and an operator who believes they have one
> is in a **worse** position than one who knows they do not, because the belief displaces the credential
> bound `CONST-TOKEN-SCOPED-PER-JOB` says is what actually bounds the damage.

So the value of the table is not that a vendor is verified. It is that a **mismatch becomes a refusal**
instead of a silent downgrade.

## Three conflicts no vendor resolves

Be honest with yourself about these before you start. They are not obstacles to work around; they are
properties you will have to declare `absent`, which makes your backend unusable until an operator
explicitly accepts the degradation.

1. **`--pull=never` cannot survive.** A third-party runtime fetches from a registry by definition. That is
   `imagePinning`.
2. **`ENTRYPOINT`-as-runner breaks on some vendors**, which reaches `exitCodes` and the runner protocol.
3. **The root-owned `HARD_RULES.md` floor dies wherever the agent runs as root.** That is `nonRoot`, which
   `local` already declares `asserted` for its own reasons.

A fourth, if you copy files rather than bind-mount them: `/job`'s read-only is the **kernel's** on a bind and
**convention's** on a copy. See below.

## Moving files: state the downgrade

`worker/src/container-spec.mjs` gives you the mounts as transfers:

```js
import { containerSpec, transfersFromSpec, copyDowngrades } from "@edgehero/pi-dispatch/container-spec";

const spec = containerSpec(opts);
const transfers = transfersFromSpec(spec, { binds: false }); // false = you copy
```

Each transfer carries:

- `direction`: `in` for a read-only mount, `in-out` for a writable one. **Every writable mount comes back**,
  not just `/workspace`: the host reads `/outbox` for chain requests and `/session` for the transcript after
  the run. An adapter that returned only `/workspace` would never enqueue a chained child and would
  cold-start every resume, both reporting success.
- `readOnlyEnforcedBy`: `kernel` if you bind, `convention` if you copy. If you copy, `copyDowngrades(spec)`
  is the list you are losing, and declaring `readOnlyJobInputs: enforced` anyway is exactly the believed-in
  control the constitution warns about.
- `contains`: the other container paths whose **host** path is nested inside this one. On a forge job
  `jobDir` contains `workspace/` and `session/`, so uploading each mount independently leaves a stale tree
  under `/job/workspace`. Exclude them.

## Exit codes

The runner's integer must reach the processor unmodified: `0` completed, `1` infra (retried), `2` policy
(never retried). The **abort flag is separate and load-bearing**: a worker SIGKILL and a kernel OOM both
surface as `137`, so the code alone cannot say which happened. Report `aborted` independently. A kernel OOM is
told apart from other kills by the job image's own signed exit line (issue #596), not by the runtime, so a
backend needs nothing more for it: pass the container's stdout through as it is. The worker confirms such a kill
only when the job's memory peak reached 90% of the bound it set, which it reads off the `--memory=` flag of the argv
it builds; a backend whose argv carries none has every out-of-memory kill retried as infrastructure.

`neverStartedExits` is your runtime's set for "the runner never ran" (Docker's is 125/126/127). Those refund
the budget slot. If your runtime has no such codes, declare `[]` and normalise to that outcome yourself. If your
runtime can exit one of those codes while the container it created runs on (a lost API connection, measured on
Podman), stop that container and add `detached: true` to the result: the processor then retries the job as
`container-detached` and keeps the slot (issue #345).

Each container's start is timed too (issue #1021), as two lines in the worker log, each said once per container and
timed from just before the spawn of the run. `container_created { container, ms }` runs to the moment the CLI wrote the
container's ID into the cidfile (the file's own time), which docker and Podman both do right after the daemon accepted
the create and before they start the container: the create alone. `container_first_output { container, ms }` runs to
the first chunk on the CLI's stdout, which carries only the container's own output (both CLIs print their own
messages on stderr): an upper bound on the whole start, create, start and the runner's boot included. The runner
writes a line before its first model call on every job whose idle watch is armed, earlier with staged packages; a job
without one has its exit line as the first output at the latest, so the bound can be the whole run. A slow create
shows in both lines. A small first number and a large second one is a slow start, or anything after the start before
the container's first line reached the CLI (the container's boot, or the output's way back): measured, containerd
stopped right after a container had started (docker's `StartedAt` 21 ms) gave a first output at 8086 ms. A container
that writes no stdout logs no first output. Both numbers are durations, and every worker log line also carries `time`,
the wall time it was written, in UTC with milliseconds (issue #1040). So on a host whose log has no time of its own
(the macOS launchd service writes the worker's output to a plain file) these lines, `sandbox_reaper_pass` and
`cpu_reserve_fail_open` can be lined up against another clock, such as your VM's own view of a slow window. The run was
spawned `ms` before `container_first_output`'s `time`, within a millisecond (two reads of the clock, one after the
other, as that line is written), and up to one poll step (250 ms) more before `container_created`'s, or more if the
worker's event loop was held, since that line is written when the poll sees the file. That is also why
`container_created` can come after `container_first_output` when the create was very fast. Under systemd, journald
stamps each line with its own time as well (local time, to the second, unless `journalctl -o short-iso-precise` asks
for more).
A backend whose argv carries no `--cidfile` logs neither, and one whose CLI writes the file at another moment, or
prints on stdout itself, would make a line mean something else.

## Reaching a model server on the host

A job with egress on reaches the network only through the egress proxy (issue #503). So a model server on
the host is reached by the proxy, and the name to declare depends on the runtime. `HOST_ROUTES` in
`worker/src/backends.mjs` records what was measured, and `hostRouteFor` answers for one runtime and one
endpoint host. It is a reachability fact, not a declaration word: it never refuses a boot or a job, and
`PI_BACKEND_FLOOR` does not read it.

Each row is bound to the exact version it was measured on. `hostRouteFor` takes an endpoint host as
`model-endpoints.json`'s parser stores it, and answers in this order:

- An address the proxy denies as host-local (`PROXY_LOCAL_ADDRESSES`, the same set as the proxy's own rule)
  or `localhost` is `refuted` on every runtime.
- `host.docker.internal` and `host.containers.internal` take their measured rows.
- An IPv4 address in the host's own address list takes the own-address row. The list must be given, and
  each entry must be a plain IPv4 address.
- Another IPv4 address or any other name is `lan`: an ordinary outbound route, not a route to this host.
  The `reachable` rows below are what was measured for that case. They never make an answer `works`.
- Anything else is `unmeasured`: an IPv6 address, a link-local one, an address with no host list, or a
  runtime or version with no row.

<!-- worker/test/backends-doc.test.mjs GENERATES the table rows below from `HOST_ROUTES` and requires
     exactly these rows, in order. Edit the table in the source, then paste what that test prints. -->
| Venue | Endpoint host | Route | What it needs | Measured |
|---|---|---|---|---|
| Docker Desktop on macOS | `host.docker.internal` | works | Nothing to add. It reaches a server that listens on loopback only. | 2026-09-30, Docker Desktop 4.37.2 (engine 27.4.0), macOS |
| Docker Desktop on macOS | this host's own LAN address | works | The server is bound to that address. | 2026-10-02, Docker Desktop 4.37.2 (engine 27.4.0), macOS |
| Docker Engine on Linux | `host.docker.internal` | works | `--add-host host.docker.internal:host-gateway` on the proxy gives 172.17.0.1, which answers from the proxy's own bridge, even with docker0 down. The server listens on 172.17.0.1 or 0.0.0.0. A host with UFW active is unmeasured. | 2026-09-30, Docker Engine 29.1.3, Ubuntu 24.04 |
| Docker Engine on Linux | `host.containers.internal` | refuted | The name is not defined on Docker Engine. Declare host.docker.internal. | 2026-09-30, Docker Engine 29.1.3, Ubuntu 24.04 |
| Docker Engine on Linux | this host's own LAN address | works | The server is bound to that address. | 2026-09-30, Docker Engine 29.1.3, Ubuntu 24.04 |
| Docker Engine on Linux | another machine on the LAN | reachable | Another machine on the LAN (192.168.5.2) answered through the proxy. | 2026-09-30, Docker Engine 29.1.3, Ubuntu 24.04 |
| rootful Podman | `host.containers.internal` | works | The name is the network gateway, and the server listens on 0.0.0.0 only. | 2026-09-30, Podman 5.8.1 rootful, Fedora |
| rootful Podman | this host's own LAN address | works | The server is bound to that address. | 2026-09-30, Podman 5.8.1 rootful, Fedora |
| rootful Podman | another machine on the LAN | reachable | Another machine on the LAN (192.168.5.2) answered through the proxy. | 2026-09-30, Podman 5.8.1 rootful, Fedora |
| rootless Podman, slirp4netns | `host.containers.internal` | works | No flag and no containers.conf key. The name resolves to 192.168.5.15, and the server listens on its LAN address or 0.0.0.0. | 2026-09-30, Podman 4.9.3 rootless, slirp4netns, Ubuntu 24.04 |
| rootless Podman, slirp4netns | this host's own LAN address | works | The server is bound to that address. | 2026-09-30, Podman 4.9.3 rootless, slirp4netns, Ubuntu 24.04 |
| rootless Podman, slirp4netns | another machine on the LAN | reachable | Another machine on the LAN (192.168.5.2) answered through the proxy. | 2026-09-30, Podman 4.9.3 rootless, slirp4netns, Ubuntu 24.04 |
| rootless Podman, pasta | `host.containers.internal` | works | No flag and no containers.conf key. The name resolves to 169.254.1.2, and the server listens on its LAN address or 0.0.0.0. | 2026-09-30, Podman 5.8.1 rootless, pasta, Fedora |
| rootless Podman, pasta | this host's own LAN address | refuted | Refused under pasta. Declare host.containers.internal. | 2026-09-30, Podman 5.8.1 rootless, pasta, Fedora |
| rootless Podman, pasta | another machine on the LAN | reachable | Another machine on the LAN (192.168.5.2) answered through the proxy. | 2026-09-30, Podman 5.8.1 rootless, pasta, Fedora |
| every venue | a loopback or host-local address | refuted | From the proxy this is the proxy's own host-local address, and the proxy denies it. A server that listens on loopback only answers on Docker Desktop alone, through host.docker.internal. | 2026-09-30, true on every runtime by construction, and measured on the four VM runtimes |

## Docker Desktop writes container env to its log

On Docker Desktop for macOS, the engine's backend log records each container create request in plain text,
environment included:

```
~/Library/Containers/com.docker.docker/Data/log/host/com.docker.backend.log
```

Docker Desktop rotates it into `com.docker.backend.log.0` to `.8` beside it. A job's forge token is in its
container's environment (`INT-CONTAINER-RUNTIME-CONTRACT`), so every job's token lands in that log. This was
measured on 2026-10-02 with Docker Desktop 4.37.2 (engine 27.4.0). pi-dispatch cannot stop the write and does
not scrub the log.

What bounds it is how long the token works. A GitHub App installation token is minted per job and revoked when
that job ends, so the copy in the log is dead then ([job limits](job-limits.md#a-github-app-token-ends-with-its-job)). A long-lived PAT, a `gh` login (`GITHUB_AUTH_SOURCE=gh`),
a GitLab project token or a Forgejo token does not expire that way, and its copy stays usable for as long as
the token does.

The forge token is not the only secret there. Each job's create request also carries the provider API key (not where the
[model relay](model-relay.md) holds it back),
every value its `run.secretsProfile` names and every `PI_FORWARD_ENV` value, and those do not expire at all. (Since
issue #1114 they are a bare `-e NAME` on the `docker run` command line, their values in that command's own
environment, so the host's process list shows names only; the create request still carries the values.) The
provider key can spend money. Preferring the App path does not close that. Set a spend limit on the
provider key, rotate any key or secret you suspect, and treat the log folder as a secret store.

Containers that are not jobs land there too. `pi-dispatch up`, and the `docker run` that doctor's Valkey fix
shows, start Valkey with `-e VALKEY_PASSWORD`, and the compose file's Valkey sets it in `environment:`. On a
compose deployment the receiver reads the whole `.env` with `env_file: ../.env`, so its webhook secrets and
forge credentials are in its create request.

doctor's own in-image `gh` check does not add the operator's token to this log. It hands the token to the
probe container on stdin, not in its environment. `--env-file` would not help: the docker CLI expands the file
into the same create request, and the value lands in the log the same way.

## Running the conformance suite

```js
import { runBackendConformance, UNVERIFIED_BY_THIS_HARNESS } from "@edgehero/pi-dispatch/backend-conformance";

const { ok, findings } = await runBackendConformance(myBackend, {
  // Arrange for YOUR runContainer to produce a container that exits this way.
  probe: async (backend, { exitCode, aborted }) => { /* ... */ },
  // Arrange for your reap to run with its enumeration FAILING. This is not `backend.reap()` -- that is the
  // working path, and passing it fails the check with a message about a bug you do not have.
  withBrokenEnumeration: async (backend) => myBackend.reapWith({ listContainers: () => { throw new Error("down"); } }),
  // Start containers through YOUR runContainer path and read the eight READ_BACK_BY_A_LIVE_PROBE properties
  // off them: { isolation: { ok, warn?, detail }, ephemeral: ..., ... }. Leave it out and all eight abstain.
  readBack: async (backend) => { /* ... */ },
  // Start a container through YOUR runContainer path and freeze and thaw it with the bundle's own verbs:
  // { paused: await backend.pause(name), unpaused: await backend.unpause(name) }. Leave it out and pausable abstains.
  pauseProbe: async (backend) => { /* ... */ },
});
```

It checks the bundle's shape, the declaration's consistency, exit-code fidelity, the abort flag, the
reaper's tri-state, the transfer downgrade and the freezer verbs against `pausable` (a freeze round trip through a
`pauseProbe` you write, abstaining without one). That is **four of the fourteen properties** plus two
structural checks. **Eight more are read back off live containers** (`READ_BACK_BY_A_LIVE_PROBE`: isolation,
ephemeral, mountSet, egress, jobToJobIsolation, imagePinning, nonRoot, localFolders), but only through the
`readBack` probe you write, because only your runtime can start your containers. A property read back as not
holding fails when you declare it `enforced` or `asserted`; one your report leaves out, or could not read,
abstains. **The remaining two it cannot reach at all** (they are not container properties), and
`UNVERIFIED_BY_THIS_HARNESS` names each one and what it would take. Print it beside your findings; nothing prints
it for you.

**One venue alone:** `pi-dispatch doctor --live --venue=podman` runs the live checks of that venue and no other, and refuses a venue this machine does not have.

**The `local` backend's read-back is `pi-dispatch doctor --live`.** It starts short-lived containers from the job
builder (no environment, fixture folders, a constant script in place of the entrypoint): one it reads isolation,
mountSet, nonRoot and localFolders off, a refused absent image for imagePinning, two runs under one name for
ephemeral (each must be gone before the next), and, with `PI_EGRESS` armed, two peers on their own job networks
for jobToJobIsolation (the first must reach the proxy and not the second, which must answer itself before and
after the attempt). It folds in the egress canary and removes every container it
started by ID, the peer networks after their peers (issue #344). The canary's own probes and network are not on
that list: they are removed by the canary itself, which probes when the policy is armed, the daemon answers, the
proxy is up and the job image is present. Clearing what a KILLED run left behind is deliberately not gated on
those last two, since a host whose proxy has since stopped still has leftovers to clear; it needs only a daemon that
answers, and since issue #1021 not even an armed policy: with `PI_EGRESS=0` it still runs, and says only what it
removed or could not remove. It does need your docker CLI to say the daemon is on this host before it
REMOVES anything, so that a pid that is dead here is not assumed dead there. Where it cannot say, doctor names
each leftover it found, networks and probe containers, rather than sweeping blind (with the policy armed), and says
nothing at all when there are none (issue #350). It runs as the job user a local job on this host gets
(issue #341), in a job's own folder modes, and checks that what it wrote is owned by you on the host; where a local job
would be refused, or the job user cannot be decided, it runs nothing and says so. It runs only when the docker CLI
is observed pointing at this host. Its verdicts are about that fixture and `PI_JOB_IMAGE`, not about your own
folders or the images your triggers name, and doctor prints those limits beside a green result.
`worker/src/live-probes.mjs` is the worked example of a `readBack`: its verdicts are the shape the harness takes.

**`podman`'s read-back is the same probes through its own runtime**: `runLiveProbes` with the podman CLI, the
podman argv builder and `serviceIsRemote === false` as its local gate, from `pi-dispatch doctor --live` on a host
that blesses the venue, with `egress` from doctor's own egress canary run under the same Podman, its probe containers
built as a podman job's (issue #431). `.github/scripts/podman-conformance.mjs` is the whole harness run against the real
`makePodmanBackend` bundle, as the worker account on a rootless Podman host: its `probe` drives the bundle's own
`runContainer` with an image built from the job image, its `withBrokenEnumeration` is the reaper with a binary
that does not exist, and its `readBack` is those probes with that same canary. Unlike the harness, it
fails when any of the eight is not read back.

**The probes are your own code, and that is a real limit.** How you make a container exit 2, or make an
enumeration fail, cannot be written generically, so those checks verify what your probe REPORTS. A probe
that fabricates its answer instead of routing through your `runContainer` will pass while proving nothing.
The harness cannot detect that. A green run is not a conformant backend.

## Registering it

Pass your bundle to `startWorker` as an extra backend. It is registered after `local` (which is built only
while `PI_BACKENDS` blesses it), and its own `reap` joins the boot sweep automatically. Where `PI_BACKENDS` blesses
it, its own `listJobContainers` seeds the host budget at boot (until that listing has been read once, no job is
admitted on your venue, and only a missing binary, `ENOENT`, counts as holding none), and its own `containerGone`
settles every orphan on your venue. Its first argument is the environment, and the backends ride the second:

```js
import { startWorker } from "./worker/src/start.mjs"; // from a checkout of this repository

await startWorker(process.env, { extraBackends: [myBackend] });
```

**Registration is in-tree, and that is a decision rather than a gap** (issue #342). `startWorker` lives in
`worker/src/start.mjs`, which the package's export map does not name, so this works from a checkout and not
from an installed package. Exporting it was considered and refused: the second argument is the worker's
whole dependency-injection bag, test seams included, and publishing an import for it makes every one of
those seams a public API that a release has to keep.

It costs an adapter author nothing they were not already paying, which is the part worth being clear about.
Step 1's `BACKENDS_TABLE` entry is in-tree by necessity, for the reason given at the top of this page: the
declaration is what an operator reads, so a venue that runs jobs without one would be a venue nobody can
reason about. An adapter that already has to land a declaration here loses nothing by registering here too.
The code itself can still live anywhere.

Issue #342 asked for this to be decided alongside the Podman route rather than after it, and it is: issue
#354's `podman` backend is in-tree, declaring its own words in the backend table and implementing the adapter
contract on this page, so it needed no export and nothing here blocked it.

Reopening this needs two things, not one, and the second is the harder. An export would let an
npm-installed operator CALL `startWorker`, and it would still leave them unable to register anything:
`BACKENDS` is frozen at module load, `parseBackendList` refuses a `PI_BACKENDS` name it does not know, and
`validateBackend` refuses a trigger naming one. So an out-of-tree venue also needs a way to DECLARE itself,
which is the thing the paragraph above refuses on purpose. Nobody has asked for either.

`startWorker` builds the registry itself:

```js
makeBackendRegistry({
  bundles: [localBackend, ...extraBackends],   // localBackend only while PI_BACKENDS blesses it
  defaultName: config.defaultBackend,
  blessed: config.backends,   // refuses a name PI_BACKENDS blesses but nothing builds
  reaps: backendReaps,        // refuses a venue with no boot reaper
});
```

Both cross-checks fire at boot rather than at the first pickup, so a venue you blessed but did not register,
or registered without a reaper, is a startup error rather than a job that fails hours later.

Then an operator blesses it with `PI_BACKENDS=local,mine` (which requires the table entry from step 1) and
a trigger selects it with `run.backend`. `local` is not required: `PI_BACKENDS=mine` alone is a deployment whose
every unflagged trigger runs on `mine`, and `PI_BACKENDS=podman` is the rootless Podman deployment. Such a worker
asks this host's docker CLI nothing at boot: not which
endpoint it resolves, not its daemon's facts, not its image, and neither the container reaper nor the sandbox
sweep runs against it. Two things follow that are worth knowing before you do it:

- **The boot sweep of this host's scope claims does not run** without `local`. That sweep frees a claim only once
  the host is proven to hold no job containers, and a host that dropped `local` may still hold Docker ones from
  before, which no other venue's reaper lists. A stale claim then waits out its TTL instead.
- **Retained sandbox directories are swept per run, whatever `PI_BACKENDS` says.** Before it deletes a directory the
  sweep asks the runtime that run's record names (the docker CLI for a `local` run, this account's Podman for a
  `podman` one) whether a sandbox is open on it, because the shell you open a sandbox from reads its own
  `PI_BACKENDS`, which need not be the worker's. A runtime that cannot answer (no CLI, a daemon that is down) keeps
  its own runs for that pass and nothing else, and the worker logs `sandbox_reaper_skipped` naming the runtime; so a
  host without Docker still sweeps its podman runs, and asks docker only for a run that says it ran there.
  The other side of that: a `local` run (or one retained before venues were recorded, which is `local`'s) kept on a
  host that no longer has a docker CLI or daemon is held on every pass, because nothing can say whether a sandbox is
  open on it. Once you know none is, remove it by hand: `pi-dispatch sandbox --list` shows its id, and
  `rm -rf "$PI_SANDBOX_DIR/<jobId>"` removes it (`PI_SANDBOX_DIR` defaults to `<PI_JOBS_DIR>/sandboxes`).

## The `openshell` venue

Issue #683 adds `openshell`: one NVIDIA OpenShell sandbox per job, on an OpenShell gateway running on this host,
driven through the `openshell` CLI on its Docker or Podman compute driver (the adapter is
`worker/src/backend-openshell.mjs`). Issue #684 gave it its policy layer, the per-job network policy and the per-job
credential provider, and with them it is **blessable**.

**Blessing it.**

- Name it in `PI_BACKENDS` (`PI_BACKENDS=local,openshell`, or `openshell` alone to make it the default).
- Two settings, read by the worker at boot only while `PI_BACKENDS` names it (a bad value refuses the boot):
  `PI_OPENSHELL_ENGINE`, the gateway's compute driver whose store the job image is read from (`docker`, the default,
  or `podman`), and `PI_OPENSHELL_GATEWAY`, a registered gateway's name (`openshell gateway list`; unset uses the
  CLI's active gateway).
- **`PI_EGRESS` must stay armed.** `PI_EGRESS=0` with `openshell` blessed refuses the boot: the venue's own policy is
  its egress control and holds the job's credentials, so it has no "egress off" ([`docs/egress.md`](egress.md)).
- **The tested release, exactly.** At boot the `openshell` CLI and the gateway must both be
  `OPENSHELL_TESTED_VERSION` (0.1.4), since OpenShell marks the interfaces this venue drives experimental; another
  release refuses the boot (exit 2, not restarted into). A CLI that does not answer exits 1 and the service restarts
  into it; a gateway that is down at boot is only logged (`openshell_gateway_down_at_boot`), because every job reads it
  again before it spends.
- Run `pi-dispatch doctor --openshell` first; once `PI_BACKENDS` names the venue a plain `pi-dispatch doctor` runs the
  same lines.

**Setting it up** (issue #707). Install OpenShell 0.1.4 yourself (its
[release](https://github.com/NVIDIA/OpenShell/releases/tag/v0.1.4): the deb, rpm or snap on Linux; on macOS the
release's own formula, `brew install https://github.com/NVIDIA/OpenShell/releases/download/v0.1.4/openshell.rb`, since
only that formula defines the Homebrew service (homebrew-core's `openshell` has none); there is no Windows build, so the
venue is refused there). `/dispatch setup` (the panel's wizard) asks about the gateway's engine and checks the
openshell CLI and gateway only when `PI_BACKENDS` names the OpenShell venues alone. A mixed list (`local,openshell`)
keeps the docker (or podman) check and asks nothing about openshell, so there `up` and `pi-dispatch doctor --openshell`
are where a missing CLI or gateway shows. Then, in the deployment folder, with `PI_BACKENDS` (and `PI_OPENSHELL_ENGINE`
for Podman) in `.env`:

1. `pi-dispatch up` checks the engine, the CLI and the gateway as the worker's boot does, and changes nothing unless
   you accept. A gateway that does not answer is offered a start (`systemctl --user start openshell-gateway`, the user
   unit OpenShell's package ships, or `brew services start openshell` on macOS), only where that unit or service
   exists, and `up` then waits up to 30 s for it. A gateway that answers on `127.0.0.1:17670` while the CLI has no
   gateway registered at all is offered the registration (`openshell gateway add https://127.0.0.1:17670 --local --name
   openshell`, or the name `PI_OPENSHELL_GATEWAY` gives); with any registration `up` prints that command as the fix and
   registers nothing. A CLI that is missing or at another release stops `up` with the release's URL: `up` installs
   nothing. For `openshell-bind` it prints the gateway's three bind settings and never edits the gateway's configuration.
2. The same pass puts the job image into the gateway's engine (`docker` by default, or this account's Podman store),
   unless the `local` or `podman` venue already put it into that same store, and reads what it declares
   (`sandboxLayout`, and `transcriptStderr` for the live transcript).
3. Where neither `local` nor `podman` is blessed, Valkey runs on that engine: docker's `pi-dispatch-valkey` container,
   or on Podman the Quadlet Valkey alone. **No egress proxy is started for the venue**: the gateway's per-job policy is
   its egress control.
4. `pi-dispatch service install` runs the worker as a user service with `Wants=openshell-gateway.service`, so a boot
   starts the gateway too, and deliberately no `After=` on it: the 0.1.4 unit is `After=default.target`, so that ordering
   would be a cycle in which systemd drops the worker's start (measured). The worker does not need the order, since a
   gateway still starting at boot is only logged. On Podman it is also ordered after the Quadlet Valkey's units, and
   without `local` it names no `docker.service`. `--system` is refused, as for the podman venue: the gateway is a user
   unit, and the CLI keeps its registration under that account's home. On macOS the LaunchAgent's `PATH` carries the
   directory this shell finds `openshell` in, and the gateway stays up with `brew services start openshell`. Doctor
   warns when the installed unit does not pull the gateway in, or is ordered after it.

**Credentials, through a provider.** On this venue the job's secrets never enter the sandbox as values. For each job
the worker creates an OpenShell provider named like the sandbox, holding every secret of the job's environment (the
provider key, the minted forge token, a trigger's resolved secrets: every name the redactor treats as secret). The
values reach the `openshell` CLI through its own environment, never its argv, and are never written to a file; the
provider's profile (names only) sits beside the job directory, mode 0600, and is never uploaded. The provider is
attached at create and every endpoint of the job's policy is bound to it, so the agent sees placeholders
(`openshell:resolve:env:v<rev>_NAME`) and OpenShell's supervisor swaps the real value in only in a request to a host
the policy admits (measured for headers and for git's Basic auth). A job whose policy has no rule at all reaches
nothing, so no provider is made and its secrets go nowhere (logged `openshell_secrets_unbound`). The teardown deletes
the provider and its profile after the sandbox; a crashed job's are deleted by the boot sweep, by the owner label.
Rotation does not reach a running job: a job holding a GitHub App token keeps a 30-minute limit, inside the token's hour ([job limits](job-limits.md#when-the-30-minute-limit-still-applies)).

**A project secret bundle** (issue #704, [`docs/secrets.md`](secrets.md#on-an-openshell-venue-placeholders-for-the-variables-you-bind-to-a-host)).
A bundle variable the bundle's `endpoints` binds to a host goes into a provider of that host's own (`<sandbox>-b<n>`,
one per host, created, labelled and deleted like the job's, swept after a crash), and only that host's endpoints of
the policy are bound to it: the agent sees its placeholder, and the value is swapped in only in a request to that host.
OpenShell 0.1.4 binds one provider per endpoint, so at that host nothing else of the job resolves (another credential
sent there is answered 403). Every other bundle variable is a value the agent reads as on every other venue, handed in
`bundle-env.json` in the job directory (0600, removed at teardown, or with the job directory by the next start's
salvage or orphan sweep after a worker crash) and read into the runner's environment by an image
declaring `bundleEnvFile`, never on the exec's command line, whose env the gateway logs. The host must already be
exactly a host of the job's policy and not one the job's own forge, model or MCP credentials go to, an `endpoints` name
the bundle lacks refuses the job, and so do a value OpenShell cannot carry and plain variables on an older image, each
before the sandbox exists and before spend (`openshell-bundle-endpoint-not-allowed`, `-endpoint-shared`,
`-endpoint-unknown`, `-name-taken`, `-unpassable`, `-image-too-old`). The read-back expects exactly one `_provider_*`
layer per provider the job attached.

**What a run records** (issue #712). Each run on either OpenShell venue records `openshell`: the mode, the hosts of
its network policy (your allowlist's, your model endpoints' and the forge's, all your own config, so the record still
holds nothing a webhook or an issue chose; up to 32 listed and the total counted), how many credential providers the
sandbox was given (the job's own, made only when it has a secret and the policy a rule, and one per bundle host) and
how many keys they bound as placeholders. Counts only for credentials, never a name or a value. The console's run page
and the panel's run detail show them ([`console.md`](console.md)). Whether an MCP server connected is not in this field: a
run's page says it under What it loaded ([`console.md`](console.md#what-a-run-loaded)).

**git push.** The clone's remote carries no token, so a forge job's exec gets a git credential helper (through
`GIT_CONFIG_COUNT`) that prints the forge token's placeholder as the password, the supervisor rewriting it in a request to
any host the policy admits (every credential of the job's provider is bound to every admitted host, as squid gives every
listed host the whole environment). On GitHub the policy admits a push only to the job's own repository; a push anywhere else is refused by
the layer itself ([`docs/egress.md`](egress.md)).

What it is, in this page's terms:

- **It copies files** (`binds: false`). The job's inputs are uploaded under the image's WORKDIR, `/sandbox`, and its
  workspace and session downloaded back after the run, each replacing the host's tree. The runner reads the
  `sandbox` layout (`PI_JOB_LAYOUT=sandbox`, [`docs/job-image.md`](job-image.md)), so the job image must declare
  `sandboxLayout`, or the job is refused before it spends.
- **`/sandbox/job` is read-only** because the worker starts the runner through the image's
  `/opt/pi-dispatch/pi-landlock` after the upload. OpenShell's own policy cannot do it: its uploads run under the same
  rules as the agent (measured).
- **Most words are `asserted`**, each naming OpenShell's gateway, compute driver or supervisor as the source, because
  the vendor builds the box. `credentialTransit` is `enforced` only while the gateway is observed on this host, and a
  gateway that is not is refused per job whatever your floor says. `pausable` and `localFolders` are `absent`, so a
  folder or cron-folder job is refused there (bind mode, below, admits one). The table entry also carries `credentialCustody: "layer"`, the venue
  holding the credentials, which no floor compares.
- **Per-job refusals before spend**: a gateway not on loopback or a unix socket (`openshell-gateway-not-local`), a
  gateway-wide policy in force (`openshell-global-policy`), on Linux a kernel without Landlock
  (`openshell-landlock-missing`), an egress entry the policy cannot express without widening
  (`openshell-egress-untranslatable`), `run.recover` (`openshell-recover-unsupported`, a `kind: local` job excepted,
which runs unarmed as on every venue), a gateway at another release than the tested one
(`openshell-gateway-untested`, read per job as well as at boot), and a model provider that reads its key's value inside
the job (`openshell-credential-reads-value`: Bedrock, Vertex, Codex, Copilot, and an Anthropic OAuth token), which a
placeholder cannot stand in for, and (issue #730) a gateway host whose `kernel.yama.ptrace_scope` is not exactly
1 (`openshell-ptrace-scope-unprotected` at 0 or unreadable; `openshell-ptrace-scope-too-strict` at 2 or 3, where the
sandbox's broker cannot read the job well enough to let it reach the network, so a job would start and then fail).
Yama is one of the things that keep a job's own tools away from the exit-line key the runner holds: on this venue the
runner runs under a readable node, because the sandbox's connect broker must read the runner's memory to let it reach
the network and a non-dumpable runner refuses it, so what protects the key is OpenShell's workload seccomp
(`process_vm_readv`, `ptrace`, `pidfd_getfd`), Yama (`/proc/<pid>/mem`), and `ulimit -c 0` in the entrypoint (so a
tool's `SIGABRT` of a key holder drops no core holding the key); the venue refuses rather than run with Yama off or
too strict. Set it with `sysctl -w kernel.yama.ptrace_scope=1` (and in `/etc/sysctl.d/` to keep it). The job image must declare `observableRunner` (the readable runner and the entrypoint
that chooses it), or the job is refused before it spends (`job-image-observable-runner-unsupported`).
- **A secret no provider can carry** (a `run.secrets` key or a `PI_FORWARD_ENV` name no shell can spell, or longer
  than 128) reaches the sandbox not at all, never as a value on the exec's argv, and is named in the log
  (`openshell_secret_unbindable`). A forwarded name the redactor does not know as non-secret (`TZ`, `LANG`) is a
  credential to this venue and arrives as a placeholder: forward only what the job uses as a secret.
- **The live transcript, run progress and the status comment are served** (issue #686): the session file is in the
  sandbox until the download, so the runner mirrors its lines over the exec's stderr as records signed with the job's
  exit key, and the worker verifies each and publishes it as it publishes a bind-mounted file's. The job image must
  declare `transcriptStderr` and `exitAuth`; without them the job runs without a transcript or progress, said as
  `live_transcript_skipped` (`no-capability` or `no-exit-key`). A record that does not verify is dropped and counted
  (`transcript_record_unverified`), never published.
- **Steering is served** (issue #686): with no mount a later file could reach, the worker writes each message as a
  frame on the exec's stdin, signed with the job's exit key, and the delivery ack comes back over the stderr transcript
  ([steering.md](steering.md#on-a-venue-that-copies-files-openshell)). The job image must declare `steerStdin` (beside
  `steer`, `exitAuth` and `transcriptStderr`); without it a steered job runs unsteered, `steerSkipped: "venue-copies"`.
  This channel is weaker than the read-only `/inbox` mount the binding venues keep: the agent cannot plant a message,
  but it can intercept one, which then settles `late`.
- **Not served yet**: a trigger with `run.recover` is refused before it spends
  (`openshell-recover-unsupported`), since the venue cannot checkpoint a running session (bind mode, below, serves it).
  A trigger that names this venue in `run.backend` beside `run.recover` is refused when the triggers file loads, so a
  file that already pairs them no longer loads until you remove one of the two (or name `openshell-bind`). No
  `pi-dispatch sandbox` shell either: the venue has no launcher. A job's MCP servers are served (issue #684): an
  `http` server's host is an allowlist entry like any other, and a stdio server's overlay paths are moved to the
  sandbox layout.
- **`pi-dispatch doctor --openshell`** says whether this host is ready: the CLI and the gateway at the tested release
  (`OPENSHELL_TESTED_VERSION`, exactly, since OpenShell marks these interfaces experimental), the gateway on loopback,
  its compute driver the engine `PI_OPENSHELL_ENGINE` names (`docker` by default, or `podman`), no gateway-wide policy,
  Docker 28 or Podman 5 or later, Landlock in the kernel, this host's Yama `ptrace_scope` at exactly 1 (issue #730),
  and the job image declaring `sandboxLayout` and `observableRunner`.
  `PI_OPENSHELL_GATEWAY` names a registered gateway when the CLI's active one is not it.
- **CI**: `openshell-conformance.yml` runs `.github/scripts/openshell-conformance.mjs` against a real gateway on every
  pull request, advisory until it has passed across a round.

### Bind mode: the `openshell-bind` venue

`PI_BACKENDS=openshell-bind` (alone, or beside `openshell`, which stays the default copy mode and is otherwise
unchanged) runs a job in an OpenShell sandbox on the same gateway with the job's host directories **bind-mounted** into
it, as `local` mounts them: `/job`, `/inbox` and the overlay read-only, `/workspace`, `/session` and `/outbox`
read-write, at the same paths (the `mounts` layout). It shares `PI_OPENSHELL_ENGINE` and `PI_OPENSHELL_GATEWAY`, the
boot's version check and the boot sweep with `openshell`, and its network policy, credential provider, placeholders and
egress rules are exactly copy mode's (`credentialCustody: "layer"`, so `PI_EGRESS=0` refuses the boot as well).

Upstream warns, in its own words: "Bind mounts expose gateway-host files to the sandbox and can bypass workspace
isolation and filesystem policy." Its docs also call `--driver-config-json`, the flag that carries the binds,
experimental. So what keeps the agent off the job's inputs here is not OpenShell's workspace isolation but the worker's
own read-only binds (an append to `/job` fails with EROFS, measured) and the sandbox policy, which lists every bind
target (`read_only` or `read_write`, the read-back unchanged, measured). The writable binds are the job's to write, as
on `local`.

**What it brings back** on OpenShell:

- **Folder and cron-folder jobs** (`kind: local`): the operator's folder is bound read-write as `/workspace` and edited
  in place (`localFolders` is `asserted`, naming the driver's bind).
- **Steering through the read-only `/inbox` mount**, and the live transcript tailed from the host's session file, as
  on `local`; no stdin frames and no stderr mirror.
- **`run.recover`**: the host workspace is salvaged after a lost worker and snapshotted at an infrastructure exit, as on
  `local`. Live checkpoints stay off: OpenShell has no pause verb (`pausable: absent`).

**The gateway must allow it.** A default gateway refuses any create that carries driver configuration. Write this into
the gateway's `gateway.toml` (`$XDG_CONFIG_HOME/openshell/gateway.toml`, or the file `--config` or
`OPENSHELL_GATEWAY_CONFIG` names) and restart the gateway:

```toml
[openshell]
version = 2

[openshell.drivers.docker]
allow_driver_config = true
enable_bind_mounts = true

[openshell.drivers.docker.resource_admission]
enabled = false
```

`openshell gateway info` does not show these settings, so the worker asks a create that can only be refused: one
read-only bind onto `/sandbox`, a target OpenShell reserves. A gateway that does not admit binds refuses it at once
with the missing setting's own sentence (measured, checked in the order of the TOML above) and every job is refused before it spends
(`openshell-bind-mounts-disabled`, the setting named in the log as `openshell_bind_mounts_disabled`). The answer is kept
ten minutes when it admits and one minute when it refuses, per gateway, so a fixed gateway is seen soon. A job create
that meets a settings refusal anyway is retried once and the next attempt is refused before spend. One that admits them
fails the probe at provisioning on the reserved target and leaves a sandbox in phase `Error` (measured), which the
worker deletes at once (and the boot sweep, should the worker die in between).

**A job's sandbox is gone before its result is read.** A sandbox outlives the exec, and a process the agent left
behind could keep writing the bound folder, so the worker deletes the sandbox and waits until the gateway no longer lists
it before the run returns, and before the transcript's last lines are read (60 s at most). A sandbox still listed after
that is said in the log (`openshell_bind_sandbox_lingering`) and its run takes no recovery snapshot: a completed run, or
any run of a folder job, ends as `openshell-bind-sandbox-lingering` and is not run again (what it already changed stays
as it is: check the sandbox on the gateway); another forge job's infrastructure exit is retried in a fresh clone as
before, and an exit 2 keeps its own reason. A recovery's salvage of a lost attempt's tree waits the same way first.

**Who the job runs as.** A bind is written as the sandbox's uid, so a bind-mode job runs as the worker's own
`<uid>:<gid>` (the policy's `run_as_user`), as `local`'s inferred job user does, unless that uid is the image's own
1001. The image must then declare `anyUid`; a root worker or a primary group of 0 is refused per job, and so is a
rootless or userns-remapped Docker behind the gateway (read from the engine's `docker info`, as `local` reads it), before
the job spends anything. Measured: a
`run_as_user` of 2000 runs the job as uid 2000, its writes into a bound host directory land as 2000, and the image's
`/home/pi` is writable by any uid. Docker driver only: `openshell-bind` with
`PI_OPENSHELL_ENGINE=podman` refuses the boot.

`pi-dispatch doctor` adds bind mode's lines while `PI_BACKENDS` names it: the three settings (asked with the same probe,
the TOML above in the fix), and upstream's warning, quoted. The CI lane runs a bind pass after the copy one
(`.github/scripts/openshell-bind-conformance.mjs`): refused on the default gateway, then read back with the settings on.

## What is deliberately not yours to decide

- **A trigger selects a venue; it never configures a posture.** `run.network` was rejected outright, and
  `run.backend` must not become a way back to it.
- **`PI_BACKEND_FLOOR` bounds you.** An operator can require a minimum of every blessed backend, and a floor
  naming a switched-off control, or a guarantee this host is not observed to provide, refuses at boot (and,
  for an observation, before each job).
- **The sandbox runs on this host, per job.** `pi-dispatch sandbox` and the panel open a shell against a
  retained job directory in the runtime that ran it, and only `local` and `podman` have a launcher, so a run
  whose retained record names another backend is refused by name, as is one on a venue the shell's own
  `PI_BACKENDS` does not bless. That refusal is per run, not per deployment: blessing a remote venue does not
  stop local runs from reopening. Your adapter supplies nothing for it, and gets no sandbox.
- **Every job's venue is recorded, and your adapter supplies nothing for it.** The run record's `backend`,
  the session store's venue stamp and the sandbox manifest all record the venue the registry resolved, so a
  job that landed on the wrong venue shows it, and a resumed transcript is refused to a venue that did not
  write it (outside the narrow residuals `INT-SESSION-STORE-CONTRACT` names).
- **A local or cron trigger cannot run remotely.** The operator's own folder has to be bind-mounted and
  edited in place. There is no volume to hide behind.

## Inspecting a venue in the console

Fleet's Venues (`/fleet/venues`) compares the four. `/fleet/venues?name=<venue>` opens one with all fourteen declarations, their asserters,
arming switches, host observations and every published floor asking for each property, including non-blessing
hosts. A conditional enforced word counts as asserted where its host observation fails. The page names whether
the venue meets each floor. Its four-venue comparison also shows capabilities and credential custody.

These are the build's declarations and each worker's startup observations, never a live runtime probe. OpenShell
engine, copy/bind modes and local/remote/unknown gateway facts remain attributable to each blessing host. Operators
get copyable fix commands; viewers get the fix as a sentence. This page makes no changes.
