# Running on more than one machine

Two Mac minis, one queue, one budget, one panel. Sandboxes run on whichever host has capacity, and the
work that can only happen on one machine goes to that machine.

This is a deployment shape. Local triggers can additionally select their worker with `run.worker`. Most of the
queue, the spend caps and the kill switch have been shared since the beginning. What this page is about
is the parts that quietly assumed one host, and what each of them now does instead.

## Turn it on

Give every worker a name, in that host's `.env`:

```bash
PI_WORKER_NAME=mini1
```

That is the whole switch. **Declaring a name is how you declare a fleet**, and it is deliberately not
inferred from "a second host appeared": which queue a job goes to is a routing decision, and a routing
decision must not flip underneath a deployment that is already running.

A worker without a declared name still has an identity (its hostname, lowercased and reduced to
`[A-Za-z0-9._-]`), still publishes itself, and still shows up in `doctor` and the panel. What it does
not do is route. `pi-dispatch doctor` warns when it can see peers and nobody has declared a name,
because in that state the routing that makes a fleet safe is simply off.

Point every host at the same Valkey, and give each one its own `PI_LOGS_DIR`, `PI_JOBS_DIR` and
`PI_SANDBOX_DIR` unless you have read the sharing section below. Set `PI_LOGS_DIR` explicitly on a fleet
rather than leaving it defaulted: the default is `~/.pi-dispatch/logs`, and whether that is per host or
shared depends on whether the home directory is, which is not a decision you want made by your mount
table. See trap 4 below.

## What is shared, and how

### Shared because it always was

The queue itself. The day, week and month spend windows and the daily token counter, which are atomic
increments on one key. The pause kill switch. The scheduler stall counters, one key per scheduler. Job deduplication and the
semantic window. Everything the `wait:` keyspace holds for `run.waitFor`: the hold clock, the per-job
check and fault counts, the supersede lease, and the panel's held-jobs list.

Pause windows are shared correctly too, and for a reason worth knowing: every window carries an explicit
`tz`, so `22:00` means one instant everywhere. Cron patterns do not, which is the next section.

### Shared because the fleet coordinates

Each worker publishes one small row about itself, refreshed every fifteen seconds and expiring after
ninety: its name, version, the image it runs, that image's digest, its timezone, its live concurrency,
a fingerprint of the cron triggers it can see, a fingerprint of its dollar caps, and the names of the secret
and wait profiles it declares.
Nothing in that row is an instruction to anybody. It is how a host is *seen*.

Profile **names** only, never the resolver paths or check scripts behind them. A path is operator topology
everywhere and carries the account name on Windows, and a reader only ever needs to know which host, not
what it runs to get there.

Four things read it. `doctor` and the panel, to tell you what your fleet looks like. The cron reconcile,
to refuse to act while hosts disagree. The pause switch and the panel, to find every queue. And the
receiver, to decide which queue a forge delivery belongs on.

The pause switch does not trust it alone. A registry row is a lease that expires ninety seconds after a
host stops writing, while that host's queue, and its paused flag, are permanent. So `pause`, `resume` and
`status` also enumerate the queues that *exist* from the queue keyspace itself, and act on the union. That
is what stops a resume from silently leaving a queue paused forever because its host happened to be down
when you ran it.

`pi-dispatch cancel <jobId>` spans the same union to *find* the job, because a host-affine job sits on
`pi-jobs@<name>` rather than the shared queue. Stopping an *active* job is then a request to whichever
worker owns it (a `cancel:req:` key that worker polls and acknowledges by name), since a running job's
abort can only be raised inside the process that holds its lock. No acknowledgment within the window is
reported as exactly that: the job may be on a host that is down, or on a worker predating the verb, and
nothing was changed. If Valkey goes away or stops answering once the request is written, the verb ends within
seconds and says what became of the request: taken back, so nothing was changed unless its worker read it in
that moment; already gone, when it reads the acknowledgment and says the cancel was taken if a worker took it; or
not answered, so it may stand until the time it expires on its own (60 seconds after it was written), in which
case a worker that reads it before then still stops the job. A job state it could not read is said as that. A
command Valkey refused, such as a `DEL` its access rules withhold, is named with Valkey's own answer.

Before any request is written, every command the verb sends has the same bound of 5 seconds, and so does each queue's
lookup as a whole, so a Valkey that is connected and stops answering (a `kill -STOP`, a network partition) ends it
there too. Looking for the job changes nothing about it (each queue writes its own small meta row as it connects, as
every BullMQ client does), so it says nothing was changed and to run it again once Valkey answers. A Valkey it never
reached at all, such as an address a firewall drops, is said as one it could not reach, with the question whether it
is running. Whether the job is held on a wait condition is read before anything is sent, and a read that fails stops
the verb with nothing changed, because a held job removed as a plain one would leave its hold behind on the panel.
Once it has sent the removal of a queued job, or the delete of a held job's hold, and got no answer, it cannot know
whether Valkey made the change, since a Valkey that stopped answering runs what it already received when it wakes. So
it says the job, or the hold, may or may not be gone, and that `pi-dispatch cancel <jobId>` run again once Valkey
answers removes the job if it is still queued and says so if it is gone. A job's state it could not read before
sending anything is said as that, with nothing changed.

### One machine's fault does not stop the others

