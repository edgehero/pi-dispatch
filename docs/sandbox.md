# Resurrectable sandboxes

A run finishes, opens a pull request, and says it built the thing. Sometimes you want to *see* it — click
through the page, start the app, read the file it wrote. The container that built it is already gone:
job containers run with `--rm` and are disposed the moment they exit, and that is not going to change.

So the container is not kept alive. It is made **resurrectable**.

```bash
pi-dispatch sandbox --list          # what is still re-openable, and for how long
pi-dispatch sandbox gh-12345        # a shell in that run's workspace
pi-dispatch sandbox gh-12345 --publish 3000
```

A fresh container starts from the **same image** with the **same workspace** and the **same isolation
flags** — and no credentials at all. The agent is not running. You are.

You can also open one from the admin panel: `/dispatch`, Enter on a finished run, then `b`. The panel
suspends itself, hands the terminal to the shell, and comes back when you exit. If the container never
starts, the panel stops and tells you the exit code before it redraws, rather than painting over the one
line docker printed.

The command **needs a terminal**: it opens an interactive shell, so from a pipe, a TTY-less script or CI it
refuses by name before anything else, rather than letting docker fail with "the input device is not a
TTY". And if a sandbox for that id is **already running**, both the CLI and the panel refuse and point at
it: `docker attach pi-sandbox-<jobId>` (`podman attach` for a run on the podman venue), or exit that one first.

A sandbox reopens a run **in the runtime that ran it**. The retained record says which backend ran the job: a
`local` run opens through this host's docker CLI, and a run on the native `podman` venue through this account's
rootless Podman, with that venue's own flags (`--userns=keep-id`, `--user`, the pinned namespaces) and its own
refusals (`docs/podman.md`, "The sandbox on this venue"). Either opens only where `PI_BACKENDS`, read from the
shell you run the command or the panel from, names that venue; a run from any other backend, or from one this
shell does not bless, is refused by name from the CLI and the panel alike (the panel does not offer `b` for it,
and `--list` shows it as `not here`). Open it on the venue that ran it. A run retained before backends were
recorded ran locally and opens as it always did.