When runs stop for something that only one machine has, such as its network, its jobs wait and the other machines take what they can
([how](reasons.md#what-happens-when-several-runs-stop-for-one-fault), #1580). The fault is kept in Valkey, so every worker knows it, and only one job tries
at a time across the whole fleet. For a fault of one machine, that machine does the trying. If it does not look for a day, nothing
waits for it any more.

`PI_FAULT_RUNS`, `PI_FAULT_FIRST_TRY_MINUTES` and `PI_FAULT_TRY_EVERY_MINUTES` are read from each machine's own `.env`. Set them the same everywhere. A worker
from before this holds nothing, and takes a waiting job as any other, so upgrade every machine.

### Not shared, on purpose

A job's raw log (`PI_CAPTURE_JOB_LOGS`) stays on the host that wrote it. It holds everything the container
printed, with no structure to clean it by, and mirroring it would move that off the machine the operator
chose to keep it on.

`/dispatch logs <id>` for a job that ran elsewhere now says so by name, rather than reporting no captured
log as though none had been taken. The bytes are on that machine and this panel deliberately cannot reach
them. The console's page of an ended run is the same ([the raw log](console.md#the-raw-log)): an operator reads the end of a
log the console's own machine captured, and a run of another host names that host.

**The live transcript is shared, and that is a choice you can undo.** Since #643 each worker publishes a
running job's transcript (what the agent said, the tools it called, and what they returned) to Valkey,
so the console's run page and the panel's live tail (`l`) show a run on any host while it runs. It is not
the raw log: the worker reads pi's own transcript file, takes out the job's secrets and known token
shapes, keeps at most 2,000 entries per job, and Valkey removes it 24 hours after the run ends (7 days if
the worker died mid-run). It still holds issue text and tool output, so anyone who can read your Valkey
can read it; on the console only the operator role sees it. Set `PI_LIVE_TRANSCRIPTS=0` on every worker to
keep transcripts on their host, as before. What is and is not redacted is in
[`SECURITY.md`](../SECURITY.md). When a run has no transcript in Valkey, the panel falls back to this
host's raw log, or says which host ran it.

**Checkpoints stay on the machine that took them.** A trigger with `"recover": true` has its running jobs
checkpointed into that host's own store, and a lost run's recovery is sent to that host's queue
(`pi-jobs@<name>`). That needs `PI_WORKER_NAME` on every machine: without names, a recovery goes to the shared queue,
and a machine without the checkpoint refuses it (`recovery-checkpoint-absent`); doctor warns when a trigger sets
`recover` on an unnamed worker with peers. A recovery not taken within six hours is checked against the host
registry: while its machine still reports in (or the queue is paused) the wait is extended, up to seven days; once
the machine is gone it is taken off the queue by any worker and reported as `recovery-host-lost`. Continuing a
run on another machine is not supported yet; see [`durable-runs.md`](durable-runs.md).

**The run history is merged.** Each worker writes its record to its own disk as it always has, and also
mirrors it into Valkey, so every panel lists the whole deployment's runs and labels each one with the host
that produced it. The files stay the record; the mirror is a view of them, and it is never allowed to
outlive them: its retention is the shorter of your `PI_LOG_RETENTION_DAYS` and ninety-two days, so it can
never show a run whose file has already been reaped.

The mirror also holds at most `PI_RUN_MIRROR_MAX_RUNS` runs (5,000 unless set, 1,000 to 20,000). Every worker trims
the one shared index to its own setting, so in a fleet the lowest one wins, and a worker from before this setting
trims at 5,000: set the same value on every host. Each trim is recorded, so `pi-dispatch capacity` and doctor read the
time before it as missing history, never as idle time. The panel and the console read the setting from the
deployment's `.env` too, so their runs lists reach as far back as the mirror does.

If Valkey is unreachable the panel shows this host's runs and says `RUNS · this host only` rather than
quietly presenting a third of your deployment as all of it. A worker below the version floor mirrors
nothing, so its runs are visible only on its own panel.

Local folders. That is the whole point of routing.

The boot reaper, which clears stray containers by name against the *local* docker daemon. Two hosts never
touch each other's containers, and that is what makes many hosts safe while two workers sharing one
daemon remains forbidden.

## Where work runs

A job that can only run on one machine is **enqueued to that machine's queue** (`pi-jobs@<name>`), by
whoever enqueues it. Everything else stays on the shared queue and any host can take it.

| Work | Goes to | Because |
|---|---|---|
| A cron trigger's job | its named `run.worker`, or otherwise the host whose filesystem has its `run.folder` | an explicit destination takes precedence over folder-based placement |
| A forge event's local command | the named `run.worker` | the receiver cannot judge another machine's local folder |
| A chained child | the host that ran its parent | it continues that working tree |
| `pi-dispatch run <folder>` | the host you ran the command on | it checked that folder against its own disk |
| `pi-dispatch run --trigger <id>` | the host you ran the command on, which must own a named `run.worker` and have the trigger's `run.folder` | a different named owner is refused; this command does not dispatch remotely |
| Fire now on a schedule another machine serves, from the console | that machine's own queue, asked of its worker as a [host request](#host-requests) | the console's row of it is checked against that machine's file before anything is queued, and its folder there |
| `/dispatch run` from the panel | the host the panel is running beside | its `PI_DISPATCH_RUN_ROOTS` resolved the folder |
| A forge delivery producing a forge job | the shared queue | its workspace is a fresh clone, so any host can build it |
| A forge delivery binding a secret or wait profile | a host that declares that profile | the resolver or check script is on one machine's disk |
| A forge delivery naming a venue or labels (`run.backend`, `run.requires`) | a host that runs the venue and holds the labels | only that machine can run it ([which machine runs it](triggers.md#which-machine-runs-it)) |
| A follow-up, a roadmap drive's start or a review | where a delivery of the same trigger goes, chosen once | a second machine could run and pay for the same job again |

For both `pi-dispatch run` forms, which host queue is "this host's" follows the deployment: `PI_WORKER_NAME` comes from your shell, or else from the deployment `.env` in the folder you run the command from. The command refuses when the shell and the `.env` disagree, or when the `.env` cannot be read and the shell does not set it.

### A local command woken by forge events

An event-started local command requires `run.worker`, matching its worker's `PI_WORKER_NAME`. The receiver stores a
durable signal for that destination, and the named worker publishes it to its queue. This route never falls back
to the shared queue or to a worker whose similarly spelled folder happens to exist. An unavailable destination leaves
work pending. Keep the reviewed trigger definition on that worker too; it revalidates the definition before execution.

When a cron trigger and an event trigger share the command and folder, set the same `run.worker` on both. The
worker's folder mutex prevents overlap, including different spellings that resolve to the same folder. Coalescing
remains per event trigger, so separate triggers can produce sequential runs. Existing cron entries that omit
`run.worker` retain folder-based placement and the fleet's existing conflict checks.

After every attempted local container, the worker checks the container runtime before releasing the folder. A
runtime command exiting does not prove that its container stopped. If that check fails or cannot confirm the
container is gone, the worker logs `local_workspace_exit_unconfirmed` and keeps the folder blocked, including its
aliases. A failed stop or a lingering sandbox keeps the same block. The runtime must positively confirm that the
container is gone before another local job can use the folder, even when memory and CPU budgets are off.

Use one worker process per container daemon as before. Identical absolute paths on separate machines do not prove
shared storage, and this feature does not discover that two remote mount paths refer to the same files.

### A forge delivery that needs one particular machine

Most forge deliveries can run anywhere: the workspace is a fresh clone. Four trigger fields break that.
`run.secretsProfile` names a resolver on one host's disk, and a `run.waitFor` condition names a check
script on one host's disk. `run.backend` names a venue, which a host runs when its `PI_BACKENDS` lists it, and
`run.requires` names labels a host must hold ([which machine runs it](triggers.md#which-machine-runs-it)). Before, whichever worker happened to pop the delivery decided whether it ran,
permanently and invisibly, and the refusal read like a configuration error rather than a placement one.

The receiver now reads the registry and enqueues such a delivery onto a host that has all of it, and among those onto the one
that holds the sign-in to an MCP server the job names.
It **abstains** in four cases, and every one of them lands on exactly what happened before:

- the delivery binds none of these fields, which is nearly all of them
- **every** live host has it, so the shared queue is better: it load-balances, and this is the shape
  the docs recommend
- **no** host has it, so routing cannot help and the existing pre-spend refusal is the honest answer
- no capable host has a queue of its own, or the registry could not be read

While a live worker of an earlier release is in the fleet, a venue is left out of this: such a worker does not say which
venues it runs, and it may well run the one a job names. Labels are judged all the same. So upgrade every worker before the
receiver and the console.

A host has to be *beating* to attract routed work, not merely unexpired. The ninety second TTL answers
"has this host definitely gone" and is deliberately six missed beats so a blip cannot evict a working host
from the panel. Routing needs the opposite: a job sent to a stopped host's queue waits there for it to come
back, so a host stops attracting work after three missed beats, long before its row expires. The machine's page says it
in one sentence, under **Who takes its jobs**.

**Why routing at enqueue rather than a check at pickup.** The obvious alternative is to let any host take
the job and put it back if it cannot serve it. That does not work here. BullMQ promotes a delayed job on
each worker's own clock, and the first worker to ask takes it, so the host whose clock runs fastest wins
every attempt. If the host that *cannot* serve the job is the fast one, the job never reaches the one
that can, and adding randomness does not help: it changes when the attempt happens, not who wins it.

A cron trigger whose folder is on another machine is **unserved** here: this worker logs it, does not
install a scheduler for it, and boots and drains everything else. Before, a single missing folder
refused the whole worker, taking every unrelated trigger down with it.

## Add a machine

Press **Make the line** on **Fleet > Add a machine** ([the page](console.md#add-a-machine)), and paste it in a terminal on the new machine:

```bash
curl -fsSL https://github.com/edgehero/pi-dispatch/releases/download/v<release>/install.sh | sh -s -- 10.0.0.5 K7QX-9M2D-4TFA
```

It needs Linux or a Mac with Docker or Podman, `curl`, and a network on which it reaches Valkey's machine. On Windows, use WSL 2 with Docker Desktop, or do it [by hand](#add-a-machine-by-hand).
It asks nothing, needs no root and opens no console there. In this order it

1. looks whether Docker or Podman answers, before it uses anything of the line;
2. makes one folder, `~/pi-dispatch` (`PI_DISPATCH_HOME` names another), and installs the release that your console runs. Where there is no Node.js 22.19 or newer it
   puts one in that folder, held to a checksum that is in the script, and leaves yours alone;
3. gets the settings with the code: the triggers file, the projects, the limits and pause windows, the model and the caps, and a password of its own. It gets no key, no
   label and no path of the other machine;
4. fetches the job image, starts the network proxy and installs the worker as a service, and says once it reports.

**When something is missing it says what, and takes away what it made.** Where pi-dispatch starts and ends again it prints the last lines of its log, which say why. A job that began meanwhile it names, with the command that ends it, since another worker of yours can have begun it. Run the same line again after a refusal that came before the code was used: no Docker, no way to the other
machine, or a folder that is there already. After that, make a new line. The script is a file of the release, with its SHA-256 in the release's notes. **Read the script
first** opens it.

**The code works once, for an hour.** Used, too old and wrong get the same answer. The line holds no password: half of the code opens one encrypted box in
Valkey for one read, and the other half, which never leaves the two machines, decrypts it. No more than five lines wait at once, and an unused one is taken back on the page. Only a
person can make one, never an agent, a tool or the Assistant.

**The machine takes its own name**, with a number behind it where another live machine has that name. `--name <name>` at the end of the line picks one. One that was here before and comes back gets its name
again, and its labels from you.

**Then the page asks what it may use.** A sign-in of its own on one of your plans, or a key or git account that Valkey's machine sends it,
[sealed to its key](#a-secret-per-host-sealed-to-its-key). Until it has one it takes only work that needs no model. GitHub's `gh` login is a person's whole account, so it
is not sent.

A line can be made on the machine that has Valkey, in a console started with `--host-setup`, where `pi-dispatch up` or `service install` started that Valkey. Elsewhere, and on a
Valkey that lets nobody add users, the page says so and has the steps by hand.

**A machine is not kept the same after that.** When its triggers file, projects or limits differ from the others, the page of its steps says it, with
what fixes it.

### Take a machine off

**Take it off** on Add a machine, or **Take it off now** in the machine's [Settings](console.md#a-machines-settings), ends its password at once: it is out, also in the middle of a job, and
no other machine notices. Use it for a line that somebody else used, or a machine you lost. To let it finish its jobs first,
[retire it](#rename-or-retire-a-machine): its password ends with that. pi-dispatch stays installed on it. To take it away there, or to let that
machine join again with a new line, run `npx pi-dispatch service uninstall` in its folder and then remove the folder.

A machine that joined before 5.9.1 or by hand uses the password that all share. **Give it its own** in its Settings makes one, sends it sealed and tries it there before
anything is written. The machine starts again with it once its jobs are done. When every other machine has one, [the shared one can end](secrets.md#end-the-shared-password).

### Add a machine by hand

**Do it by hand** on the same page takes you through it and watches for the new machine:

1. **Valkey gets an address the new machine can reach** ([below](#let-another-machine-reach-valkey)).
2. **You type one step on the new machine**, which has nothing of pi-dispatch yet. The page prints it with the release this console runs. It
   makes a folder, installs the package and writes a `.env`, in which you then set the name, the address and the password. The page never
   shows the password: it says which file holds it. Write it between single quotes, `VALKEY_PASSWORD='...'`: bare, one with a `#` is cut short. One that
   has a single quote in it goes between double quotes, and may then not have `$`, a backquote, a double quote or a backslash in it.
3. **It joins with its first beat**, within about 15 seconds of its worker's start. A worker that Valkey refuses, or that cannot reach it, writes
   nothing the console can see, so the page says what to look at on the machine itself. In a terminal there, in that folder, run
   `npx pi-dispatch doctor`. It asks Valkey with the address and the password of the folder's `.env`, as the worker's service does. An address
   your shell sets instead gets no password from that file, and neither does one in a file another account can change ([secrets.md](secrets.md)).
4. **The page then compares it with the others**: release, job image, clock, triggers file, projects, caps and model keys, with what fixes a
   difference. While its clock or its triggers file differs, no schedule is added or changed.

Give each machine a name of its own. Two workers with one name are one machine to the fleet, and nothing here can tell them apart.

## Let another machine reach Valkey

The Valkey that `pi-dispatch up` or `service install` started listens on 127.0.0.1 alone. A console on that machine, started with
`--host-setup`, can add one address of the machine on a private network (`PI_VALKEY_LISTEN`), and take it off again. Valkey starts again for it,
which takes a few seconds, and keeps its queue. It has to have a good password (16 characters or more). If `VALKEY_PASSWORD` is gone from `.env` or no good one
the next time Valkey is started, it listens on 127.0.0.1 alone, and `pi-dispatch up` says why.
You find it on Add a machine, which asks it the first time, and on that machine's [Settings](console.md#a-machines-settings), under Valkey's address.

Whoever reaches that address with the password can read every job, start jobs that cost money and change the fleet, and nothing on the way is
encrypted: this Valkey speaks no TLS. One of your own at a `rediss://` or `valkeys://` address does. Use a network you trust, or a VPN. Give the machine a fixed address: Valkey does not start on one that is gone. A Valkey that docker
compose runs is not changed from here: change its `ports` line.

If the change is cut short (a power cut, a killed console), the console's next start on that machine finishes it, or puts the old address back. So does
`pi-dispatch up`, and without either:

```bash
pi-dispatch setup-host --finish
```

On the other machine, set `VALKEY_URL=redis://<address>:6379` (the port Valkey listens on, where yours is another) and the same `VALKEY_PASSWORD` ([by hand](#add-a-machine-by-hand)); the line of [Add a machine](#add-a-machine) does it for you.

## A machine that does not answer

A minute after a machine's last beat its page says so, and System, Home and each task that waits for it do too: since when, and what becomes of what was on it.

| What was on it | What becomes of it |
|---|---|
| A run with [a checkpoint](durable-runs.md) | It goes on by itself on that machine once it is back, from where it was kept. No other machine can: the checkpoint is there. After 6 hours it ends as `recovery-host-lost` |
| A run without one | It ends as failed about a minute after, or once another machine has a free slot: what already cost money never starts twice by itself. Its task says so, for a day after the machine is back too, with **Try again**, on any machine that can run it |
| A job in line for that machine alone | It waits |
| A job in line for any machine | Another one takes it |

- **What to try** stands on the machine's page: the command that starts its worker again, and behind **2 more things to try** that it is on and what its worker says. The page reads it anew by itself. **It is gone for good** opens [Retire](#rename-or-retire-a-machine).
- **Start again on another machine**, on the task or on the machine's page and only while another machine answers, takes a waiting run out of that line and begins it from the start. What was kept is not used, it costs money again, and
  its preview says how much at most. A machine that is only cut off from Valkey may still be at work on it: that is paid too, until it reaches Valkey again. Then it stops
  that run by itself, as one you cancelled.
- **Move** on the machine's page gives what is in line for that machine alone to the others, also only while another machine answers and could be given one of them. Its preview says which jobs go and which only that machine
  may run. A run with a checkpoint stays.
- **Its slots are not counted** on System while it is away.
- **Once it is back** its page says for a day how long it was away, what goes on and how much work is done again. A run that went on says on its own page that it was cut short, and what was paid
  before and after. Where Valkey itself was away no machine was heard from: then only a machine that lost a run says something, and that it may have been Valkey.
- **After 10 minutes another machine can send you a message**, and one when it is back ([`PI_ON_NEEDS_PERSON`](notifications.md#pi_on_needs_person-when-something-waits-for-you), the event `machine`).
  Only where work waits for it, and never with one machine. You hear that it is back only where you heard that it was away.
- **A machine with nothing on it** stops being a problem on Home and System after a day. Its own page still says it.
- **A worker you stopped by hand** does not answer either, and is said to be away as well.

A machine is remembered for 30 days after its last beat. A worker from before 5.9.1 leaves no such record, so nothing is said of it.

## Rename or retire a machine

Both are asked in the console and done by the machine's own worker (issue #1361). Only a signed-in person can ask. Both are refused on the
machine that holds Valkey, and while something still belongs to the machine: a job in line or a lost job that waits for it, an
always-on automation, a finished run's workspace that is still kept, a run that can recover, a signed-in plan, an MCP server whose `signIn` in `mcp.json` names it
(the sign-in belongs to the name, so give the entry another machine and sign in there), or a question or approval that waits there. The
refusal names each with what settles it. A job in line that only this machine may run (a local event's, one whose venue, labels or secrets no other
live machine has) is named too: cancel it, or change what it asks for. Neither starts while a fleet upgrade is open.
Both stand on one page of the machine, **Rename or retire it** on its [Settings](console.md#a-machines-settings). It lists what is still bound to the
machine and where each is settled ([the page](console.md#retire-or-rename-a-machine)).

**A finished run's workspace holds its machine until it goes**, 24 hours after the run as shipped, so a busy machine always has some. The page names each with its
time. To have them go sooner, lower `PI_SANDBOX_RETENTION_HOURS` in that machine's [Settings](console.md#a-machines-settings) and restart its worker: as it starts it
removes all that are past the new hours, runs that ended before included, and with 0 every one. A [pinned one](sandbox.md#keeping-one-longer) stays until its pin is over, and one that is open in a
terminal until it is closed. The restart closes a sandbox that waits for an answer: its question stays open, and holds the machine until it is answered.

**A rename** writes the new name into the machine's `.env`, restarts its worker, and moves its queue, with its pause, to the new name. The name must be free: where
another machine turns out to have it when the worker first starts, the old name is put back and the worker goes on under that. After that first start the
rename only goes forward. If the machine loses its power then, Valkey may hold its old connection for some minutes, and the worker takes no job until that is gone.
`pi-dispatch doctor` says what it waits for and which command ends it.
Automations that name the machine in its own triggers file, or in that of the console's own machine, are said in the preview and not changed: give them the new name yourself. The
page of the old name says which name the machine has now, also after another rename, and no longer once another machine takes the name. Runs it
did before keep the old name, and the files they kept can then only be opened on that machine. Files it keeps of what [a task was given](work.md#give-a-task-something) go with it. What the machine last saw of the files that
[a project's answers](knowledge.md) rest on goes with it. A [view](project-views.md) narrowed to the machine keeps the name it was given, as those runs do. A backup made before counts as another
machine's: restoring it leaves the seal key and the list of images out.

**A machine with no name** (`PI_WORKER_NAME` is not set) cannot be renamed. A console on that machine, started with `--host-setup`, can first
give it the name it already goes by.

**A retirement** lets the worker finish its jobs, moves the ones in line to the machines that can run them if you say so, and removes the worker's
service, its egress proxy, its metrics timer and its queue with the failed jobs on it (the preview counts them). An automation that is on and names the machine
(`run.worker`) refuses it: switch it off, or change its machine on its page first. It never ends a job: past your deadline it is called off, and the worker takes
work again. So it is where a job came in line meanwhile that you did not say to move. Of a delivery whose job ended there only the id
goes along, so the same delivery sent again starts nothing for as long as finished jobs are kept. It leaves the
receiver, the console, the deployment folder, images and logs. It never touches Valkey. It cannot be taken back.

**If either stops half way** (a power cut), the worker goes on by itself at its next start. If its worker is gone already, run this in
the deployment folder on that machine:

```bash
pi-dispatch machine finish
```

**A machine that is gone** cannot be asked. Once its worker has not reported for 90 seconds, the console retires its name without it, from **Retire it** on its page. The runs
it had begun are given up and named: look at what they did before you start them again. Do not do this for a machine that is only
switched off, since it comes back under its old name. If it reports again while you do it, it stops there and keeps its queue. A console on Valkey's own machine refuses
this for that machine. A console elsewhere cannot know which machine holds Valkey, so its preview gives Valkey's address: do not go on if that is the machine.

### A machine that keeps a login

A [subscription login](subscription-auth.md#several-logins-of-one-provider) lives on one machine: its sign-in, the count of
its [included credit](subscription-auth.md#the-credit-that-comes-with-a-plan) and that credit's key. Neither a rename nor a retirement takes them along, so both are refused while one is
there. The preview and the page name each login, what uses it, and what is left and set aside of its credit. Choose another login for that work, then sign the login out and
[remove it](subscription-auth.md#changing-the-logins-of-a-machine). Afterwards add it, with the same id, under the new name or on another machine, and sign in there. Its credit is closed
until you set it up again, and then goes on from what was counted before, never from zero. Where a machine that is gone kept a login, the preview says which work still chose it: a job
that needs it waits about ten minutes and ends with that reason. It goes to no other login and to no key.

## Two bounds that used to multiply

`PI_CONCURRENCY` bounds a **machine**, and it still does. A worker that drains two queues runs two BullMQ
workers, whose limits are per worker, so the total is capped again inside the worker itself. The excess
waits rather than being refused.

`PI_WAIT_CHECK_SLOTS` and a `scoped-limits.json` row's `concurrent` are now **fleet-wide** once a name is
declared. They were per process, which meant four hosts with a limit of one ran four things at once, and
you would not have been told: the only symptom either bound has is a denial, and multiplication produces
fewer denials per host, so scaling out made the signal quieter while the load grew.

A forge-qualified row such as `forgejo:acme/web` is one limit across the fleet, and that holds even if two hosts
point `FORGEJO_URL` at two different Forgejo instances: the scope names the forge kind, not the instance. Keep one
instance per forge kind across hosts that share a Valkey.

Upgrade every host before you write a forge-qualified scope. In `scoped-limits.json` a qualified row makes the file
version 2, which an older worker refuses loudly (at boot, or by keeping its last good file on a live edit and logging why). In `pause-windows.json` it does not: that file
carries a `version` only when a window uses a field or a value an older worker would misread (issue #761), and a
worker old enough not to know prefixes also ignores `version`, so it reads a qualified window as a name no job has and
pauses nothing, without saying so.

`projects.json` is per host too. Each host decides which project a job belongs to from its own copy and writes that
id into the run record, so give every host the same file, or one repo is recorded under two projects depending on
which host ran it. Each host publishes a fingerprint of its projects (ids and member hashes, never a name), and
`pi-dispatch doctor` names a host whose projects differ. See [`docs/projects.md`](projects.md).

If you were relying on that accidental multiplication, raise the knob deliberately. The published
arithmetic in [`docs/wait-for.md`](wait-for.md) is now what it says: about one check every ten seconds
for the whole deployment, not per host.

## The host budget

How to choose sizes and read what doctor says about them, with a worked example, is in [sizing jobs](sizing.md).

`PI_CONCURRENCY` counts jobs, and a count cannot tell a 20g job from a 2g one. So each worker also keeps a
**budget** of memory and CPU for its jobs, and starts a job only when its size (its project's `memory` and `cpus`,
see [job sizes](scoped-limits.md#job-sizes-version-3), or [its trigger's own](triggers.md#its-own-job-size)) fits beside the sizes of the jobs already running on that
machine, in both memory and CPU. `PI_CONCURRENCY` still caps the number of jobs, counted in the same budget, so the
room kept for a waiting job includes a job slot; whichever is reached first applies, and `pi-dispatch doctor` says
which. A job that does not fit yet waits and starts once room frees.

A job's `cpus` count as CPU set aside for it, although the runtime only uses them as a weight (a busy job may use idle
cores beyond them). So a job's `cpus` must fit in the CPU budget beside what already runs, even on an idle machine.

| Setting | Default | What it does |
|---|---|---|
| `PI_HOST_MEMORY_BUDGET` | `auto` | The memory this machine's jobs may hold together: `auto`, an amount (`64g`, `49152m`), or `off`. |
| `PI_HOST_CPU_BUDGET` | `auto` | The CPUs they may hold together: `auto`, a number (`12`, `3.5`), or `off`. |
| `PI_HOST_RESERVE_MEMORY` | `auto` | What `auto` leaves for the machine itself: 10% of its memory, at least 1g and at most 4g. |
| `PI_HOST_RESERVE_CPUS` | `auto` | The same for CPUs: 1 when the machine has 4 or more, else 0. |

`auto` reads the container runtime's own numbers (`docker info`, `podman info`; on Docker Desktop that is the VM's),
the smaller of the two when a worker runs both venues, and on rootless Podman also the limits set on the account's
systemd user service (`memory.max`, `cpu.max`). It takes the reserve off, and never goes below one job of the default
size (`PI_JOB_MEMORY`, `PI_JOB_CPUS`). An amount is the budget itself: the reserve is not taken from it. A value
below one default job, or one that does not parse, stops the worker at boot with the reason. The four settings are
read from `.env` only, not from the panel's settings.

**On a small machine the budget may run fewer jobs than before.** A 4 CPU machine has a CPU budget of 3, which holds
one job of the default 2 CPUs at a time. Lower `PI_JOB_CPUS` or a project's `cpus`, or set `PI_HOST_CPU_BUDGET`, if
you want more at once.

**A big job is not starved by small ones.** Room is kept for the oldest waiting job of each project that runs fewer
than its `minJobs` here, and then for the oldest waiting job of all, so a stream of small jobs cannot take every
core the moment it frees. A waiting job that something else is holding back (a full scope, a busy model server, a
pause window) keeps its place in line but keeps no room. The oldest is the job that was due first, so one whose start
failed, or that you retry, comes before the jobs queued after it, also when the worker restarted. A job that stops coming back (finished elsewhere, removed)
loses its place after a check of the queue.

**A size that can never fit this machine.** A job on this machine's own queue (`pi-jobs@<name>`: its folders, its
wait checks) can run nowhere else, so one larger than the budget is refused before anything is spent,
`job-size-exceeds-host`, and one larger than its project's `hostShare` of the budget, `job-size-exceeds-share`. That
happens before the job waits on any condition. A worker without `PI_WORKER_NAME` refuses every such job the same way,
whatever queue it is on: it has declared no fleet, so there is no other machine to wait for. On a worker with
`PI_WORKER_NAME`, a job on the shared queue is never refused for its size: another machine may have the room. It is put back for 60 seconds (`job_size_never_fits_here_deferred` in the log, with both
sizes) and picked up again by whichever worker asks first. `pi-dispatch doctor` warns about a project that fits on no
running worker; such a job waits until one is started (or the size is lowered). The worker log and the run record name
the job's size and the budget; the forge comment names neither.

Two things that follow. A job too big for some machines may be picked up by those a few times before one it fits on
gets it. And a job that fits several busy machines keeps room on each of them while it waits, though it runs on only
one; that room is given back within a minute of it starting elsewhere.

**A container that would not stop keeps its room** until the runtime says it is gone (or lists it as exited), so a
job past its time limit whose stop failed cannot make room for another while it may still be running. A local job
whose runtime exited without confirming the container is gone keeps its room and folder guard too. When the worker
starts, it removes every job container it can and then counts any that are still there at the size on their labels
until they are gone. If it cannot list them (the container runtime does not answer), it starts no job until it can,
and `pi-dispatch doctor` says so.

Every job container carries its size as two labels, `pi.dispatch.mem` (MiB) and `pi.dispatch.cpu` (hundredths of a
CPU), and every job's `--cpus` is the CPU budget, so no single job can use the reserve.

### The CPU reserve across all jobs

`--cpus` bounds one job at a time: several busy jobs together could still use every core. So every job container
(and every sandbox and doctor probe) runs inside one parent cgroup, `pidispatch.slice`, whose CPU quota is the CPU
budget. All jobs together then stay inside the budget, and the reserve stays free for the egress proxy, Valkey, the
worker and the rest of the host. Measured on Docker Desktop, Docker 29 on Ubuntu and Podman 4.9 and 5.8: three busy
jobs used 3.00 to 3.06 of 4 cores (12.95 to 13.02 of 14), and a busy program outside kept its core.

The parent helps even before it has a quota: a job's CPU weight then only competes with other jobs, so a large job can
no longer starve the egress proxy or Valkey. Inside the parent the weights still order the jobs (on Fedora's kernel
6.19 the ratio between sizes is smaller than the weights, the order holds).

Who sets the quota depends on the container runtime:

- **Rootless Podman**: the worker, when it starts and whenever the budget changes, through your account's own systemd
  user manager: `systemctl --user set-property pidispatch.slice CPUQuota=<budget x 100>%`. It survives a reboot.
- **Docker Desktop** (Docker's cgroupfs driver): the worker, when it starts, through a short helper container of the
  job image (no network, no capabilities, only the parent's own cgroup directory mounted) that writes the quota into
  the Docker Desktop VM. A Docker Desktop restart drops it; the worker checks it every ten minutes and writes it again.
  The helper has one fixed name, `pi-dispatch-cpu-reserve-<8 hex digits>` (each doctor's has `-doctor-` before the
  digits and its process id after them), and the label `pi.dispatch.helper=cpu-reserve`. When the daemon is too slow to
  start it, the worker removes it before the next try and waits longer between tries, up to ten minutes, so a slow
  daemon never collects them. A doctor the worker stops at its two-minute limit leaves its one helper, and the worker
  removes it right away; one a doctor stopped some other way left, the next `pi-dispatch doctor` on this host removes
  once that process is gone, and says so. A doctor whose own read did not end cleanly runs one more `docker rm -f` of
  its helper at the end of its run, and warns with the command when the helper is still there (issue #1113). The
  worker removes any of these left in `created` for ten minutes at its ten-minute check, on any daemon, for as long as
  it runs.
- **Docker on a Linux host with systemd, and rootful Podman**: only root can set it. Run this once, as root, with your
  budget in place of 3 CPUs (it survives reboots); `pi-dispatch doctor` prints the exact command with your budget:

  ```sh
  sudo systemctl set-property pidispatch.slice CPUQuota=300%
  ```

On rootless Podman, Docker Desktop and Docker's cgroupfs driver, and Docker with systemd on this host, `pi-dispatch
doctor` reads the quota back and warns "no host CPU reserve across jobs" with the command when it is missing or
differs from the budget. On rootful Podman, rootless Docker and a Docker daemon on another machine nothing can read
it from here, so doctor's warning stays even after you ran the command, and the worker logs `cpu_reserve_fail_open`
with the status `unmanaged`. On a cgroup v1 host no quota is kept. Jobs run in every case, inside the parent. With
`PI_HOST_CPU_BUDGET=off` the worker clears the quota only where it sets it itself (rootless Podman, Docker's
cgroupfs driver); one set with `sudo` stays until you clear it with `sudo systemctl set-property pidispatch.slice
CPUQuota=`. Where rootless Podman uses the cgroupfs manager instead of systemd, jobs run without the parent and each
job's CPU weight is capped at the default: the proxy and Valkey then get a fair share of the CPU, not a reserve.

There is no memory limit across all jobs, on purpose: when a group of containers runs out of memory together, the
kernel kills the largest job in the group, not the one that grew (measured). The budget's admission keeps the jobs'
memory sizes inside the budget instead. If you want a last backstop anyway, set it yourself on the parent at the
host's memory minus a reserve (for example `sudo systemctl set-property pidispatch.slice MemoryMax=28G
MemorySwapMax=0`), knowing that it kills the largest job.

## The traps

### 1. A cron pattern carries no timezone

`"0 3 * * *"` means three in the morning *on the machine that runs it*. `triggers.json` has no timezone
field for a cron trigger, so two hosts in different zones read one pattern as two different instants.

The cron reconcile refuses while hosts disagree about the timezone, and `doctor` names both zones. Set the
same `TZ` on every host. Pause windows are unaffected, because those have always been explicit.

### 2. Divergent triggers files freeze cron rather than fighting over it

Two hosts with different `triggers.json` files used to delete each other's schedulers on every boot and
every file edit. Now neither installs and neither prunes: the resident schedules keep running, both hosts
log `cron_divergence_refused` naming the other, and cron resumes the moment the files agree.

Deleting the last cron trigger on one host used to prune the whole fleet's schedulers. It no longer can.

Syncing the file is yours to do. The workers detect the disagreement; they do not resolve it, because
resolving it means choosing whose file wins, and a stale file winning silently is worse than a stalemate
that names both hosts.

**Copy the triggers file from the console.** A schedule's page (its Overview) and Fleet's schedules name the machine that
differs and offer **Copy the triggers file to** it: the file of the console's own machine, the one the console edits, written
over that machine's by its own worker ([host requests](#host-requests)). You choose whose file wins, after a preview of the
change on that machine's file: its schedules before and after, the automations that come, change and go, the other blocks
that change, and whether the machines then agree. Its worker writes the copy only while its own file is the one the preview
read and only where its own loader takes the new one, and keeps the file it replaced beside it as
`triggers.json.before-copy-<16 hex>-<16 hex>` (the first 16 hex of its digest, then of the copy's), which the preview names.
Only the newest four are kept: a fifth copy lets the oldest go, and the preview says so. That is the way back, since the
console never holds another machine's file: **Put back**, the banner's Undo, asks that machine's worker to write it back,
only while its file is still the copy, and only the file that copy kept. Later, Fleet's schedules and a schedule's Overview
offer Put back for each machine whose file is still a copy with its own kept, which its worker publishes on each beat. The preview also counts the jobs waiting in line on that
machine: each meets the new file when it starts, and one whose automation the copy changed may be refused there as
`trigger-skew`. A machine on another clock gets no Copy, since a copy changes no clock: the page says which `TZ` to set in its
`.env` before its worker restarts. Where the console's own machine is the one whose file differs from the others', no Copy
is offered: its file would spread over theirs; make it agree on that machine first.

#### Switching a trigger off on one machine

`"off": true` in one machine's `triggers.json` ([switching one off](triggers.md#a-name-and-switching-one-off)) is a
difference like any other:

- **An event** (a label, a comment, a pull request, a close) is matched by the receiver that takes it, from the file that
  receiver reads. Switch it off there and it stops at once. Another machine's receiver or poller with the trigger still on
  goes on queuing its jobs: a machine whose file has it off refuses such a job before it spends (`automation-off`), and a
  machine whose file has it on runs it.
- **A schedule** goes on firing until every file says the same, since no machine installs or takes away a schedule while the
  files differ, and any machine may pick its runs up. As with an event, a machine whose file has it off refuses a run that
  came due after the switch before it spends (`automation-off`), and a machine whose file has it on runs it. Its trigger's page
  says so while the schedule is still there, with the machines whose files differ. To stop it everywhere, switch it off in
  each file, or pause the fleet meanwhile. Where every file says the same, the schedule goes though another schedule of the
  file does not load.
- **Every machine needs a release that knows the key.** The file moves to version 21, and a worker that reads less holds
  every job, not that trigger's alone. A receiver or a poller that reads less keeps the triggers it had and goes on queuing
  that trigger's jobs. The console refuses the switch while a live machine is older, or a receiver or poller that takes that
  trigger's events in, and names it.

### 3. Do not share the sandbox directory

`PI_SANDBOX_DIR` must be per host. The sandbox reaper asks *this host's* container runtime (docker for a
`local` run, this account's Podman for a `podman` one) which sandboxes are live before deleting anything, so on a shared directory one host cannot see that another's sandbox is in use,
and will delete a directory an operator is working inside once it is past retention.

**Nothing detects this for you.** It is a rule you have to follow, and it is stated here rather than
enforced because the obvious detector does not work: a marker file written into that directory is exactly
what the sandbox reaper deletes. Of everything on this page it is the one sharing mistake that destroys
something rather than merely confusing something, which is why it gets a trap of its own.

### 4. Sharing the logs directory is a real option, with a real cost

If `PI_LOGS_DIR` is a shared mount, the run history is merged with no further machinery, and it is merged
more deeply than the Valkey mirror manages: the mirror holds at most ninety-two days and `PI_RUN_MIRROR_MAX_RUNS`
runs (5,000 unless set), while a shared directory holds whatever your retention keeps. You also get every host's raw logs
readable from every panel, which the mirror deliberately never does.

What it costs: the raw job logs, which hold issue and comment text, then live on that mount too, and a
mount outage becomes a *lost record* rather than a missing panel row. Retention also becomes fleet-wide by
accident, because each host prunes by its own `PI_LOG_RETENTION_DAYS` and the shortest setting wins for
everybody. The console's audit log lives there too (`console-audit/`), and every host's worker prunes it by its own
`PI_CONSOLE_AUDIT_RETENTION_DAYS` (the run history's retention when unset), so the shortest of those wins for the
audit log: set it the same on every host. A worker from before this setting that shares `PI_LOGS_DIR` prunes
`console-audit/` by `PI_LOG_RETENTION_DAYS`, so upgrade every host before relying on a longer audit retention.

**You can now arrive here without choosing it.** `PI_LOGS_DIR` and `PI_SETTINGS_FILE` default under the
home directory, so on a fleet whose home directories are one NFS or SMB mount, every host shares one run
history and one settings overlay by default, with all the costs above and none of the deliberation. The
settings overlay is the sharper half: it is read per job and written by whichever panel saved last, so a
cap set on one host silently becomes the cap everywhere. Set both variables per host, or decide to share
them on purpose.

**A shared overlay is safe to stage on, and adopting there happens once.** If your hosts share one `PI_GLOBAL_PI_DIR` on a network mount, a lock serialises staging across them, each stage works in a uniquely named folder, and a tree a running job may have mounted is kept for a week after it leaves the manifest. The first host to apply a person's [Adopt](console.md#updates) does the work and the others find it done.

### 5. A folder on two machines is not the same folder

`/srv/site` on mini1 and `/srv/site` on mini2 are usually two different checkouts. Nothing here treats
them as one, deliberately: the one-job-per-folder guard is per machine, and two hosts that genuinely share
one working tree over a network mount are outside what this supports.

### 6. Records name a host, and a hostname often names a person

Every run record carries the worker's name, and the default is your machine's hostname. On a laptop that
is frequently somebody's name. Set `PI_WORKER_NAME` to something you would not mind reading back in your
own run history.

### 7. One worker per docker daemon still holds

Multi-host means one worker per machine. Two workers sharing one docker daemon remains forbidden and is
still refused when installing a service unit: the boot reaper would treat the other's containers as
strays and kill a running job.

## Residents

A [resident](residents.md) runs on the one worker its entry names (`worker`), never on another, whatever the triggers
file of each host says. That worker holds a lease in Valkey while it runs it (`resident:lease:<name>`, 30 seconds,
renewed every 5): two workers that carry the same name by mistake both try, one runs it and the other shows
`elsewhere`. A worker that cannot renew for 15 seconds stops its container, with a 5-second grace so it is gone before
the lease can lapse, and writes nothing more, since the other may hold the lease by then. A next holder on the same
host records that segment as crashed from the record there; a holder on another host has no such record and records
nothing for it. A model-side segment left held is settled at its reservation by the next holder on any host, from the
resident's day ledger in Valkey. A writer's token is withdrawn first, the wait for its revocation at most 2 seconds, so
the container is still gone before the lease can lapse. The renew and that stop run on their own 5-second timer, apart
from everything else the worker does for its residents, so a slow step (a settlement waiting on Valkey, a resolver that
does not answer) never holds them back.

What a lease cannot do: a worker that died leaves its container running (the client that held it is gone, not the
container), so a second worker carrying the same name on another host may start a copy beside it. The runner ends the
orphan's segment by itself a minute after the next 00:00 UTC. When the dead worker starts again, before it takes any
lease, it lists every resident container and network on its own runtime, whether or not its triggers file still names
it for one: a name whose lease another process on this host holds is left alone (a live twin of the same name here,
or its own old lease, which lapses within 30 seconds and is then swept), and every other one is stopped with its
network and grant, since a lease another host holds means that host's container runs on that host's runtime. Right
after a worker takes a lease, a container of that name still on its runtime is stopped the same way before the
resident starts. Give each host its own `PI_WORKER_NAME` and none of this arises.

A resident's records, its log and its feed copy stay on its host. Its status and its newest segments are in Valkey, so
`pi-dispatch resident list` on any host shows them and names the host that holds the rest. A console on another machine
reads its log there: its History asks that machine's worker for the end of a segment's log, after a preview, and shows
the lines for ten minutes ([residents](residents.md#running-restarting-and-stopping)). The feed it reads is its
own host's: a job that ran on another host is not in it.

## What the panel and doctor show you

`pi-dispatch doctor` names the fleet, warns when peers exist and nobody declared a name, reports a job
image whose digest differs from the others, explains a timezone disagreement, flags a host row that
has gone stale, and names a host whose dollar caps differ from this one's. Every one of those lines is
absent on a single-host deployment.

**Dollar caps are per host, the dollar counters are shared.** Each host reads `PI_MAX_COST_USD`, the three
`PI_*_COST_USD` windows, the overlay's dollar keys, the scoped-limits file's dollar rows and `PI_ALLOWED_MODELS`
(which model rows a job without its own list reserves in) itself, so two
hosts can judge one counter against two caps, and the one with the larger cap admits a job the other would
refuse. Each host publishes a fingerprint of those values (numbers and hashes only, never a repo name or
folder), and doctor warns when a peer's differs (naming the per-job cap, the windows, the scoped-limits rows and
`PI_ALLOWED_MODELS` as what to align), or when a peer publishes none while dollar caps are in use. A dollar counter
on the shared Valkey counts as in use, best effort: an older capped host with a dollar window leaves counters, but
a host with only a per-job cap leaves none.
It never refuses a job over it. Set the same values on every host. An `.env` change needs a restart; an
overlay or scoped-limits edit shows within fifteen seconds.

**Mixed releases during an upgrade** (issue #761). The settings overlay, `pause-windows.json`, `triggers.json` and the
jobs in the queue may carry a version, written only when they use something an older release would misread, and each
worker publishes the highest version of the four it reads (`settingsVersion`, `pauseWindowsVersion`,
`triggersVersion`, `jobDataVersion`). A worker that meets a newer one waits rather than guess, and nothing is spent or
lost: with a newer settings file it defers every job; with a newer `triggers.json` it defers every job from its next
reload of that file, and with a newer `pause-windows.json` every job that reaches its pause check (a job an earlier
check ends spends nothing), and it refuses either file at its next start; a job queued by a newer release waits on its
own, and so does a retry whose model has to be chosen again from a run record a newer release wrote. Each is
deferred with "Queued or configured by a newer pi-dispatch: waits for this host's upgrade" and looked at again every
ten minutes, so it runs on an upgraded host or after this one is upgraded. Doctor warns
(`fleet.store-versions`) when this host's own file needs a version above 1 and a peer reads only a lower one, or
publishes none at all (a worker from before these fields, which would read the file without its version and drop
what it does not know). Its fix names who to upgrade: "upgrade and restart the workers named, and every panel and
console that writes the triggers file (one from before issue #761 drops a key it does not know when it writes), to a
release that reads version 2", or, for the jobs, "every receiver and every console that queues these jobs (a receiver
publishes no registry row, so doctor cannot see which receivers are older)". Upgrade them before you use what needs
it. The line shows once a trigger uses `run.excludeExtensions` or `run.excludeExtensionTools`, which need the triggers file at version 2 and
job data at version 3, and a live peer reads less or publishes nothing ([what a fleet needs](upgrading.md#what-a-fleet-needs-before-a-trigger-leaves-something-out)). A run record written by a newer worker is shown
by its core facts only (id, attempt, outcome, times, host, kind and project), and left out of totals, which say so.

**Which release each worker runs** (`fleet.versions`, issue #761). Every worker publishes its pi-dispatch version on
its registry row. Doctor warns when the live workers report different versions, naming each with its hosts
("pi-dispatch versions differ: the live workers report 2 versions: 4.3.1 (mini2), 5.0.0 (mini1)"), and when the
version this doctor runs differs from the one this host's worker row reports ("this doctor 5.0.0, this host's worker
row reports 4.3.1"). Doctor says only those two facts: the usual cause is a worker not restarted after its
`npm install`, another is a doctor run from another install (npx, another checkout), which its fix names, and a third
is a worker killed rather than stopped, whose row stays up to 90 seconds (a stop deletes it). A
version that is empty or not version-shaped reads as `unknown`, a group of its own; when that is the only other
group, the warning says "pi-dispatch versions cannot all be read" instead, since doctor cannot tell whether they
differ. The fix is to finish the upgrade in one window: the same version on every host, and on each host
`pi-dispatch pause`, wait until `pi-dispatch status` shows no active job, restart the worker, then
`pi-dispatch resume` (`service restart --drain` covers this host's queues, and is not the fleet's pause). With peers
that agree it prints one line about the workers with a live row, "Fleet versions: the 3 workers with a live row report
5.0.0", which leaves out a worker that publishes no row; on a single host whose versions match it prints nothing.
During an upgrade the warning is expected until the last worker is restarted ([the order](upgrading.md#the-order)).
Receivers are not in it: the console's Connections page shows each receiver's version
([below](#receiver-observations)).

**Each host's budget is its own.** Doctor shows this machine's [host budget](#the-host-budget), which of it and
`PI_CONCURRENCY` binds first, and warns about a project size it can never hold and about `minJobs` it cannot keep.
On a fleet it lists every host's budget, what its jobs hold and the largest project size that fits it, and for each
sized project the hosts it fits on, warning when it fits on none. It also checks this host's own count against the
size labels of the job containers that are running and warns when they differ.

**How busy each host was.** Doctor ends the fleet part with one line per host over the last 7 days, for example
`Host a: last 7d busy 63% (avg 2.1 of 4 slots, full 12%), promised 48% memory / 40% CPU, used 18% CPU of 8, wait
p50 40s p95 6m, most busy: web`. It is a fact, never a warning, and it shows on a single host too. After a `;` it says
what it cannot see: jobs running now that are not counted (or not known, while this host's row is not there),
history that starts later than the window (the run mirror holds nothing older), or that only this host's files were
read. A host without `PI_WORKER_NAME` writes no run mirror, so another host's doctor says it has no history there.
`pi-dispatch capacity` prints the same report in full, and `dispatch_capacity` returns it in pi
([Spend > Capacity](insights.md) draws it). It counts this deployment's jobs only, so a machine busy
with other work reads as idle.

**The panel's HOSTS view.** Press `u` in `/dispatch` (the runs divider names it) for one block per host. The first
lines are live, from the registry rows the panel already reads every second: the slots in use of the host's
`PI_CONCURRENCY`, the memory and CPU its budget has promised its jobs against the budget (`no memory budget` for a
dimension switched off, `budget not known yet` while a starting worker has not read it, `budget unreadable` for a value
no worker writes), how many jobs wait for the budget, `stale` with its beat's age when it has not beaten for 30 seconds
(the age the console takes: how long ago Valkey last refreshed its row, where the panel could ask, else its own beat
time, so a host whose clock runs behind is not called stale), and up to four running jobs with their id, project, size
and age (an orphan, a container whose stop did not take, is marked and holds no slot; the rest are
counted, running and orphaned apart). Under them comes the host's last 7 days from the same report as doctor, labelled
with the minute it was read (`last 7d to 12:00 UTC`): busy share, slots on average and at peak, time with every slot
taken, the wait p95 and the top projects, then the same caveats `pi-dispatch capacity` prints (how the slot count was
judged, retries and stalls that under-count, refusals, inferred records), where that history comes from, and, when it
starts inside the 7 days, from when. Time before a host's history starts is counted as neither busy nor idle, but a
host that is new, or was down, inside history that is here reads as idle for that time: the records cannot tell a
machine that ran nothing from one that was not there. The 7 days are read when the view opens and again when you press `u` in it, never on the
panel's tick, and only one read runs at a time. A read that has not answered after 30 seconds is given up: the view
says the history did not answer in time, and the next `u` reads again. A host whose history is not here says why, in the words
`pi-dispatch capacity` uses, and shows no busy share. A host whose job list cannot be read, or whose row carries no beat
age at all (no evidence it runs), shows `?` slots in use, never 0.

To count the jobs running now, each worker's registry row carries three more fields: `jobs` (each running job's id,
project id, size and start, and an `o` flag on a container whose stop did not take, at most 32, oldest first),
`jobsMore` (how many it does not list) and `waiters` (jobs waiting for the host budget). Ids and numbers only: a job id
outside the usual characters is published as its hash, and a repository name never is. Nothing decides on them.

**What the console reads off a row's expiry.** Since issue #737 the console's reader also asks Valkey how long each
host row has left before it expires (its `PTTL`, sent beside the row's own read, so it costs no extra round trip). It
uses Valkey's clock only to count time, never as a time of day. From it each host row gets how long ago its expiry was
last set (`ttlAgeMs`), an estimate of how far that host's clock is from the console's (`skewMs`, positive when the
host's clock is behind; it carries up to one beat period and a round trip of noise, so less than 30 seconds is not
called a skew), and whether the row has no expiry at all (`noExpiry`: a row the 90 second TTL will never remove). A
host's first beat never reads that way, since the reader finds rows through the list of live names and a beat adds its
name only after setting the expiry. A row with no expiry is one a beat did not finish: for a moment, when a beat
writes again a row that expired while its name was still listed, and for good when the worker died between writing the
row and setting its expiry. A reader that cannot ask, or a key that went between the two reads, leaves all three
unknown. The console's System page says two of them on its Machines card: a host whose clock is more than 30 seconds out, by
how much, and a host whose row has no expiry ([console.md](console.md#home)). And it takes the first as a
host's check-in age: every beat sets the row's expiry again, so how long ago that was is how long ago the host beat,
whatever its clock says. Whether a worker is online, the slots the System page draws as free, each host's row and age on
its Machines card, its first-run checklist, the fleet page's hosts table, the `lastBeatAgeMs` of
[`/api/state`](console.md#the-state-api) and the `/dispatch` panel's hosts view all go by that age, so a host whose
clock runs behind still checks in on time there (and its line says its clock is behind); where the reader could not
ask, the age is the console's clock against the host's beat time, as before. Nothing else decides on them: the
worker's own readers (routing, the cron gate, capacity, doctor) do not read them.

What it does **not** check yet: whether two hosts are sharing a directory they should not be. That one is
on you.

A cron trigger's `previousRunAt` needs no merging: cron jobs are routed to the host holding their folder,
so a scheduler's fires all land on one machine and its own files are the complete answer.

The panel's status line names the workers when it can. `RUN_DETAIL` names the host that ran a job.

A deployment where some queues are paused and some are not reads as `PART PAUSED` rather than being
rounded to one side, and `pi-dispatch status` names the paused queues. A pause or resume that does not confirm
every queue says of each one whether it switched, was sent and not confirmed, was refused or answered with an error,
or was not sent ([control the worker](service.md#control-the-worker)), because "could not reach Valkey" reads as
"nothing happened" and that is the one thing it must not be mistaken for.

An image digest that differs is **suspicious, not wrong**: two independent local builds of one Dockerfile
produce different digests legitimately. It means "check", not "broken".

## Reference

| Setting | Default | What it does |
|---|---|---|
| `PI_WORKER_NAME` | this machine's hostname, sanitized | Names this host. Declaring it turns on routing. |
| `PI_CONCURRENCY` | 3 | Containers at once **on this machine**, across every queue it drains. |
| `PI_HOST_MEMORY_BUDGET`, `PI_HOST_CPU_BUDGET` | `auto` | The memory and CPU this machine's jobs may hold together ([the host budget](#the-host-budget)). |
| `PI_WAIT_CHECK_SLOTS` | 1 | Wait checks at once, fleet-wide when a name is declared. |
| `PI_RUN_MIRROR_MAX_RUNS` | 5000 | Runs the shared run index keeps, 1000 to 20000. Every host trims it to its own value, so the lowest wins: set the same on every host. |
| `PI_CONSOLE_AUDIT_RETENTION_DAYS` | `PI_LOG_RETENTION_DAYS`'s value | Days the console audit log is kept, `0` forever. On a shared `PI_LOGS_DIR` the shortest of the hosts' values wins. |

| Key | What it holds |
|---|---|
| `host:live` | the set of live worker names |
| `host:h:<name>` | one host's own description, refreshed every 15s, expiring after 90s |
| `host:h:<name>` field `caps` | the secret and wait profile NAMES this host declares, the venues it runs and the labels it holds, comma separated |
| `host:h:<name>` field `description` | one line a person wrote about this machine (`hostDescription`), for a person's page alone |
| `host:h:<name>` field `fpUsd` | a fingerprint of this host's dollar caps, scoped-limits dollar rows and `PI_ALLOWED_MODELS` model rows |
| `host:h:<name>` fields `budgetMemMiB`, `budgetCpuCenti`, `usedMemMiB`, `usedCpuCenti`, `heldMemMiB`, `heldCpuCenti` | this host's budget, what its running jobs hold, and what it keeps for waiting jobs (MiB, hundredths of a CPU) |
| `wait:check:<i>` | the fleet-wide wait-check slots |
| `slot:s:<hash>:<i>` | the fleet-wide slots for a limited forge scope |
| `runs:index` | the merged run history's index, newest first |
| `runs:rec:<jobId>` | one run's record, a copy of the sidecar on its host's disk |
| `runs:horizon` | the fleet's history horizon: the newest instant before which any host's trim removed runs from `runs:index` (each host trims by its own `PI_LOG_RETENTION_DAYS` and to its own `PI_RUN_MIRROR_MAX_RUNS`), read by `pi-dispatch capacity` so that time reads as missing, not idle |
| `runs:since` | when the merged run history started (`at`), and a run of `runs:index` that vouches for it (`member`): set by the write that creates the index, or on an index without a start it can trust to the index's oldest run, expiring with it, and trusted only while that run is in the index; read by `pi-dispatch capacity` so that time before it reads as missing, not idle |
| `runs:ever` | that a run ever ended on this deployment, with the time of the first one known. No expiry. Every worker writes it, one without a name too; read by the console, whose Home shows [the first steps](console.md#first-run) only without it |

Deleting the whole `host:*` keyspace while the fleet is running is safe: every host falls back to
behaving as a single host, which is the behaviour before any of this existed. The one decision that reads it, a
forge job refused as too big for every host, can only be delayed by that, never caused. The same is true of
`runs:*`: you lose the merged view until the next runs repopulate it, and never a record, because the
record is the file on disk. The capacity report says so: the next write records that the merged history starts
again then (`runs:since`), and `pi-dispatch capacity` reads the time before it as missing, not idle. Deleting
`runs:horizon` alone loses where the hosts trimmed the index, so until the next trim records it again, a gap a peer's
shorter retention cut inside the history that is still there can read as idle time.

**Version floor**: worker 1.7.0, admin 1.7.0. Every host must be on it. A worker below the floor does not
publish itself, so the others cannot see it, and it will not route its own work. Above the floor, upgrade every host
in one window, in [the order](upgrading.md#the-order) the upgrade guide gives.

See also [`scoped-limits.md`](scoped-limits.md), [`wait-for.md`](wait-for.md) and
[`secrets.md`](secrets.md), each of which has a per-host consequence noted in it.

## Host requests

Each worker takes requests from the console on a queue of its own, `pi-host-requests@<worker name>`: run doctor now,
restart the worker (once its jobs finish, or now), restart the receiver, start the egress proxy, remove its leftover job
containers (what its runtimes list in the job namespace that no job of its own holds), change everyone's egress lists in its
deployment folder and reload its proxy ([allow and block a host](egress.md#allow-and-block-a-host)), import its own pi setup into its
overlay with its packages staged ([host operations](console.md#host-operations)), sign a subscription connection it owns
in or out, read its usage or authorize a quota trial ([signing in from the
browser](subscription-auth.md#signing-in-from-the-browser)), and change one of its settings (below). And the work only
it holds, asked from another machine's console: Fire now on a schedule it serves (`cron-fire`: the schedule's own job on
its queue, held to every gate a Fire now on its own console meets, by its own settings: its file holds the same automation,
its folder is under its `PI_DISPATCH_RUN_ROOTS` and a repository with no uncommitted change, its flow says `ai-trigger:
allow` at the folder's commit, and it takes one of this hour's `PI_DISPATCH_RUN_PER_HOUR` starts), a copy of the triggers
file over its own and its Put back (`triggers-copy`, `triggers-restore`, [above](#2-divergent-triggers-files-freeze-cron-rather-than-fighting-over-it)),
and the end of an always-on automation's log ([residents](#residents)). The copy's text and the log's lines are removed
from Valkey once answered, as a sealed value is, and kept out of the queue's events stream; a copy or a read its worker has
not taken in 30 seconds is taken back off its queue. A worker from before these says it does not take them, and the console
says so. The console asks the host for a plan, shows it, and on Confirm sends
the plan's digest back; the host plans again and refuses if anything changed. A request lives two minutes, at most 32
wait per host, and each is one line in the worker's log (`host_request`, with who asked; never a value). It never
enters the paid job processor: no run slot, no reservation, no record. A paused fleet still answers it.

A host opts out with `PI_HOST_REQUESTS=0` in its own `.env`; no browser can change that. Its registry row then says it
takes no requests, and the console says so where a button would be and folds the command for that host. A worker from
before host requests reads the same way.

### Settings per host from the console

A person changes a host's own settings from the console, and that host's worker writes them, through the same writers a
person on the host uses ([settings per host](console.md#settings-per-host)):

- one key of its `.env`, then the restart the key needs: the worker once its jobs finish (at most 30 minutes), now, or
  later, when the host's page then says it runs the old value; the receiver restarts at once;
- one setting of its `settings.json` (`concurrency`, the caps, the model), read at the next job's start, no restart. Its
  labels (`hostLabels`, [which machine runs it](triggers.md#which-machine-runs-it)) and its description
  (`hostDescription`, one line of at most 80 characters, such as where the machine stands) are two of these: read on its next
  beat, and a person's alone. A description shows on the machine's page and nowhere an agent reads. One written into the file by
  hand that is too long, or not one plain line, is left out and doctor says why; no job is refused for it.

Not every key travels. Each `.env.example` key is classed once (`INT-ENV-REGISTRY` in the specs): a key may be changed
on any host, or only on the console's own host (a key that names a path, a script, a program or the job image the host
would read, run or mount, and the keys only the console reads), or never from a browser (the queue's address and
password, this host's name, the opt-out above, and the keys that decide where the console answers and who signs in). A
secret's value is never shown; it is sent only sealed (below). A value the host's own services would refuse at start is
refused before anything is written, and never repeated back.

### A secret per host, sealed to its key

A secret's value (a forge token, a webhook secret, a provider's API key) is set from the console too, write-only, and
travels to the host that writes it sealed to that host's own key ([secret values](secrets.md#a-hosts-secret-values)):

- Each worker that takes host requests keeps an X25519 key in its deployment folder, `host-seal.key`, 0600, made at its
  first start. Its public half and its id ride the host's registry row (`sealKey`, `sealKeyId`). A key file that is a
  link, another account's, or readable by others is refused and never replaced, and the worker logs
  `host_seal_key_refused`; such a host, a Windows host and a worker from before sealed values publish no key, and the
  console offers no secret form for them.
- The console seals a value when you confirm, to the key id the preview named, for that one request: the request's id,
  the host, the key, the operation and when it was asked are bound in, so a sealed value opens for nothing else, and a
  copy put back later is refused as stale. Valkey only ever holds the
  sealed form, and the request's job is removed once the host answers. The host's plan never carries the value: it says
  whether the slot is set (Add) or not (Replace), and Replace is its own action behind a danger confirm.
- Deleting `host-seal.key` and restarting the worker makes a new key: anything sealed to the old one is refused, and the
  console seals the next value to the new row. The console says on its own line, behind a danger confirm, when a host's
  key is not the one it saw first. It keeps the key ids it has seen in `console-seal-pins.json` beside its tokens file,
  so a restart forgets none; your confirm of a write sealed to a new key makes that one the key it saw, and its audit row
  says so.

Write access to Valkey is the authority here: whoever can write the deployment's Valkey can ask a host for any of these
([`OQ-063`](../specs/open-questions.md)), and could publish another key for a host and read what the console then seals
to it, which the key line in the preview and the worker's own `host_seal_key` log are there to catch. Each is bounded by
the host's own checks: a key the registry keeps from browsers, or keeps to the console's own host, is refused on the
queue whatever asks.

The registry row also carries `restartNeeded`, the names of the `.env` keys this worker reads differently now from
when it started (read every minute, file to file, names only), so Fleet can mark a host that still runs older settings.

## A machine's own scripts, from any console

Four settings name programs a machine runs outside every sandbox, as its worker's own account: the failure script and the one for
what waits for you (`PI_ON_FAILURE`, `PI_ON_NEEDS_PERSON`, [notifications](notifications.md)), the wait checks (`PI_WAIT_PROFILES`, [waiting for something](wait-for.md))
and the health probes (`PI_HEALTH_PROBES`, [health targets](watch.md#health-targets)).
They are changed on that machine alone, until it says where its scripts live:

```sh
# .env, on the machine itself
PI_SCRIPT_ROOTS=/opt/pi
```

After a restart of its worker a person can choose each from any console. The machine takes a script only when all of this holds:

- its real path is inside one of the folders (a link that leads out of them does not count);
- it is an executable file;
- it and every folder above it belong to the worker's account or root, and nobody else can write to them;
- no job can write where it lies: not in the jobs, sandbox, residents, artifacts, logs or sessions folders, and not in a
  folder that a trigger or an agent's run uses.

It looks when the change is saved and again before each run, so a script that somebody swaps later does not run. `doctor` names a
script in use that would not run, and why. Several folders are separated by `:` (`;` on Windows), at most 8.

- **Set it on the machine.** No other console can change `PI_SCRIPT_ROOTS`.
- **Give the scripts a folder of their own**, one that no job has ever worked in. A job whose folder holds the scripts, or lies among
  them, is refused before it starts (`local-folder-holds-scripts`): with `PI_SCRIPT_ROOTS=/srv/scripts`, one on `/srv` too. `doctor` counts
  the automations' folders this is so for.
- **Not set**: everything is as it was.
- **Secret resolvers are not part of this.** They are handed secrets, so they keep `PI_SECRET_RESOLVER_ROOTS` and their own machine.

## Inspecting a host in the console

Fleet and the System page link each host to `/fleet/host?name=<worker-name>`. Its live page shows what needs a look there, its slots with the job in each, its room, its last seven
days and its disk, and behind lines doctor, kept sandboxes and the last heartbeat ([what stands where](console.md#machine-and-venue)). Seven-day capacity is read when the page opens,
not on each live update. A host whose registry row expired can still have queued jobs, retained run records and a
doctor result; the page says which evidence remains. Unknown and unreadable data never imply an idle healthy host.

The additional registry facts are display telemetry: orphan venue/time, a one-minute cached workspace inventory,
budget provenance and CPU-reserve state. They contain identifiers and fixed words, never workspace paths or issue
text. Removing them changes reporting, never admission. Cleanup commands must be run on the affected host; the
console asks a host's worker only for the [host requests](#host-requests) above. A host-queue pause still leaves shared
jobs available to that host.

## Receiver observations

Connections lists receivers independently from workers. A receiver uses `PI_WORKER_NAME`, else the same sanitized
hostname as a worker, so a colocated receiver links to that host. Its live socket supplies the port and a closed
bind category: all interfaces, loopback or a specific address. The address itself is never published.

Each receiver publishes one display record every 15 seconds with a 90-second expiry. It holds only counts, times,
closed outcomes and the host/version/socket facts, never delivery identifiers or payload values. Counts cover the
current UTC hour and the preceding 23. Last taken/refused times remain separate. A request updates memory only;
Valkey outages can remove this display but cannot change an answer or delay enqueueing. A poller publishes no receiver
record: its heartbeat has keys of its own (below). Deleting `receiver:*` changes no routing, authentication or queue
behavior. An absent observation is not proof that
a receiver stopped; the page says what was reported and preserves unknown reads. A console still reads the record of
a receiver of another release when one of them knows a forge the other does not: it shows the forges it knows, and a
forge the receiver's release does not know reads as no deliveries.

## Poller heartbeat

A running GitHub poller publishes a heartbeat under the same name a worker on its host takes, `poller:h:<name>`, indexed
by `poller:live`. Not under `receiver:*`: under `GITHUB_INGEST=both` the receiver and the poller run side by side with one
name. It holds the poller's version, its last beat, when its next cycle starts, how many repositories it polls, and
whether it runs on the current triggers file or keeps the last one that loaded, with digests of both texts and never the
reason or a path. A poller beats at the top of each cycle, between repositories and between its requests to GitHub once
a minute has passed since the last beat, and before each wait; the record lasts five minutes past a beat inside a cycle, and the wait plus five minutes
past the beat before a wait. `pi-dispatch status` and Connections read it; any host's poller satisfies a deployment that polls.
Deleting `poller:*` changes no polling. A poller older than this release publishes none, which `status` reads as no
poller ([is it running](polling.md#is-it-running)).

## Failure hook history

Each firing worker publishes safe results under `hook:h:<name>`, indexed by `hook:hosts`, using the worker's resolved name even without a declared fleet. Connections and `dispatch_connections` read this display history across hosts: up to 20 entries per host, with seven days of inactivity expiry. Counts describe retained hook details, not delivered notifications. Publication is background best effort; missing or unreadable records never mean healthy. Deleting this keyspace changes no hook, job, routing or admission decision.
The script for what waits for you has the same history beside it, under `hook:n:h:<name>` and `hook:n:hosts`.

## Endpoint occupancy

Connections also shows each host's endpoint occupancy from its heartbeat: the host's own loaded `slots`,
actual in-process use, counting scope and beat age. Unnamed workers and per-machine endpoint aliases still
publish their host use, with no fleet bound. Shared server ids must have the same `slots` on each host;
Connections flags differences with "one server, one id". Per-machine servers may have different capacities.
The row is display-only, expires after 90 seconds without a beat, and lists at most 32 endpoints per host.
Its generation must match the current worker start: an older worker restarting over leftover fields cannot
make the previous process's occupancy look fresh.
The page reads at most 64 hosts and names any omitted observations. Missing or unreadable data never means
zero use. Deleting these fields cannot admit a job or release a held slot.

## Queue consumer health

A fresh heartbeat proves that the process can publish. It does not prove that its queue consumers are running.
`pi-dispatch status`, doctor, Fleet and the host page report those separately. The shared job consumer, this
host's routed-job consumer (when configured), and its sandbox-control consumer each report lifecycle,
connection state, last fetch and last job taken. The host page shows the observations; timestamps are facts,
not a claim that an empty queue should have taken a recent job.

Idle, busy, paused and rate-limited consumers are expected states. Starting and reconnecting are shown without
calling them stalled. A sandbox-control consumer whose connection ended for good is replaced by a new one, and no job
notices (`consumer_replaced` in the log).

Where a job consumer ends for good, or the sandbox-control one ends a fourth time within 10 minutes, the worker has to restart.
It takes no new job, lets the jobs that run finish, for at most one hour, and then exits with code 1 so that the installed service
starts it again. A job that still runs after that hour is stopped, and its interruption and recovery rules apply. The worker does
not wait when the connection that keeps the locks of its jobs is the one that ended: another worker would then mark those jobs as
failed, and could start their recovery, while they still run here. A restart you ask for during that hour ("when its jobs are done")
stops no job either.

The log says what happened:

| Line | What it says |
|---|---|
| `consumer_failed` | which consumer ended, which of its connections (`client`), and the last error before it (`lastError`) |
| `consumer_failed_drained` | how the wait for running jobs ended: `idle` (all finished), `limit` (the hour was over), `locks-lost`, `stopped` (the worker was stopped meanwhile) or `failed` (the wait itself failed) |
| `consumer_replaced` | which sandbox-control connection ended, and how many times in the last 10 minutes (`replaced`) |
| `consumer_shutdown_timeout` | the cleanup after it took more than 30 seconds |

A worker launched by hand needs its caller to restart it.

A fresh observation with no successful queue progress for over two minutes is diagnosed as stalled only when
that consumer's own unpaused queue also has work over two minutes overdue. This diagnosis does not restart
the process automatically. Inspect the worker service logs and restart that host if it has not recovered.
An empty queue, a busy processor or an intentional pause is not diagnosed from the age of its last job.

Older workers, stale rows, an unreadable registry and unrecognised observations report unknown. Where the registry
was read whole and has no row for the host doctor runs on (no worker has started there yet, or its row expired after it
stopped), doctor says no worker on the host reports, with how to start one. Either way doctor warns
and says that configuration was checked but consumer health was not confirmed; a known failed or stalled
consumer fails doctor even on a single host. The heartbeat cannot override that failure. The console reads
these facts with its existing polling; status and doctor read them when invoked.

Retention recursively deletes detached directory trees asynchronously, so queue timers can run while a large
workspace is removed. Short filesystem metadata operations remain synchronous; this is not a hard latency
guarantee for a failing disk. The original #924 incident is not proven to have been caused by one uninterrupted
59-second pause. Upgrade and rollback details are in [the upgrade guide](upgrading.md).