A run in **your own folder** does not open again where that folder holds this machine's sign-ins or keys by now
(`subscription-auth/`, `mcp-auth/`, `agent-auth/` or the model relay's folder): a program that the run left there
could read them from that shell. Keep them outside it with `PI_AUTH_STORE_DIR`, or sign out first. With `--deployment`,
and from pi's panel, that deployment's `.env` says where they are. Where it cannot be read, no such run opens. The plain
command reads no `.env`: use `--deployment` where only that file says where they are.

## What is preserved, and what is not

| | |
|---|---|
| The image the run used | ✅ the exact tag, from the run's own manifest |
| `/workspace` | ✅ the clone the agent worked in, or your own folder for a local run |
| `/job` | ✅ read-only, the run's `prompt.md`, `event.json` and materialised `pi/` |
| Processes | ❌ nothing is still running; you start what you want |
| Anything the run installed outside `/workspace` | ❌ that belongs in the image |
| Credentials | ❌ **deliberately** — see below |

Same image plus same workspace, fresh processes. That contract covers "run it and click through it",
which is the case worth serving. It does not pretend to be a snapshot, because it is not one.

## Setup

On by default, with a 24-hour window:

```bash
# 0 = OFF. Note: not "keep forever" — see below
PI_SANDBOX_RETENTION_HOURS=24
# default <PI_JOBS_DIR>/sandboxes, created mode 0700 (PI_JOBS_DIR: <tmp>/pi-dispatch-<uid>/jobs)
PI_SANDBOX_DIR=
# what --pin extends a run to
PI_SANDBOX_PIN_DAYS=7
# TMOUT inside the sandbox; 0 = no idle logout
PI_SANDBOX_IDLE_MINUTES=30
# how often the sweep re-runs while the worker is up; 0 = boot-only
PI_SWEEP_INTERVAL_HOURS=24
```

**The `0` sentinel is inverted here, and that is on purpose.** `PI_LOG_RETENTION_DAYS=0` and
`PI_SESSIONS_TTL_DAYS=0` mean *keep forever*. `PI_SANDBOX_RETENTION_HOURS=0` means **off** — nothing is
retained, and teardown deletes exactly as it did before this feature existed. There is deliberately no
keep-forever value: one repository clone per run with no ceiling is a disk bomb. Setting it to `0` also
sweeps what an earlier setting retained, so turning it off actually turns it off, and lowering it applies to runs
already retained too. A pinned run is the exception: it keeps its pin either way.

Since issue #446 the worker also writes each run's deadline into its manifest (`retainUntil`) when it retains it,
and a run ends at the EARLIER of that and its creation time plus the current window. The written deadline is what
keeps a shell with a longer window than the worker's (the admin panel is the usual one) from calling a run open
that the worker is about to delete. The other side of the same rule: **raising** the window does not extend a run
that is already retained, which keeps the deadline it was retained with; only runs retained after the change get
the longer one. Pin a run to keep it longer.

One kind of trigger can keep nothing whatever the window is: a local command trigger that sets
`"retainSandbox": false` ([keeping no sandbox](triggers.md#keeping-no-sandbox-for-a-local-command)). Its runs leave
no directory when they end, on any outcome, so there is none to reopen and none for the sweep to remove. Every other
run is kept as described here.

`pi-dispatch doctor` reports how many directories are being kept and where.

## Read this before you leave it on

**A retained directory holds issue text.** It is the run's whole per-job directory: the clone, plus
`prompt.md` and `event.json`, which for a forge job carry the issue or comment body verbatim. That is
the same data class as `logs/<jobId>.log`, which is opt-in and off by default. The directory is mode
`0700`, host-only, and never mounted into a job container — but it is on your disk for 24 hours by
default, so put `PI_JOBS_DIR` somewhere you would put issue text.

**One directory per account** (issue #464). `PI_JOBS_DIR` defaults to `<OS temp dir>/pi-dispatch-<uid>/jobs`, and
the retained runs sit under it. Before that the default was `<OS temp dir>/pi-dispatch/jobs` for every account on the
host: the first account to run a job created it, and every other account's jobs then failed with `EACCES`. The worker
creates `pi-dispatch-<uid>` mode `0700` and refuses to start (exit 2) when that name is a symlink or belongs to another
account, since any account can create a name under the temp dir first; doctor fails on the same with the fix. A
`TMPDIR` in `.env` moves that root for the service, and doctor judges the root the service will use. Runs
retained under the OLD path before you upgraded are no longer re-opened or swept: doctor names this account's with a
⚠ and the move (`mkdir -m 700 -p` of the new root and its `sandboxes/`, then `mv` them in, same filesystem), or
delete them. A plain `mkdir -p` would leave the new root `755`; the worker tightens it to `0700` at its next boot
either way.

A `PI_SANDBOX_DIR` you set yourself must be this account's too. Its owner can rename a retained run and put one of
its own, manifest and all, in its place, which `pi-dispatch sandbox` would then list and open. The worker refuses to
start (exit 2) when that directory belongs to another account, asks again each time it keeps a run (a directory made
by someone else after boot deletes the run instead of keeping it there), and doctor fails on it, naming the owner.

**The transcript is not kept.** Every job's per-job transcript file (a resumed session's copy, or since #643 the
live file every other job writes, `docs/sessions.md`) is deleted *before* the directory is retained. Transcripts live under `PI_SESSIONS_DIR` and expire on
`PI_SESSIONS_TTL_DAYS`; carrying one into a directory with a different, pin-extendable lifetime would
quietly extend that policy.

**A forge workspace can contain adversarial code.** It is whatever the run produced from an issue anyone
could open. Opening a shell next to it is your deliberate act — the same act as checking out a stranger's
pull request on your own machine — and the container still applies every isolation flag a job gets:
`--cap-drop=ALL`, `--security-opt no-new-privileges`, memory/CPU/pids limits, non-root, `--rm`.

## No credentials, and why

A sandbox carries no `GITHUB_TOKEN`, no `GH_TOKEN`, no GitLab/Forgejo/Azure token, and no provider API
key. The env is `TERM` and `TMOUT`, plus four proxy variables when egress is on, plus `HOME=/home/pi` when the
sandbox runs with `--user` (see *Known limitations*), plus `PI_JOB_SIZE_CPUS` and `PI_JOB_SIZE_MEMORY_MIB` for the
size the sandbox records ([sizing](sizing.md#how-many-cpus-a-jobs-tools-see)): the run's, or for a sandbox prepared
from a trigger the size its jobs get. So a command copied from a run, such as `jest --maxWorkers="$PI_JOB_SIZE_CPUS"`,
sizes its pool here as it would in a job of that size. `TERM` and `TMOUT` are
dropped when they have nothing to say, so an unset host `TERM` or `PI_SANDBOX_IDLE_MINUTES=0` emits nothing
rather than an empty string.

This is not a precaution that could be relaxed with a flag. A job's credential is minted for that job,
scoped to that repository, and short-lived (`CONST-TOKEN-SCOPED-PER-JOB`); a shell you can type into is
not a job, and handing it a harness credential would make it a different security object entirely. If
you need to push from inside a sandbox, authenticate yourself — `gh auth login` is in the image.

## Egress

A sandbox lands on **the network your egress setting gives a job**, whether you open it from the CLI or from
the panel. By default that is its own `--internal` network whose only other member is the allowlist proxy, with no
route off this host (`docs/egress.md` says what that does and does not bound); with `PI_EGRESS=0` it is Docker's
default bridge and the whole internet (for a run on the podman venue, the job's own `--network=private`, which
reaches the internet too), which is what `SECURITY.md` discloses. The setting is read from the
environment of whatever opens the sandbox: the shell you run
`pi-dispatch sandbox` in, or the environment pi was started in for the panel. Neither reads your
deployment's `.env`, so if you set `PI_EGRESS` or `PI_EGRESS_PROXY` only there, export them where you open
sandboxes too (otherwise the sandbox is refused rather than guessed at, and the refusal says so).

**The panel now shows you which posture it would use, before you press `b`.** RUN_DETAIL's sandbox block
carries two more lines, `egress on via <proxy>` (or `egress off (docker's default bridge)`, `egress off
(podman's private network)` for a run on the podman venue, or `egress unreadable`) and `read from this shell, not the deployment`. The parenthetical on the off state is not
decoration: on docker `PI_EGRESS=0` omits `--network` entirely, so the shell lands on the default bridge and
the whole internet, which "off" on its own reads as the opposite of (on podman it names `--network=private`,
which reaches the internet as well). The second is the part that matters: the panel reports what IT resolved,
and it has no way to see what your deployment's `.env` sets, so the two can disagree and only you can
tell. The same is true of the other sandbox settings the panel resolves from its own environment, which
`OQ-038` records in full: the retention window it reports, the idle timeout your shell gets, which
directory of retained runs it can see at all, and `DOCKER_HOST`, which on a Podman deployment can point
the panel at a different daemon than the one your jobs ran on. (Before #277 a sandbox opened from the panel
skipped the network and got the whole internet even with the policy on. If you rely on the policy for
sandboxes, run a version that carries #277.)

If you detach from a sandbox shell (Ctrl-P Ctrl-Q), it keeps running with its network, and the network is left
in place after it exits. A network left that way, or by a terminal closed mid-session, makes the next open of
that run refuse and print the two commands that remove it. The **open** still never removes it for you, because
a second open cannot safely tell a leftover from a session starting at the same moment; what does remove it is
the retention sweep, once the run's retained directory is gone (issue #337). So a leftover on a run you can
still re-open stays until you run those two commands or the window closes, and after that it is reclaimed
without you doing anything: by the sweep AFTER the one that removed the directory, because the pass that
deletes a directory still counts that run as retained. The policy, how to change it, and a
host-firewall layer for a deployment that wants one underneath are all in [`docs/egress.md`](egress.md).

Leaving sandboxes on the open bridge was the tempting alternative and it is the wrong one: it reads as a
convenience (install a missing dependency while debugging) and it is a **wider reach than the run the
sandbox exists to reproduce**. A shell that can go where the run could not is not reproducing the run.
Nothing you want is lost, because the forge and the registry are on the allowlist a job needed anyway. If
you really need the open bridge for one session, that is your own deliberate act from another terminal:
`docker network connect bridge pi-sandbox-<jobId>`.

One thing here is genuinely different from a job. A sandbox carries **no credentials** (above), so egress
from it is a different object: there is no minted forge token and no provider key to send anywhere. What it
can still reach is whatever the workspace's code reaches when you run it, and that workspace is whatever a
run produced from an issue anyone could open. The network is the same; the stakes are not.

## Publishing a port

```bash
pi-dispatch sandbox gh-12345 --publish 3000        # host 3000 -> container 3000; needs PI_EGRESS=0
pi-dispatch sandbox gh-12345 --publish 8080:3000   # host 8080 -> container 3000
```

**Only with the egress policy off.** With `PI_EGRESS` armed, which is the default, the sandbox joins its
own `--internal` network, and a container attached only to one publishes nothing: docker accepts `-p`,
exits 0 and binds no host port. Measured on docker 27.4.0, `docker ps --format {{.Ports}}` is empty and
`docker port` prints nothing. So `--publish` is **refused** on the armed posture rather than accepted and
ignored, and the refusal names `PI_EGRESS=0` as the opt-out. Run that one session with `PI_EGRESS=0` if you
need the port on the host, and know what it buys: that shell lands on docker's default bridge, with the
whole internet.

**Attaching the bridge afterwards behaves differently on Docker Desktop and on Linux**, so it is worth
knowing which one you are on before you reach for it. On **native Linux docker** (measured on 27.5.1) the
attach does rescue the port: docker installs the DNAT rule at attach time and removes it again on detach,
and the port answers. On **Docker Desktop for macOS** (measured on 27.4.0) it does not: `docker port` starts
reporting a binding and nothing answers there. In both cases a control container published on the default
bridge at create time answers immediately, so the listener is not what is missing.

Either way this is the escape hatch rather than the route: it hands that session the whole internet.

One ordering note, since the refusal comes early: with `--publish` set on an armed deployment you get the
publish refusal even when the sandbox is already running or its job user cannot be resolved, and `--pin`
does not take, because pinning happens just before the shell opens. Drop the flag, or set `PI_EGRESS=0`,
and those speak for themselves again.

**A host port that is taken is said, and nothing opens.** Before it creates a network or a container, the command asks
whether something on this host already listens on `127.0.0.1` at that port, and refuses naming the port and how to give another. With
`--pin` the workspace is pinned first and stays pinned: only the shell is refused. It asks that one address: a server that listens on every address of the host may leave `127.0.0.1` free (it does on macOS), and
then docker or podman decides.

**Start your server on `0.0.0.0` inside the shell.** Several dev servers listen on the shell's own `127.0.0.1` unless told
otherwise, and a published port does not reach a server that listens there alone: measured on docker 27.4.0, the connection
opens and answers nothing. `0.0.0.0` is the container's own address, inside it. It opens nothing on the host's network: the
port stays bound to `127.0.0.1` of the host.

**From the console** an operator types the port on a kept workspace's card under **Runs > Sandboxes** and sees what it would
do before there is a link ([Opening a sandbox](console.md#opening-a-sandbox)). The console draws that link only where the host
last said its egress policy is off. The opener on your computer checks the port again, and the host checks the port and its
policy again. With `--deployment`, as every link from the console opens, the policy is the one in that deployment's `.env`:
`PI_EGRESS=0` in your own shell does not change it. A prepared workspace opens with the network it was prepared with, so one
prepared while the policy was on takes no port; prepare it again after turning the policy off.

**Always bound to `127.0.0.1`.** An explicit bind address is refused rather than honoured — there is no
flag that puts a container full of agent-written code on your LAN. Ports exist only while the sandbox
does; nothing is published by a job container, ever.

## How it ends

Exit the shell and the container is gone (`--rm`). The workspace stays retained until its window closes.

A forgotten sandbox closes itself after `PI_SANDBOX_IDLE_MINUTES` of no input, via bash's own `TMOUT`.
**Honest gap: `TMOUT` does not tick while a foreground command is running.** A sandbox left with
`npm run dev` in the foreground stays up until you stop it. `pi-dispatch sandbox --list` marks anything
running so you can find it:

```
gh-12345  github   RUNNING
gh-12002  github   19h left
local-77  local    pinned, 6d left
```

There is no wall-clock kill. A hard timeout would end a session you were still working in, which is
worse than a container you can see and stop.

## Finding an earlier attempt

If a job fails and can retry, `pi-dispatch sandbox --list` shows the earlier workspace as
`<jobId>.attempt-1` for its first attempt. Open it using the full id shown. A later attempt
normally keeps the job id. When a name is taken, the new entry has a `.kept-` suffix.
Each entry expires separately. Pin the exact entry you want to keep. This does not resume a job.

## Keeping one longer

```bash
pi-dispatch sandbox gh-12345 --pin
```

Extends *that* run to `now + PI_SANDBOX_PIN_DAYS`. A pin is a timestamp, never a boolean — it survives a
change to the retention window, and it still expires. The pin is written before the shell opens, so a
session that ends in a closed laptop still keeps the workspace.

**A run at the end of its window opens only with `--pin`** (issue #446). A run whose deadline has passed, or is
less than five minutes away, is refused without it, and the refusal names the window and the command:
`pi-dispatch sandbox <jobId> --pin`. The deadline is worked out the way the sweep works it out: the pin while one
is set, else the earlier of the deadline the worker wrote when it retained the run and its creation time plus the
`PI_SANDBOX_RETENTION_HOURS` of the shell you open it from. So a shell whose window is larger than the worker's is
still refused. The reason is that an open is not in any runtime's `ps`
until its container starts, and a sweep that asked just before that could delete the directory under the new
shell. With `--pin` the new deadline is written first, before any `docker` or `podman` call, and the sweep reads
the manifest again before it deletes anything, so a pin that lands mid-sweep holds the run. A pin that cannot be
written refuses the open (it used to print a warning and open anyway). The admin panel has no pin, so it does not
offer `b` for such a run, and says to use the CLI.

The one case this cannot see: the worker's window was LOWERED after the run was retained, while the shell you
open from still has the old, longer one. That shell then opens a run the worker's next sweep may delete. The sweep
asks the run's runtime once more right before it deletes anything, so once your container is up it holds the run.
What is left is a container starting in the moment between that ask and the delete. The opener checks the run
as your shell starts, and if it is already gone (or its directory replaced) it removes the container at once and
tells you it was swept, rather than leaving you working over an empty directory (your shell may have printed its
prompt by then). It then keeps checking while the shell is open, but from then on it never touches your shell: a
run lost later is reported when you exit (`note: ...`), because by then the container may hold work outside the
run's directories that removing it would destroy. The run is checked once more when your shell exits, so a loss
the watch missed is still reported. This is accepted rather than closed. Lower the window in both
places, or pin the run.

**The worker and the shell you open from must use the same container runtime endpoint.** The sweep asks the
worker's `docker` (its `DOCKER_HOST` or context) which sandboxes are open; a sandbox you open from a shell pointed
at another daemon is invisible to it, and only the rules above protect it.

## Known limitations

- **Which user the shell runs as.** A sandbox runs as the uid the job ran as: the worker's own on a native
  Linux daemon, the image's `pi` user on Docker Desktop (issue #341). The retained files are owned by that
  uid and readable only by it, so open the sandbox as the worker's account, or with `sudo -E`: the uid the
  run recorded is used either way. A run retained before this was recorded has no uid on file, so it opens as
  the account you run the command as, and as root it is refused; open such a run as the worker's account. A
  rootless daemon, userns-remap or Docker Desktop on Linux is refused with the reason. A run on the native
  podman venue is the exception to `sudo -E`: keep-id maps the account that runs `podman`, and the run's image
  is in that account's own store, so it opens only as the account the worker runs as, with the worker's container
  storage (the same `HOME` and `XDG_DATA_HOME`, no `storage.conf` of your own). Another store's `podman ps` answers
  empty (measured), so the run records its store and the sandbox refuses another one (`podman-store-mismatch`;
  `docs/podman.md` lists the podman refusals in order, `podman-conf-unread` among them).
- **A pin keeps the manifest the worker's.** `--pin` rewrites the manifest by renaming a new file over it, with the
  old one's owner and mode, so `sudo -E pi-dispatch sandbox --pin` on a `local` run does not leave a root-owned
  manifest the worker cannot read (a `podman` run refuses root before any pin); a pin that cannot keep the owner is
  refused. A manifest that cannot be read for a moment holds its directory on every sweep pass it stays unreadable,
  said each pass (`manifest-unread` in the worker log), rather than reading as missing; and a manifest that changes
  while a pass is running (a pin, a retry's fresh run) is read again before anything is deleted, and holds the
  directory for that pass (`manifest-changed`). The sweep renames a run it is about to delete to `.reap-<pid>-<time>-<n>`
  in the same directory first, reads its manifest once more there (a pin that landed in between puts it back), and
  only then deletes it, so from that rename on an open or a pin of the run finds nothing instead of a directory that
  is half deleted (issue #446). Putting a run back displaces an EMPTY directory that has appeared at its name (Docker
  creates one when it is asked to mount a path that is not there; Podman refuses the mount instead, and the open
  then says the run was swept) and nothing else, and a
  `.reap-` directory holding a pin that has not run out is never deleted: it is put back under its run's name as
  soon as it can be, and said in the worker log (`tombstone-pinned`) until then. In the one moment this cannot
  cover (a sandbox starting inside the sweep's own rename and put-back), that sandbox's shell shows an empty
  `/job` and `/workspace` while the pinned run is intact on disk; exit and open it again. Names starting `.reap-`
  are the sweep's own and never a run (a job id whose safe form starts with `.` or `_` is kept under one more `_`
  in front, `.x` as `_.x` and `_x` as `__x`, so two ids never meet in one directory; a run retained before that
  rule under `_x` is still found, opened and swept under that name); one a crash left behind is removed by the next
  pass.
- **A run kept by a newer pi-dispatch opens only with that release** (issue #761). A run's manifest may carry a
  `version`, written only when the manifest uses a field an older release would misread (none does yet, so today's
  manifests have none). An open or a `--pin` of a run whose manifest says a newer version is refused
  (`manifest-newer`: "kept by a newer pi-dispatch (manifest version 2; this build understands 1); open it with that
  release"), before its venue, image or workspace is judged, and a pin refuses before it rewrites anything. A
  `version` that is not a whole number of 1 or more is refused under the same word, since no release writes one. The
  console's run page says "Its workspace was kept by a newer pi-dispatch, whose manifest this release cannot read:
  open it with the pi-dispatch of that release on its host.", and offers no command; the `/dispatch` panel says "not
  reopenable here: kept by a newer pi-dispatch" (for a broken `version`, "not reopenable (its manifest's version is
  unreadable)"). The retention sweep does not read the version: a run's deadline means the same in every release, so
  it is deleted on time whichever release kept it.
- **Sandbox *containers* are not reaped by the worker.** They are named `pi-sandbox-*`, outside the
  `pi-job-*` filter the boot reaper uses, precisely so a worker restart cannot kill a shell you are
  sitting in. The cost is that stopping a forgotten one is yours: `docker stop pi-sandbox-<jobId>` (or
  `podman stop`). The retained **directories** are swept, and by a separate reaper: it deletes the ones past
  their window, skipping any id whose container is live. For each retained run it asks the runtime that
  run's manifest records (docker for `local`, podman for `podman`), and a runtime that does not answer
  holds its own runs for that pass rather than sweeping as though none of their sandboxes were open. An open
  racing a sweep is covered three ways (issue #446): a run at the end of its window opens only with `--pin`,
  whose deadline is written before anything starts; a pin that lands while a directory is being deleted finds
  it already renamed aside and reports it gone rather than pinned; the sweep asks each expired run's runtime once
  more right before it deletes it, and holds one whose sandbox has opened meanwhile; and once the sandbox shows in
  `ps`, the opener checks the run's directory, and if the run is already gone or its directory replaced it
  removes the container at once (on Podman with `--time=0`, since an interactive shell ignores the polite stop)
  and says so rather than leaving you in a shell over an empty mount; after that first check it keeps watching but
  only reports a loss when you exit. That check runs beside the shell, not ahead of it, so in that case the shell
  may already have printed its prompt. It runs at
  every worker boot and then every `PI_SWEEP_INTERVAL_HOURS` while the worker is up (24 by default; set
  `0` for the boot-only behaviour, where a worker that never restarts never sweeps again once its boot sweep is
  done). Three things follow.
  The window is a **floor** rather than a ceiling: a directory dies on the first sweep after its window
  closes, so at both defaults a retained workspace can live up to 48 hours. A restart after you lower
  the retention setting still sweeps what the old one kept. The exception is a machine that runs out of disk: below 15% or 30 GB
  free, whichever is less, it removes kept workspaces before their window closes, the oldest first, never one you pinned or one a question
  is open on ([a machine keeps its own disk free](sizing.md#a-machine-keeps-its-own-disk-free)). And since issue #337 that reaper also removes
  the run's `pi-sandbox-<jobId>-net` network, on the directory's own clock: a network whose id the pass no
  longer finds on disk, with nothing running, no `pi-sandbox-` container attached, and no container of its
  own that has not finished, is disconnected from whatever is left on it and removed. Your shell is held
  three ways: by the retained directory from before the container starts until the window closes, by its own
  container from the moment docker creates it, and by the endpoint list once it is up;
  a network the sweep looked at and would not take is named in the worker log with the reason, while one
  it skipped because the run is still retained or still running is passed over in silence.
  **A large backlog is swept in passes** (issue #978), for example after a long time between restarts. One pass
  stops after about 20 seconds (plus the run it was on and that run's rest) or after 50 removals, and rests after
  each expired run for as long as checking it with the container runtime and deleting it took (at least 0.1 and at
  most 10 seconds). A pass that stopped early is followed a minute after it ends by one that goes on where it
  stopped, in name order, until a pass reaches the end of the folder; a fault that ends a pass (the folder or the
  runtime could not be read) makes the next sweep start from the top. So a backlog takes at least one pass per 50
  runs. Measured on a GitHub runner's Docker: 1000 runs took 20 passes, the first 6.0 seconds; with a minute between
  passes that comes to about twenty minutes (computed from the passes, not measured). A runtime that answers slowly
  gets through fewer runs a pass (about seven at 1.5 seconds an answer). The worker takes its first job after the
  first pass rather than after the whole backlog, and the passes after it run beside your jobs, resting between
  runs. A run that is held (one with a shell open on it, or whose runtime did not answer in time) is passed and
  kept; it is looked at again by the next sweep, at the next boot or `PI_SWEEP_INTERVAL_HOURS` later, not by the
  passes that follow this one. Each pass that did something writes one `sandbox_reaper_pass` line to the worker log:
  how many runs it removed and kept, whether it stopped before the end, how long it took, how much of that was rest,
  and the slowest answer the runtime gave about one run.
  **Beside a job the sweep gives way** (issue #1023). A burst of removals while a job's container is starting can
  stall a container runtime that runs in a VM, and the jobs pay for it. So a pass waits while one of this worker's
  job containers is starting: before it asks the runtime anything, once it has listed what is open, after each run,
  and once more before each removal. That last look is for a container that began starting while the runtime was
  answering about a run: the pass waits for it and then asks the runtime about that run again, so it never deletes
  on an answer that is older than the wait. A pass waits at most 20 seconds in all; once that is used up it goes on,
  and the wait does not count toward the pass's 20 seconds. Nor do the asks that follow a wait: each time a pass
  has waited before a removal it asks the runtime about that run once more, at most 80 times a pass. So a pass
  beside jobs can take longer than its 20 seconds: by up to 20 seconds of waiting, and by one runtime answer for each
  of those asks. One pass took 46 seconds with a runtime that answered in 2 seconds and a container that started
  during each answer. The worst case is a container that starts every time the runtime has answered: one removal
  then took 192 seconds at 2 seconds an answer, which is 81 answers, the 20 seconds of waiting and a rest of 10. The
  worker gives a runtime 5 seconds to answer, so for a run whose runtime it knows that removal takes at most 435
  seconds. A run it cannot tell the runtime of is asked of Docker and of Podman where both are present, 10 seconds
  an ask at most, which comes to 840. While
  a job container is starting or running, a pass makes at most 5 removals (a session network it asked the runtime
  about counts as one) and rests at least 1 second after each. A container that has not shown itself up 120 seconds
  after its run began counts as running from then on, so a start that never reports cannot hold the sweep.

  What that leaves: at most about five runs a minute beside jobs, and fewer on a slow runtime, because the next pass
  starts a minute after the last one ended. Measured on this sweep over a simulated hour:

  | The worker's jobs | Runtime answers in tens of milliseconds | 2 s answers, 1.5 s deletes |
  |---|---|---|
  | none | 44 runs a minute | not measured |
  | one always running | 4.7 | 2.2 |
  | one every 6 seconds (3 s to start, 20 s to run) | 4.3 | 1.3 |
  | a container always starting | 3.5 | 1.8 |

  With a container always starting and a runtime that takes 25 seconds to list what is open, it was 0.5 a minute,
  some 770 runs a day. The host this was built for kept about 640 runs a day, so a worker that is always starting
  containers on a runtime that slow removes little more than it creates. If that is your host, stop keeping
  sandboxes for the runs nobody opens: a local command trigger with `"retainSandbox": false` keeps none
  ([keeping no sandbox](triggers.md#keeping-no-sandbox-for-a-local-command)), which takes the load away where it
  starts.

  The first pass at boot is not slowed, since the worker takes no job until it is over. The passes that follow it to
  finish what the boot found run beside your jobs, and give way like any other. Session networks are swept after the
  runs, so while expired runs keep arriving as fast as a pass beside jobs removes them (some 3,100 to 6,700 a day,
  where the host this was built for makes about 640) their networks wait. A pass that waited says for how long in
  its line
  (`waitedForStartsMs`, which is part of the time the pass took) and how many times it asked the runtime again after
  a wait (`askedAgain`); a pass that ran beside a job says `busy: true`. Only this worker's own job containers
  count, and only from the moment the worker starts the container's network or the container itself: the checks it
  makes before that (the image, the job's user, the egress proxy), a sandbox you open, a canary replay and doctor's
  probes all ask the runtime too, and a pass beside them is not slowed. The four numbers here (20 seconds of waiting
  a pass, 5 removals, a 1 second rest, 120 seconds for a start) are chosen, not yet measured on a slow runtime.
- **The retention window is bounded but not quota'd.** At the default daily cap that is roughly 25
  directories at a time. There is no byte ceiling; `doctor` reports the count.
- **One worker per retention directory.** `PI_SANDBOX_DIR` belongs to one worker, as a Docker daemon does
  (`DES-CONCURRENCY-3`): two workers sweeping one directory each decide on their own window and their own view of
  what is running, and nothing coordinates them. A second worker only leaves alone a `.reap-` directory another
  process that is still running created in the last ten minutes, so it cannot delete a run the first is putting
  back; that is a guard, not support for sharing. (One left by a worker that has since died is cleared at once.)
- **A run the worker cannot delete stays a tombstone.** The usual cause on Linux is files a job left in its clone
  that the worker's account does not own. The rename aside still works (it needs only the retention directory), so
  the run is no longer re-openable and its session network is reclaimed on the next pass, but the disk is still in
  use. Every pass retries the delete and says so in the worker log once a day (`tombstone-stuck`), and `doctor`
  warns about each one older than ten minutes ("the sweep could not remove it; if the worker is running it retries
  each pass"), with the command to remove that one directory as the files' owner. The one kind it never offers to
  remove is a directory holding a PINNED run whose name was taken when it was put back: the sweep puts it back once
  the name is free, so do not remove it.

## Kept sandboxes on a machine's page

The console's `/fleet/host?name=<worker-name>` lists that worker's retained workspaces under **The rest of it**, Kept sandboxes, newest first (up to 32,
with the remainder counted), their venue, deadline and pin. The worker refreshes this inventory at most once a
minute. It is not a live listing of open sandbox shells; `pi-dispatch sandbox --list` on the host answers that.

Local and Podman workspaces offer operators Open in Terminal with the opening command folded below it, and after their
retention window **Pin** (Sandboxes' own) with the `--pin` command folded below it.
OpenShell and OpenShell bind runs explain that their venue has no sandbox shell. Retention off is named; an unpublished or unreadable inventory is never shown as a verified empty list. Each retained workspace contains the run's clone, `prompt.md`
and `event.json`, including issue text; the registry publishes none of that content or its directory path.

An orphan container is separate from a retained workspace. The host page offers **Remove** for each and **Remove all
leftovers**, a person's request the host's own worker carries out: it removes only what its runtimes list in the job
namespace and no running job holds (never a sandbox's `pi-sandbox-` container), asking again before each, with its
venue's command folded below ([Host operations](console.md#host-operations)). A published digest names no container,
so only Remove all reaches it. The console starts no sandbox.

## From the console

Operators can select **Runs → Sandboxes**, or use **Open in Terminal** on a kept run. The console submits no shell command. A checked `pi-dispatch-open://` link opens a helper in your own terminal; it shows the complete command and waits for Enter. Cancel or close the helper to do nothing. The link contains a fixed verb, sandbox ID and host, and to open a shell at most one checked port to publish, never a command, path or credential. The opener reads that port again and refuses a link whose port is not one number, or two as `host:shell`. An opener of an earlier release refuses a link with a port and opens no terminal, so it never opens the shell without the port. Install the opener again from this release to use one.

Configure the host in Fleet with its SSH target, deployment directory and absolute Node/CLI paths. Export the mapping and explicitly install it on your computer (Sandboxes folds this command under **Install the opener**, since no host can install a handler on your computer for you):

```bash
pi-dispatch opener install --config ./approved-sandbox-hosts.json
```

The imported mapping is local authority. A web page cannot enroll a different host or replace its SSH target. Re-export and explicitly import after changing a mapping. Installation is per user on macOS, Linux and Windows; Linux needs a supported terminal launcher. Missing integration refuses and names the copy-command route.

Linux URL delivery is measured with GNOME/GIO's desktop dispatcher (`gio`, provided by `libglib2.0-bin`) and a real X11 terminal. The generic fallback in `xdg-utils` 1.1.3 does not parse standard quoted desktop-entry commands, including executable paths with spaces. Use a compliant desktop dispatcher such as GIO, or copy the command on that setup.

The copy command always remains available ("Or on the host"), and is the route on phones. Selectable command text also works with JavaScript disabled; console writes require JavaScript and still pass through preview, confirmation and audit. Viewers receive no Sandboxes tab, shell list or terminal commands.

An SSH command uses the configured absolute Node/CLI paths, a TTY and explicit `--deployment` loading. The deployment file must be owned by the account or root, have trusted parent directories and be readable exactly as the service loader reads it. Contradictory ambient runtime/capability settings refuse. If Docker or Podman is outside the SSH login's standard tool directories, set an absolute-directory `PATH` in the trusted deployment `.env`, as the worker service requires. The sandbox is re-executed in a clean environment so an SSH shell's `PI_EGRESS=0` cannot override an omitted deployment setting. That environment holds the deployment's sandbox, runtime and Valkey settings and, for `--new` alone, the settings a preparation reads ([below](#prepare-without-a-run)). Opening, attaching and `--list` neither read nor compare those. The command runs in the deployment folder, so a relative path there names the file the worker service reads. It holds no forge credential and no provider key. Ordinary CLI invocations without `--deployment` still read their own environment.

## Prepare without a run

```bash
pi-dispatch sandbox --new acme/web --ref main --as 0
pi-dispatch sandbox --new acme/web --ref pr:42 --as 0 --pin
```

`--as` selects the trigger's zero-based file index. The console supplies a labelled selector. Preparation uses its image, the size its jobs get ([its own](triggers.md#its-own-job-size), else its project's) and venue, plus that host's effective egress posture. Branches, tags, commit IDs and pull-request heads served by the repository are admitted. No agent reads the prepared tree. Local jobs targeting the kept-workspace root, its descendants or aliases refuse before taking a host slot, and the local preparer checks again before reading Git.

The host clones using hardened git and a host-only credential, requests contents-read access on the GitHub App path, then discards the credential and askpass helper. Other authentication sources retain their documented forge limitations. No container starts, no provider is called and no job or dollar reserve is taken. The console confirms a bounded request to the selected worker through a dedicated control queue, separate from paid job queues.

With `--deployment <folder>`, `--new` reads these settings from that deployment, as its worker does: `PI_WORKER_NAME`, `PI_TRIGGERS_FILE`, `PI_PROJECTS_FILE`, `PI_SCOPED_LIMITS_FILE`, `PI_JOB_IMAGE`, `PI_JOB_MEMORY`, `PI_JOB_CPUS`, `PI_BACKENDS`, `PI_BACKEND_FLOOR`, `PI_EGRESS`, `PI_EGRESS_PROXY`, `PI_SANDBOX_RETENTION_HOURS`, `PI_SANDBOX_PIN_DAYS`, `PI_SANDBOX_DIR` and `PI_JOBS_DIR`, with the runtime and Valkey settings above. So it gets the image and size a job of that trigger would get, and its plan is the one the console previews for that host. It reads them from the deployment's `.env` only, so a setting the worker service gets from its unit or an `--env-setup` script is not seen: keep these in the `.env`. A shell value for one of them that the `.env` does not set, or sets otherwise, refuses by name before preparing, and so does a `.env` line for one that the service's loader reads differently (such as `$HOME/...`). Where the deployment sets no `PI_JOBS_DIR` or `PI_SANDBOX_DIR`, their defaults come from the launching account's temp folder. It loads no forge credential from the deployment. A GitHub trigger clones with the account's own `gh` login, whatever `GITHUB_AUTH_SOURCE` the deployment sets, so the token is not narrowed to contents-read; `gh` must be logged in and on the deployment's `PATH` (or the login's, when the deployment sets none). A GitLab, Forgejo or Azure trigger cannot be prepared this way: it refuses as `sandbox-forge-unconfigured`, as it does on any host whose worker lacks that forge's settings. Prepare it from the console, where the worker clones with its own credential.

Preparation requires `PI_JOBS_DIR` and `PI_SANDBOX_DIR` on the same filesystem so the completed tree publishes atomically. A mismatch refuses before minting a credential or cloning. A crashed request is reconciled by its stable ID; abandoned standalone CLI staging follows the existing worker boot orphan sweep.

The result has an `sb-` ID and opens with `pi-dispatch sandbox <id>`. It follows the same retention, pin and sweep rules as a run's kept workspace. Optional `--pin` is persisted before reporting ready; the UI labels use the owning host's configured durations. A prepared workspace records egress posture and proxy; current proxy destination rules still apply when opened. Incompatible host policy changes require preparing again.

## Open shells and End

The CLI starts a private detached monitor. Its short-lived Valkey lease publishes host, sandbox ID, terminal-reported account and opening time, with no terminal input or idle-time claim. It continues after detaching from the shell. The console reads those leases and never asks a container runtime.

**End** is previewed, confirmed and audited. It requests the exact session incarnation and immutable container ID; a late request cannot stop a later shell reusing the same name. The monitor confirms disappearance before acknowledging success. End keeps the workspace and uses the existing guarded network cleanup. A timeout or failed stop is reported as uncertain or refused, never silently successful.

Return with `pi-dispatch sandbox <id> --attach`. A shell opened before tracking was installed names the raw Docker/Podman attach remedy. Missing or expired tracking does not prove a container disappeared. Kept inventories show their publication time and distinguish offline, stale, incomplete and unreadable hosts from hosts reporting no workspace.

The optional [browser gateway](sandbox-gateway.md), adopted in #754, attaches to an already-open shell through a separate hostname and process. It is off until enrolled and started by hand, on the host: it needs its own HTTPS address, and its enrollment names the addresses the console takes a sign-in from, so the console offers no switch for it ([why](sandbox-gateway.md#enable-it-by-hand)). Its maintained-library workspace offers up to four terminal tabs and split panes. A driver can opt into up to three read-only watchers, each with their own operator authorization. The run's Workspace row links to these existing shells or to a reviewed fresh preparation. The native opener and sandbox preparation install no gateway or browser transport; Open in Terminal and copyable commands remain supported independently.
