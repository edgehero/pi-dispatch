# Backing up a deployment

This service keeps state in a Valkey volume, in files in your deployment folder, and in files and folders under your
home (or wherever a `*_FILE` or `*_DIR` setting moves them). Nothing here is a database, so a backup is a copy, and the
only hard parts are the order you stop things in and keeping the timestamps. The console's **Back up now** and
**Restore** do both for you, and so do the two commands they run.

## Back up now and Restore, in the console

The console has them on **Settings > Backup** (`/settings/backup`). Each host has its last 14 days drawn, with **Back up now**, or
**Choose a folder** where it keeps none. Under them stand the copies, each with **Restore**, and how the last backup or restore ended. Every button is a person's: an agent, a
viewer, a read-only console and a page a job wrote never reach them, and each confirm is in the audit log.

- **Where backups go.** Each host writes its backups under the folder its own `PI_BACKUP_DIR` names, each into a new
  folder named for the time it starts, such as `2026-12-10T093000Z` (a folder that is there already is never written
  into). The page shows this console's own host's folder, whose line under The rest of it opens the form to change it. Another host's folder is changed from
  the console on that host (the key is never changed from another host's console: a restore reads its `.env` back from
  there). A host that names none has no Back up now. The folder must be the service account's own, as the deployment
  folder must: a real folder (not a link) that only this account can change, inside folders that only it or root can
  change. On any other, Back up now and Restore are refused there and the page lists nothing from it, since a folder
  another account could change could hold a planted backup or read the secrets a backup writes.
- **Back up now** previews what it will do before you confirm: what stops on that host (its worker, receiver, console
  and sandbox gateway; when this console runs there, it says so, since the page then loses its connection until the
  console is back), the jobs that host runs now and your choice to wait for them (up to 10 minutes, with the shared
  queue paused meanwhile, so no host starts a new job from it until the backup has started everything again) or to
  interrupt them, how much it copies, how long the last backup kept the services stopped, which entries hold secrets,
  and where the folder goes. Leave the sessions and checkpoints out unless you mean to keep them.
- **Restore** previews `restore --check`'s list: the one-shots that fire again, the spend windows that under-count,
  the held jobs that come back and the run records newer than the backup, which stay. It refuses a backup a newer
  release wrote and one whose files no longer match their checksums. It also names the console's sign-in tokens the
  backup holds and that were revoked since, which stay revoked. The restore is bound to the manifest you previewed: if
  it changes before the restore writes anything, the restore is refused. Back up now first if you want to keep what is
  there now: a restore is not taken back from the page.
- **How it runs.** The host's worker starts the command below as a run its service manager keeps apart from the worker
  (a transient systemd user unit, or a launchd job of its own), since the backup stops that very worker. The run
  writes its record in the deployment folder as it goes, and when the worker starts again it publishes the record
  with its list of backups, which the page reads. On Windows, and on a Linux host without `systemd-run`, the console
  starts none, and the command is the way. Only one backup or restore runs on a host at a time, and while it does the
  host takes no other request but doctor. Each run has a deadline of 5 hours 45 minutes: at it the command starts
  everything again and records the run as interrupted, and the worker removes a run that outlived it. A run killed
  outright (with no chance to start things again) leaves the deployment's setup lock and its paused queues behind; the
  host's worker clears exactly those, the lock that run's own process held and the queues its record says it paused,
  and shows the run as interrupted. A setup lock any other process left behind stays: the console then says its holder
  is gone and shows the command that removes `.pi-dispatch-setup.lock` on that host. After a restore, doctor runs
  once the host's worker says it is back (30 seconds at most), so its result sees the worker.

The commands themselves, folded at the end of The rest of it as the fallback, run on the host in the deployment folder, as the
account the service runs as:

```bash
pi-dispatch backup /backups/2026-12-10          # stop, copy, check, start again
pi-dispatch backup /backups/2026-12-10 --check  # what would stop and be copied; changes nothing
pi-dispatch restore /backups/2026-12-10 --check  # what a restore would bring back; changes nothing
pi-dispatch restore /backups/2026-12-10          # put it back, start again, run doctor
```

Both take the deployment's setup lock, so neither runs beside an upgrade, a pi update or a settings change the console
asked for. [Stop, copy, start](#stop-copy-start) below is the same work by hand, for a host where the commands cannot
run; its two bolded rules are the ones the commands keep for you, because getting them wrong is silent.

## Back up

`pi-dispatch backup <folder>` makes `<folder>` itself, outside every store it copies, and then:

1. **Finds every store** in [What is stateful](#what-is-stateful), where this host keeps it: the `*_FILE` and `*_DIR`
   settings read from this shell and from the deployment's `.env`, as every command reads them. A setting that says
   one thing in the shell and another in the file refuses the backup, since the service runs the file's.
2. **Asks about running jobs.** It lists the jobs this host runs now and asks whether to stop the worker under them.
   With no terminal to ask (a cron job, a script) it refuses with the list, unless you pass `--drain` or `--yes`.
   `--drain` pauses this host's queues, waits for its running jobs to finish (`--drain-timeout`, 600 seconds by
   default), and resumes the queues it paused at the end, as `service restart --drain` does: once Valkey is started
   again, before the writers are.
   `--yes` stops the worker under them, as `pi-dispatch service stop` would.
   A job that only [waits in its sandbox](questions.md#a-sandbox-that-waits) for an answer is no running job: the backup says how many
   there are and waits for none. Stopping the worker closes them, and their questions stay open.
3. **Stops the writers** in this order: the worker, the receiver (its service, or the compose receiver container of
   this folder), the console, and the sandbox gateway's unit. It stops each through `pi-dispatch service stop` (the
   gateway through its own systemd unit) and waits until it has stopped. Then it looks at the process list, so a
   worker someone runs by hand in a terminal counts too. While any writer still runs, nothing is copied: the backup
   names it (with its process id) and starts again what it stopped. A writer that a system unit runs is named with
   the `sudo systemctl stop` line, since this command never runs a root command. A macOS worker of 5.7.0 or before
   that has run a job on a subscription connection, or had a plan's usage read, is started again by launchd as soon as
   it stops, so the backup says "the worker still runs 60 s after its stop" ([why, and what to do](service.md#control-the-worker)).
4. **Copies the Valkey volume**, on the host that runs this deployment's Valkey: the container `pi-dispatch up`
   started, compose's `valkey` of this folder, or the rootless Podman unit `pi-dispatch-valkey.service`, each only
   when it is provably this deployment's. It reads the dollar counters and the wait list first (for `restore
   --check`), stops Valkey, and streams the volume into `valkey.tgz` through `tar` in a short-lived container of the
   Valkey's own image.
5. **Copies the files**, each with its modification time and its mode kept, and records each one's size and sha256.
   The session store and the workspace checkpoints are left out unless you pass `--with-sessions`: they hold
   transcripts and whole workspaces, so taking them is a choice you make. The egress files rendered from the endpoint
   files (`model-endpoints.conf` and `egress-private/`) come along, since the proxy does not start without them.
6. **Writes `manifest.json`** (below), starts everything again in reverse (Valkey, the queues a drain paused, the
   gateway, the console, the receiver, the worker) and prints which entries are secret. Keep those encrypted, and never in a repository.

**The folder is the backup's own.** The command makes it, mode 0700, and refuses one that already exists, even an empty
one: a folder someone else made beforehand could hold a link where a file is about to be written, or be read while the
backup is written into it. Any folders above it that are missing are made 0700 too. A folder with no `manifest.json` is
not a backup: the command writes it last, and a run that stops partway (refused, failed, stopped by a signal) removes the
folder it made, whatever it had copied into it.

**Under `PI_BACKUP_DIR`, folders are checked like the deployment folder.** A backup or restore whose folder is under the
`PI_BACKUP_DIR` the deployment's `.env` names (the console's Back up now writes there) refuses unless that folder, and
every folder above it, can be changed by nobody but this account (or root): each one this account's or root's, none
writable by its group or others (a sticky folder like `/tmp` aside), the folders themselves never links, and any link on
the way this account's or root's. The console's own run holds any folder to that rule.

**Stopping it part way starts everything again.** A SIGTERM (a service manager's stop, its time limit), a SIGINT
(Ctrl-C) or the run's own `--deadline-ms <n>` stops the copy where it is. The command then removes the folder it made
(when no `manifest.json` is written yet), starts Valkey again where it stopped it, resumes the queues a drain paused, and
starts the writers again in reverse, before it exits with an error that says it was stopped. A volume being archived is
stopped with the run; one being restored is let finish first, since a volume half written must never be started on.

**On a fleet, each host backs up its own files.** The host that runs the deployment's Valkey takes the volume as well
(`scope: "full"`); every other host takes its files only (`scope: "files-only"`), and no host copies another's. A
`VALKEY_URL` naming another host is how a host knows it is not the Valkey's.

### What the manifest holds

| Field | What it holds |
|---|---|
| `format` | The manifest's format, 1. A restore refuses a higher one |
| `at` | When the copy was taken, UTC |
| `scope` | `full` on the host that runs the deployment's Valkey, `files-only` on the others |
| `host` | This worker's name (`PI_WORKER_NAME`, else the machine's) |
| `deployment` | The deployment folder it was taken from |
| `versions` | The pi-dispatch release that wrote it, the receiver and console releases found beside it, the triggers file's version, and the Valkey image |
| `entries` | One per file: its store, the path it was copied from, its archive name under `files/<store>/`, size, sha256, mode and modification time. The volume is the entry `valkey.tgz` |
| `secret` | The archive names of the entries that hold secrets: `.env`, the `*.pem` keys, `host-seal.key`, `console-tokens.json`, `subscription-auth/`, `mcp-auth/`, `agent-auth/` and `valkey.env` |
| `facts` | What `restore --check` judges against later: the deployment's dollar window counters and the held jobs (ids and targets, never a title) as Valkey held them |

`specs/interfaces.md` (`INT-BACKUP-MANIFEST`) has the exact shape.

## Restore

Run `pi-dispatch restore <folder> --check` first. It changes nothing. It refuses a backup that a newer release wrote
(upgrade this host first), one whose files do not match the manifest's sizes and checksums (it was changed or cut short
since), and one that holds a link, or a file or folder of another account's, anywhere a restore reads: it reads a
backup's own regular files and folders alone, never through a link. With `--expect-manifest <sha256>` it also refuses a
`manifest.json` whose sha256 is not that one (the console passes the manifest it showed you). Then it lists what this
backup brings back:

| What | How it is found |
|---|---|
| One-shots that fire again | A `once` trigger spent now (`on.disarmed`) whose entry in the backup's `triggers.json` is not spent: it fires again, and a real job costs real money |
| Automations that stay switched off | A trigger with [`"off": true`](triggers.md#a-name-and-switching-one-off) here now and without it in the backup's `triggers.json`, wherever it stands in either file: a schedule, a watch rule and a local event are found by their id, a comment trigger by its forge, and any other by what starts it, its labels included, and what it runs, else by its name. A second trigger in the backup that starts the same on the same event goes back off with it. It goes back switched off; switch it on afterwards if it should start runs again. One that is off in the backup comes back off |
| Included credits that close | The logins whose [credit that comes with a plan](subscription-auth.md#the-credit-that-comes-with-a-plan) is closed after the restore until you set its count, since what was spent after the backup is not in it |
| Automations off here that the backup does not show for certain | A trigger that is off here now and that the backup holds under none of those, or under its name alone. It may be newer than the backup, or changed so much since that the backup's one could not be told: that one comes back on, so look at Automations after the restore |
| Follow-ups that start again | An automation whose [follow-ups](follow-ups.md) the backup's `triggers.json` and `projects.json` start and this host's do not: turned off or put in shadow since, or a project that opted out since. Each is a paid run that starts by itself |
| Spend windows that under-count | The backup's counters for the deployment's day, week and month windows, against this host's own run records, as doctor's `dollars.window-reset` judges them |
| Held jobs that come back | Jobs held in the backup's wait list that are not held now |
| Run records newer than the backup | Kept as they are: a record is keyed by its job, and the newer one wins |
| Console tokens that stay revoked | Tokens in the backup's `console-tokens.json` that the current file no longer holds (revoked, or rotated to a new secret, since the backup), by name and role. They are not put back |

`pi-dispatch restore <folder>` then asks once more (no terminal: pass `--yes`), asks about running jobs as the backup
does (`--drain`, `--yes`), stops the writers in the same order and refuses while any still runs, puts the volume back,
puts each file back with its modification time (the `.env` first, so the other paths are read from it), starts
everything again in reverse and runs `pi-dispatch doctor`. Its paths are this host's: a backup restores into a clean
deployment folder as well as into the one it came from. A file whose store this host has no path for (an envelope,
say, where nothing sets `PI_ENVELOPE_FILE`) is left out and named, and the deployment pointer goes back only into the
folder the backup came from. The host's seal key goes back only on the host whose worker name the backup carries
(`host`): there it keeps the key the console pinned, so no secret has to be sealed again. On another host it is left
out and named, and that host makes its own at its next start, since two hosts must never hold one key.

**What a restore trusts.** The folder may change between the check and the restore (the drain can wait ten minutes),
so the restore does not trust the check alone:

- right before it writes anything, it reads `manifest.json` again and refuses (nothing changed, everything started
  again) if it hashes otherwise than it did, or than `--expect-manifest` says;
- each file is hashed as it is copied into a temporary file beside its target, through a descriptor that never follows
  a link, and is renamed into place only when its size and sha256 are the manifest's. The first one that is not stops
  the restore there: nothing more is put back, everything is started again, and the error says how many files were;
- the volume's archive is hashed through the very descriptor `tar` then reads, and must be a regular file only this
  account can write;
- a forge key goes back only as a `*.pem` directly in the deployment folder, or at a path the backup's `.env` or this
  deployment's names (`GITHUB_APP_PRIVATE_KEY_PATH`, `MERGE_APP_PRIVATE_KEY_PATH`). A path the manifest names that is
  neither refuses the restore before anything stops: a manifest written by someone else could name any file;
- the console tokens file goes back without the tokens revoked or rotated since the backup, and with the newer
  "end all sessions" generation of the two. Where this deployment has no tokens file, the backup's goes back whole; one
  that cannot be read as a tokens file refuses the restore, since what was revoked cannot be told.

A backup with a volume needs this deployment's Valkey on this host to restore it into. On a clean host, run
`pi-dispatch up` first (it makes an empty one), or pass `--files-only` to put back the files alone.

A restore does not start the egress proxy again, and a running one keeps the lists it was started with. After a restore that put back
an egress list, run `docker restart pi-dispatch-egress-proxy` (on rootless Podman `systemctl --user restart
pi-dispatch-egress-proxy.service`). That cuts the connections of running jobs. `pi-dispatch up` does not do it: it leaves a running proxy alone.

After a restore, read what doctor says, and act on the `--check` lines: diff the restored `triggers.json` against the
spent marks you want to keep, and put back what a reset spend window lost
([When a counter resets](costs.md#when-a-counter-resets)).

## What is stateful

| Store | Default location | Moved by | What you lose without it |
|---|---|---|---|
| Run history | `~/.pi-dispatch/logs` | `PI_LOGS_DIR` | Every past run: the panel's history, the console's Runs and Spend, `dispatch_costs`, the what-if repricing, and cron's "since last run" |
| Console audit trail | `<PI_LOGS_DIR>/console-audit/` | `PI_LOGS_DIR` (kept for `PI_CONSOLE_AUDIT_RETENTION_DAYS`) | The hash-chained record of what was done in the console. Restore whole month files: one cut short reads as a broken chain |
| Allocation audit | `<PI_LOGS_DIR>/allocations/` | `PI_LOGS_DIR` | The record of each priorities plan applied. The plan in force is in Valkey (`alloc:plan`) |
| Council audit | `<PI_LOGS_DIR>/councils/` | `PI_LOGS_DIR` | What a project's [council](council.md#let-it-decide) settled itself, a line before each and one after it, and when one went back to shadow. Only where a council decides. Its `seen.json` is no part of a backup: it says what this host last saw of Valkey, so that an older one is found |
| Learning automations' starts | `<PI_LOGS_DIR>/dispatcher-starts/` | `PI_LOGS_DIR` | The record of each run a [learning automation](dispatchers.md) started, one line before each. Ids and names only |
| Roadmap audit | `<PI_LOGS_DIR>/roadmaps/` | `PI_LOGS_DIR` | The record of each roadmap change, written before the change. The roadmap in force is in Valkey (`roadmap:<project>`) |
| Project views audit | `<PI_LOGS_DIR>/project-views/` | `PI_LOGS_DIR` | The record of each change to a [project's views](project-views.md), written before the change: which view, what was done and who did it, never its words. The views in force are in Valkey (`project-views:<project>`) |
| Resident records | `<PI_LOGS_DIR>/residents/` | `PI_LOGS_DIR` (kept for `PI_LOG_RETENTION_DAYS`) | One record and one log per resident segment (`<name>.s<n>.json` and `.log`, a model-side record with its segment's hold), and the resident audit file in `residents/audit/` (each start, stop, pause, resume, proxy re-attach, token renewal and withdrawal, by UTC month). History only: a resident runs again without them, and the newest record of each resident is never pruned, so its segments keep counting up |
| Job lifecycle feed | `<PI_LOGS_DIR>/lifecycle/` | `PI_LOGS_DIR` (kept for `PI_LOG_RETENTION_DAYS`) | History only: one file per UTC day of what happened to each job, for a reader on this host ([lifecycle feed](lifecycle-feed.md)). Nothing needs it to restore: without it the feed starts again at the next line written |
| Run artifacts | `~/.pi-dispatch/artifacts` | `PI_ARTIFACTS_DIR` (kept for `PI_ARTIFACTS_RETENTION_DAYS`) | The files forge jobs kept in `/artifacts` (screenshots, reports, logs), one folder per run with its `manifest.json`, which the run page lists and serves ([artifacts](artifacts.md)), and under `.residents/<name>/` each resident's pages, the latest copy of each file its `/pages` folder holds (issue #1162), and under `.weeks/` [one picture a week of each project](progress.md) with parts, kept for a year (issue #1668), and under `.asks/` the pictures of an [always-on automation's](residents.md#a-picture-or-a-table-with-a-question) open questions (issue #1704): without them a question says that its picture is gone, and can still be answered. **Under `.given/` stand the files a person gave a task** ([What a task was given](work.md#give-a-task-something), issue #1895), one folder a file. They are kept nowhere else, so back them up: without them a run is told that they are gone, and a person has to add them again. They are what that person sent, apart from pictures, whose camera data is taken out. The rest is agent output: text files are cleaned of the job's or the resident's secrets, images and other files are kept as written. The run records still say how many each run kept |
| Resident answers | `<PI_RESIDENTS_DIR>/<name>/inbox.seq` and `inbox/` | `PI_RESIDENTS_DIR` | The counter that numbers each answer a person gave a resident's question, and the answers delivered to its read-only `/inbox` (issue #1166), each with the photo that went with it (issue #1653). Valkey keeps the same number (`resident:inbox-seq:*`), and the worker goes on from the higher of the two. Restore at least one of them with the resident's own `folder`: a resident may keep the highest number it acted on, and one that started again would hand it new answers under numbers it already acted on. The answers themselves are in `run:question:*`, and one already delivered is not written again |
| Resident messages | `<PI_RESIDENTS_DIR>/<name>/messages.seq`, `inbox/messages`, `inbox/items` and `inbox/outbox.json` | `PI_RESIDENTS_DIR` | The counter that numbers each message its worker delivers to a resident, the folder under its `/inbox` its messages land in (issue #1266), the one the items its worker read for it land in (issue #1263: each item's text as the forge said it at the read, a 0444 file per outbox entry, a day of them and the newest 50, nowhere else kept; lost, an item is read again when asked again), and the worker's answer to its `/pages/outbox.json`. Restore the counter with the resident's `folder` and `inbox.seq`, for the same reason. The messages themselves are in `resident:msg:*`, and one already delivered is not written again; the answer is written again at the next read of the outbox |
| Dollars taken | `<PI_LOGS_DIR>/dollars/` | `PI_LOGS_DIR` (kept 40 days) | What each try of a job took from the dollar windows, one small file each. The console adds them up when it puts a lost spend counter back ([costs](costs.md#when-a-counter-resets)); without them that button refuses for the windows with runs in them |
| Touch outbox | `<PI_LOGS_DIR>/touch-outbox/` | `PI_LOGS_DIR` | Interventions (an answer, an approval, a re-run, a steer, a cancel) not yet published to Valkey for the [zero-touch](zero-touch.md) report |
| Zero touch fix outcomes | `<PI_LOGS_DIR>/zero-touch-outcomes/` | `PI_LOGS_DIR` | How a fix's change ended, kept by the console only while Valkey has not taken its accounting. Without it a settle goes back to the file's bytes for that fix, as before 2026-11-25 ([zero-touch](zero-touch.md#fix-a-recurring-cause)) |
| Settings overlay | `~/.pi-dispatch/settings.json` | `PI_SETTINGS_FILE` | Every cap you tuned from the panel. **Losing it does not stop jobs, it widens them.** See below |
| Subscription credentials | `subscription-auth/` beside the settings file | `PI_AUTH_STORE_DIR` | The subscription logins this host holds. Secret: back it up encrypted, like `.env` |
| MCP sign-ins | `mcp-auth/` beside the settings file | beside `PI_AUTH_STORE_DIR` | This host's [sign-ins to MCP servers](mcp.md#sign-in-to-a-server), one file each. Secret, as above. Restore it on one machine only: a vendor that replaces the sign-in at each renewal ends the copy. If one is lost or ended, sign in again |
| Auth connections | (none: set it) | `PI_AUTH_CONNECTIONS_FILE` | Which subscription connections exist |
| Triggers | `./triggers.json` | `PI_TRIGGERS_FILE` | The trigger set, **and the one-shot disarm marks** (`on.disarmed`), and the file's other blocks: `secretBundles`, `modelRoles`, `answerRules`, `standingAnswers`, `zeroTouch`, `watchSources` and `residents`. Two kinds of process write this file: the panel or the console, and the worker |
| The machines of Valkey | `./valkey-machines.json` beside `triggers.json` | (fixed: beside `PI_TRIGGERS_FILE`) | On the machine that has Valkey: which machines have a [password of their own](secrets.md#a-password-for-each-machine) (issue #1762), 0600, a hash of each and never one itself, and for a day when a machine's line was used. Valkey forgets its users at a restart, and this machine's worker and console give them back from this file. **Losing it shuts those machines out** at Valkey's next restart, until each joins again. One from an older backup lets a machine in again that was taken off since: take it off once more. |
| The files copies replaced | `triggers.json.before-copy-<16 hex>-<16 hex>` beside `triggers.json` | (fixed: beside `PI_TRIGGERS_FILE`) | Where a person copied another machine's triggers file over this one from the console ([multi-host](multi-host.md#2-divergent-triggers-files-freeze-cron-rather-than-fighting-over-it)), the file each copy replaced, named by the first 16 hex of its digest, the newest four. Read only by Put back, while the file is still that copy. Back them up with `triggers.json` if you want that way back after a restore. |
| Starters | `./starters/` beside `triggers.json` | (fixed: beside `PI_TRIGGERS_FILE`) | One folder per applied [starter](starters.md): its flows, which its triggers' `skillsDir` names, its desks' instructions, its ledger `applied.json`, which its Undo, upgrade and state read, and `.previous/`, what its last upgrade replaced, which its Roll back reads. **Losing it refuses the worker's start** while a trigger names one of its folders; restore it with `triggers.json` |
| Portfolio manager | `./portfolio-manager/` beside `triggers.json` | (fixed: beside `PI_TRIGGERS_FILE`) | Only where the console [set it up](portfolio-manager.md): its flow, and the priorities you wrote. **Losing it refuses the worker's start** while its schedule names the folder; restore it with `triggers.json`, or set it up again |
| Pause windows | `./pause-windows.json` | `PI_PAUSE_WINDOWS_FILE` | Quiet hours |
| Scoped limits | `./scoped-limits.json` | `PI_SCOPED_LIMITS_FILE` | Per repo and per folder caps, and per scope concurrency |
| Projects | `./projects.json` | `PI_PROJECTS_FILE` | Which repos and folders form a project. Run records keep the project id either way |
| Allocation envelope | (none: set it) | `PI_ENVELOPE_FILE` | The dollar total and the floors a priorities plan splits inside. **Losing it refuses the worker's start** while the key names it; unset, delegation is off. The applied split itself lives in Valkey (`alloc:plan`), the audit in `PI_LOGS_DIR/allocations/` |
| Subscriptions | `./subscriptions.json` | `PI_SUBSCRIPTIONS_FILE` | The plan prices the cost analytics read. Nothing about routing or spend enforcement |
| Staged pi packages | `./pi-packages.json` | `PI_PACKAGES_FILE` | Which packages a job may load |
| Global pi overlay | (none: set it) | `PI_GLOBAL_PI_DIR` | Every job's overlay: `models.json`, extensions, skills and the staged `packages/`, with each package's way back for Undo in `packages/.undo` |
| Egress allowlist | `./egress-allowlist.conf` | (path is passed to the proxy) | The egress policy |
| Egress blocklist | `./egress-blocklist.conf` | (path is passed to the proxy) | The hosts no job may reach, whatever list allows them (issue #1416). Lost, nothing is blocked for everyone |
| Model endpoints | `./model-endpoints.json` | `PI_MODEL_ENDPOINTS_FILE` | The local or LAN model servers a job may reach, and their slots. `model-endpoints.conf` beside it is rendered from it |
| Private endpoints | `./private-endpoints.json` | `PI_PRIVATE_ENDPOINTS_FILE` | The hosts on your network that only the jobs of triggers naming them may reach, and their slots. `egress-private/` beside it holds the proxy's rules rendered from it (`private-endpoints.conf`, written again by `pi-dispatch egress render`) and the shipped grant helper (`endpoint-grant`, which `init` writes when it is missing and `up` puts back when it differs). `egress-grants/` is not a store: it holds one grant per running job, written and removed by the worker, so it needs no backup and a restored copy grants nothing a running job does not have |
| Model proposals | `./model-proposals.json` | (fixed) | The model proposal settings |
| Host seal key | `./host-seal.key` | (fixed) | This host's private key the console seals secret values to (issue #1293), 0600, made by the worker at its first start. Never copy it to another host. Lost, the next start makes a new one, and the console seals the next value to it, saying on its own line that the host's key changed; nothing sealed to the old one can be opened, which is the point. `pi-dispatch backup` takes it as a secret entry, and `restore` puts it back only on the host whose name the backup carries |
| Upgrade record | `./.pi-dispatch-upgrade.json` | (fixed) | The exact versions the console's last Upgrade of this host replaced and installed (issue #1293), 0600, which its Undo puts back. Lost, the Undo is refused and the next Upgrade writes it again. `pi-dispatch backup` takes it, so an Undo still works after a restore |
| How the machine got ready | `./setup-ready.json`, `./setup-listen.json` | (fixed) | The one yes of `up --console` and how the queue, the proxy, the worker, the job image and then the receiver stand (issue #1762), 0600, no secret. Lost, the console starts nothing by itself any more and Set up is the list of steps |
| The setup talk | `./setup-talk.json` | (fixed) | What was said while setting up: the name Home greets you by, what pi may do and where the work lives (issue #1762), 0600, no key. Lost, a deployment that is set up loses the name alone, and one that is not starts the talk again |
| The setup talk's Undo | `./setup-talk-undo.json` | (fixed) | The projects, limits and triggers files as they were before Set it up (issue #1762), 0600, for its Undo. Lost, that Undo is refused. Do not put an old copy back |
| Images it may remove | `./.pi-dispatch-images.json` | (fixed) | The ids of the images `pi-dispatch up` or `doctor --fix` pulled on this machine, and of those a person ticked to let pi-dispatch remove (issue #1422), 0600. No secret. Lost, nothing is removed that should stay: the machine only stops cleaning up those images until one is pulled or ticked again. `pi-dispatch backup` takes it, and `restore` puts it back only on the host whose name the backup carries |
| Change under way | `./.pi-dispatch-machine.json` | (fixed) | The rename or the retirement this machine is in the middle of (issue #1361), 0600, there for minutes. Never back it up or put it back: an old copy would start that change again. If it stays, run `pi-dispatch machine finish` in this folder |
| A change of Valkey's address under way | `./.pi-dispatch-valkey-listen.json` | (fixed) | What the change of the address Valkey listens on was before it (issue #1361), 0600, there only while one runs or after one that was cut short. No password in it. Not in a backup |
| The fleet upgrade confirmed here | `./.pi-dispatch-fleet-upgrade.json` | (fixed) | Which fleet upgrade this console may drive (issue #1361), 0600, no secret. Lost, the upgrade stands still until a person goes on with it |
| Valkey volume record | `./.pi-dispatch-valkey-volume.json` | (fixed) | Which unlabelled `pi-dispatch-valkey-data` volume this folder adopted: its name and creation time, no secret, written by `pi-dispatch up` (or `/dispatch setup`) when it adopted one. Lost, the next `up` asks to adopt the volume again, a question `--yes` does not answer |
| Credentials | `./.env` | (read by your service manager) | Every secret and every path. Back this up separately and encrypted, and never into a repository. On rootless Podman, `~/.config/pi-dispatch/valkey.env` holds the Valkey's password too, which `pi-dispatch service install` writes again from `.env` |
| Console tokens | `./console-tokens.json` | `PI_CONSOLE_TOKENS_FILE` | Every console sign-in and agent token. It holds hashes, never a token, so it cannot be rebuilt: lost, every token is minted again |
| Seal key pins | `console-seal-pins.json`, beside the console tokens file | Follows `PI_CONSOLE_TOKENS_FILE` | The seal key id this console saw first for each host, which a secret or a sign-in's answer is sealed to only after a person confirms a change. Public ids, no secret. **Restoring an old copy** makes a key rotated since then read as changed, behind a danger confirm, until a person confirms it; removing the file makes the next key the console sees its first. |
| Remembered devices | `console-devices/`, beside the console tokens file | Follows `PI_CONSOLE_TOKENS_FILE` | Which browsers stay signed in. It holds hashes, never a cookie, so a copy signs no one in. **Restoring an old copy can bring back a device that was removed since it was made**, so after a restore, remove the folder and let every browser sign in again. `pi-dispatch backup` leaves it out for that reason |
| Session transcripts | **no default** | `PI_SESSIONS_DIR` | Resumable sessions. The most PII bearing thing here: issue text, file contents, tool output, the agent's own reasoning. Back it up only if you accept that |
| Workspace checkpoints | `<PI_SESSIONS_DIR>/.checkpoints` | `PI_CHECKPOINTS_DIR` | Crash recovery of [durable runs](durable-runs.md). As PII bearing as the transcripts: back it up only with them |
| Fork sources | `<PI_SESSIONS_DIR>/.fork-sources` | follows `PI_SESSIONS_DIR` | Forking a finished run, for seven days. Transcripts too. A session key's own forks sit in its `forks/` folder |
| GitHub App key | `./github-app-<slug>.pem` | `GITHUB_APP_PRIVATE_KEY_PATH` | Forge authentication |
| Merge identity key | `./merge-app-<slug>.pem` | `MERGE_APP_PRIVATE_KEY_PATH` | Merging under a merge grant in merge mode (issue #834); without it, every such grant leaves its pull requests for a person |
| Sandbox hosts | `./sandbox-hosts.json`, on the console host | `PI_SANDBOX_HOSTS_FILE` | The hosts approved for sandboxes: each one's terminal target, set on its Fleet host page |
| Sandbox gateways | `./sandbox-gateways.json`, on the console host | `PI_SANDBOX_GATEWAYS_FILE` | The browser gateways enrolled for [sandbox attachment](sandbox-gateway.md). Absent turns attachment off |
| Opener hosts | `~/.config/pi-dispatch/opener/hosts.json`, on each machine that opens sandboxes | `XDG_CONFIG_HOME` | The host configuration the native opener approved |
| Deployment pointer | `~/.pi/agent/pi-dispatch-deployment.json` | `PI_DISPATCH_DEPLOYMENT_FILE` (`PI_CODING_AGENT_DIR` moves its folder) | Which deployment folder `/dispatch` and the console manage. `/dispatch setup` writes it again |
| Queue and counters | Docker volume | `VALKEY_URL` | Every key family [listed below](#what-the-valkey-volume-holds): the waiting queue, the job, token and dollar counters, the pause flag, delivery dedup, held and parked runs, the host registry, the run mirror, and the live transcripts (redacted, gone 24 hours after each run, none with `PI_LIVE_TRANSCRIPTS=0`). A forge job's queue data holds issue text for 31 days, so a backup of this volume is personal data. **A reset or an older copy reopens every cap** for the rest of its window, and doctor notices that for the deployment's dollar windows only (`dollars.window-reset`) |

The Valkey volume is `pi-dispatch-valkey-data` when you started it with `pi-dispatch up`, and
`valkey-data` (Compose prefixes it with the project name) when you started it with
`deploy/docker-compose.yml`. Both run with `--appendonly yes`, so the queue already survives a
reboot on its own. On the rootless Podman venue the Quadlet unit (`pi-dispatch-valkey.service`) uses the same
`pi-dispatch-valkey-data` volume in that account's own store. The unit runs its container with `--rm`, so there is no
stopped container to `docker start` again; step 6 starts the unit instead. For step 4, as that account,
```bash
systemctl --user stop pi-dispatch-valkey
podman run --rm -v pi-dispatch-valkey-data:/data -v "$PWD":/backup:z docker.io/library/alpine \
  tar czf /backup/valkey.tgz -C /data .
```
The image name is fully qualified because rootless Podman may refuse or prompt on a short one, and `:z` lets the
container write into this directory on an SELinux-enforcing host.

### What the Valkey volume holds

Every key pi-dispatch writes, by family. A family marked as a display can be deleted while the fleet runs and every job
behaves as before; the rest is state that a lost or older volume takes with it.

| Keys | What they hold |
|---|---|
| `bull:*` | BullMQ's queue: every waiting, delayed and finished job (a forge job's data holds issue text for 31 days), the cron schedulers, the pause flag, and a delivery's job id, which is what refuses a redelivery |
| `budget:*` | The spend counters: jobs per day, week and month (`budget:<day>`, `budget:w:`, `budget:m:`, and `budget:s:` per scoped-limits row), tokens per day (`budget:t:`), and dollars (`budget:usd:`, with `budget:usd:s:` for a repo, folder or project row and `budget:usd:mdl:` for a model row) |
| `counter-restore:usd` | A spend counter being put back from Spend: that attempt's own mark, 5 minutes. Ephemeral: with it lost, nothing is written and a person looks again |
| `run:budget:*` | Each durable run's dollar holds, so a recovery never reserves, settles or gives back one twice |
| `roadmap-drive:stop` | Every project's roadmap drive stopped: no drive starts a run until a person resumes it. **Back it up**: a lost one lets drive start runs again that someone stopped |
| `roadmap-due`, `roadmap-daily`, `roadmap-rested` | When a roadmap is due, the last daily hour it was updated for, and when its automation was last seen [switched off](triggers.md#a-name-and-switching-one-off) (issue #1359). Lost, the next event or the next day makes them again, and a daily hour that passed today while the automation was off is not known as one, so switching it on the same day may start one update |
| `roadmap:*:answers` | What was chosen for each request of a project's roadmap that no longer waits (issue #1242): a digest of the request, `apply` or `keep`, whether a person or an agent chose, and when, for 35 days. The project's [council](council.md#the-roadmaps-requests) is measured by it. Lost, those requests count neither for nor against a council |
| `roadmap:*:decisions` | What a project's goal waits for (issue #1573): the last update's [decisions](roadmaps.md#what-a-goal-waits-for), and the newest 100 answers with who gave each and when. No expiry. **Back it up**: with it lost, the next update asks again what was decided |
| `roadmap:*:asks` | A person's asks of the host that keeps a project's roadmap (issue #1294): add an item its last read does not hold, or make a new issue and add it; a make's title and description while it waits, and each settled ask's answer for the Roadmap tab. The key expires 30 minutes after its last write. Ephemeral: a lost ask places nothing, and the person asks again (an issue a make already opened stays on the forge, and in the roadmap's audit file) |
| `roadmap:*:plans` | A person's goals as several tasks (issue #1310, [the delivery chain](workflows.md#the-delivery-chain)): each plan's record, its issues, their order and places, who confirmed it, what it moved by itself and its state, and the goal's words; a task's own words only until its issue is made. Kept 30 days after a plan ended, at most 20 a project. **Back it up**: a lost plan stops keeping its goal moving, and its record is gone from the Roadmap; its issues stay on the forge and on the lanes |
| `project-views:*` | A [project's views](project-views.md) (issue #1328): the adopted ones with who made each, which one the project opens with, and the repository its view files are read from. **Back it up**: an adopted view is kept nowhere else |
| `project-views:*:proposals` | The views agents, jobs and always-on automations proposed, at most 20 a project, each for 30 days. Lost, whoever proposed one proposes it again; an always-on automation does so only once its view changes |
| `project-views:*:files` | The view files of the chosen repository as they were last read, with their commit. Derived: the worker reads them again within minutes |
| `project-views:*:pages` | The pages people adopted for [custom views](project-views.md#a-page-of-your-own) (issue #1329), each by its hash. **Back it up** with `project-views:*`: a view whose page is lost draws nothing, and its run's file may be gone |
| `project-views:*:file-pages` | The same of the chosen repository's own pages. Derived: read again with its files |
| `project-views:*:opens` | How often each custom view was opened. Lost, the counts start again |
| `project-views-lock:*`, `project-views-reading:*` | One change to a project's views at a time (10 seconds), and which machine reads its repository's files (5 minutes). Ephemeral |
| `project-views-projects` | Which projects have views, and since when no projects file names one: its views go a week later. Lost, the views of a project that is already gone stay until someone removes them |
| `resident:views:*` | What each always-on automation last proposed of its project's views, so that the same file read again asks nothing. Lost, it proposes them once more |
| `roadmap-lists`, `roadmap-list:*` | The [central lists](roadmaps.md#central-lists): every list's id, each list's declaration (`roadmap-list:<id>:config`: its name, projects, goals, Now limit and the notes of projects that went), and its roadmap, pins, log and who put each item of its Now there, as a project's. **Back them up**: a list is declared by a person and kept nowhere else, so a lost one is declared again by hand and its lanes start empty; the audit files in `roadmaps/` keep what each change was. The hourly edit counts (`roadmap-list:<id>:edits:<hour>`) expire in two hours |
| `goals:all`, `goals:items`, `goals:sorted` | The [goals](goals.md) somebody made or changed, the task each person gave to one, and in which projects somebody sorts tasks by goal. **Back them up**: they are kept nowhere else. Lost, the goals of `projects.json` and of open plans come back as they are there, and the rest is gone |
| `goals:done`, `goals:events`, `goals:events:*`, `goals:slack:*` | What finished for each goal and what it cost (400 days), what happened to the goals (the newest 1000 lines, and 200 a goal), and each goal's slack a day (400 days). **Back them up**: pi-dispatch keeps this history nowhere else |
| `goals:pi`, `goals:pi:no` | What pi may do to the goals without asking, and which of its changes somebody did not want (30 days). **Back them up**: lost, the switches are as they ship, so pi looks by itself and gives tasks a goal without asking, and it may propose again what was left out |
| `goals:drafts*` | What pi proposed about the goals and did alone, with what an Undo of it needs (a week). Lost, a proposal is gone and what pi did stays, without its one Undo |
| `goals:pi:last`, `goals:pi:tick`, `goals:pi:day:*` | What pi saw at its last look, which worker asks for the next one, and how many it began that day. Lost, pi may look once more than it would have |
| `goals:now`, `goals:rev`, `goals:look` | How each goal stood at the last look, a count of the writes, and which worker looks now. Lost, the next look keeps how the goals stand then, and what happened in between has no line |
| `roadmap-list-lock:*` | One write to a list at a time, 10 seconds. Ephemeral |
| `resident:paused` | Each resident stopped by a stored pause: a person's, an exit 2's or a crash loop's. **Back it up**: a lost one restarts a resident a person paused |
| `resident:budget-days:*`, `resident:budget:*` | A model-side resident's UTC days that still hold a dollar hold, and each day's holds (the run budget ledger's shape, plus `c<seq>`, what a settled hold settled at, and `spent`, which keeps the rest of a spent day keyless). **Back them up**, as `run:budget:*`: a lost day reopens that resident's day hold, and a lost listed day leaves its held hold for no one to settle |
| `resident:lease:*`, `resident:gen:*` | Which worker runs each resident, for 30 seconds at a time, and the counter that numbers its holders. Ephemeral: a lost lease is taken again within a tick, and a lost counter starts again, since the lease's random part still tells holders apart |
| `resident:inbox-seq:*` | The highest number given to an answer and to a message of each resident (issue #1761). **Back it up**: lost together with the counter files in the residents' folder, a resident that keeps the highest number it acted on skips its next answers |
| `resident:elsewhere:*` | A note a worker leaves while it finds a resident's lease held under its own name by another process (a minute), from which doctor and the console tell two workers carrying one name from a worker's own restart. Ephemeral: the next tick writes it again |
| `chat:in`, `chat:out:*`, `chat:turn:*` | The [Assistant](fleet-chat.md)'s messages on their way: what a person asked (`chat:in`, the last 1000), each answer as it streams (an hour after its last part) and which person and conversation a turn is (an hour). Ephemeral: a lost one ends the answer in flight, and the person asks again |
| `chat:convs:*`, `chat:meta:*`, `chat:msgs:*`, `chat:waiting:*`, `chat:ask:*` | Each person's Assistant conversations (issue #1191): their newest 50 by last use, each one's title and whether text from outside entered it, and its newest 200 messages, each kept 90 days after its last use; since #1221 each conversation's count of cards still waiting, which the next answer or note counts again; and since #1235 each form card the console made, which a person's answer is judged against (a lost one leaves that card unanswerable; the Assistant can ask again). Back them up if people want their past conversations: a lost one loses those, and nothing else changes |
| `chat:card:*`, `chat:answered:*` | The [Assistant](fleet-chat.md#answering-for-you)'s answer cards (issue #1292): each card's exact answer and whether it was sent, kept 90 days, and who answered a run or a question through the Assistant, which the run page and a resident's page say, kept 90 days. A lost card cannot be confirmed (the Assistant can draft it again); a lost `chat:answered` key costs those pages their words, and the audit log still names the person and the conversation |
| `requests:handled:*` | Who answered, reported or took a request away for a person, or withdrew it with a reason, for whom, why and where the work was done (issue #1736): one a request and the newest 10 of a task, for 90 days. A display: lost, its run and its task no longer say it, and the audit log still does |
| `given:*` | What a person gave a task (issue #1895): each text, who added it and when, who wrote it, which runs read it, and of each file the name, size, digest and the machine that has it under `.given/`. Kept as long as the task's own record. Also files on their way to that machine, for an hour at most. A text stands nowhere else: lost, a person adds it again |
| `todo:tasks:*` | Which tasks were made from a To do, or got its words (issue #1860), for a year after the last. A display: lost, the To do names them no longer, and the tasks are as they were |
| `requests:day:*` | How many answers each session sent for a person today, and the most their runs may cost (issue #1736), for 3 days. Lost, the limits of a grant begin again for that day |
| `resident:restart:*` | A person's ask to restart a resident (issue #1191), waiting for its worker's next tick (2 minutes at most). Ephemeral: a lost ask restarts nothing, and the person asks again |
| `resident:status:*`, `resident:segments:*` | What each resident's worker last said (a day), and its newest 20 segments (35 days). Derived: the next tick writes the status again, and the records on the resident's host keep the segments |
| `resident:page:*` | Each resident's living page (issue #1164): its `page.json` as the worker last judged it, the time it read it and, after a refusal, the reason (35 days on each write, deleted when the entry or its `pages` goes). Derived: the worker reads the resident's `/pages/page.json` again every minute |
| `resident:msg:*`, `resident:msgs:*` | Residents' messages (issue #1266): each message from a person or a resident with its text and state (35 days from its last write), each resident's thread of its newest 200 and a counter its changes raise (35 days), and each resident's and pair's messages this hour (2 hours). A delivered message is also a file in its resident's `/inbox/messages`; nothing else keeps a copy, and no run record holds one. Lost with the volume, a message not yet delivered never is, and every thread loses its messages. A copy of the volume holds their text, a person's or a resident's own words, for as long as the copy is kept |
| `resident:outbox:*` | What its worker settled each entry of a resident's outbox as (sent, refused, or since issue #1263 an item read), so an entry read again is never sent or read twice; written in the same script as the message it settles, and pruned to the ids the outbox lists (at most 16). No time to live: it lasts while the outbox may list the id, and goes with the outbox file, when the entry drops `messages`, or when it is removed. **Back it up** with `resident:msg:*`: lost, an outbox entry still in a resident's `/pages` could be sent again (a second answer to one message is still refused, `already-answered`) |
| `resident:audit:*`, `resident:audit-hosts` | A copy of the audit rows each worker keeps of its always-on automations (issue #1382), for the [audit log](console.md) of any machine: ids, names, times and digests of the newest 5,000 rows a machine, for 35 days or its shorter `PI_LOG_RETENTION_DAYS`, and when each worker last copied. Derived: the files under `<logs>/residents/audit/` are the record, and a lost copy is written again from them within a minute |
| `resident:reads:*` | The item reads a resident's worker took for it each UTC hour, its refusals before any forge call among them (issue #1263, 2 hours): a count, never an item's text. Ephemeral: a lost count only lets that hour read again |
| `resident:notes:*` | For a resident that may propose notes (issue #1317): how many of its notes were kept today, how many files were judged, the digest of its last `notes.json` and what became of each note in it (40 days). A count and closed words, never a note's text. Ephemeral: a lost record only lets it propose three more that day |
| `run:approval:*` | Approval requests and their decisions, and the list of the ones nobody ended yet |
| `run:protected:*` | Changes to protected files a person approved and the worker committed ([issue #1571](merge-grant.md#changes-to-protected-files)): per branch, who approved which commit and the blob id of each file before and after, 180 days from the last write, and which branch a pull request is on. No line of a file. Lost with the volume, Take it back is gone and the merge gate sends those files to a person again. Beside it, how many patches in a row went back to pi (a day), which worker writes to a branch now (2 minutes) and the branches with a push whose end was not seen yet |
| `run:question:*` | The questions skills asked (issue #917): one record per item, flow and key with its state, its private copy of the question and any answer, for a [To do](questions.md#a-to-do) also its steps, who ticked which, its cost, a hold until a day with who moved that day, and what a person reported (issue #1470), and the questions residents ask on their living pages (issue #1166), one record per resident and key, with who answered and when it was delivered; the open ids of each item, and each resident's open, answered and delivered ids, the residents' open ids beside every open id (`run:question:open:resident`) and one hash per resident (`run:question:resident:<sha>`: a counter its writes raise, and the questions it opened this hour), the photos a person added to a report (`run:question:photo:<id>`, up to 2 MB each, and `run:question:photos`, which counts them to 100 MB; issue #1475), the [pictures that came with a task](work.md#pictures-with-a-task) beside them and in the same count (`run:question:photo:task-<id>`, an hour while no task has them, a day once pi drafted from them, and then as long as its work record; issue #1697), the decision keys (`run:question:decision:<sha>`, the record each answering job answered, so a retried answer finds it), and the console's, expiry's and item checks' indexes. A terminal record expires a day past a job's 31 days; an answered one and its decision key at most 30 days past the answer plus that; an open one never. A lost volume drops every open question, and a run that asked shows its question's state as unknown |
| `run:question:pause:*` | The sandboxes that wait paused for an answer (issue #1567): where each stands, until when and on which host (a minute, written again while it waits; 14 days once it ended), a person's Keep or Free for 5 minutes, that an answer was taken by the run that waited (14 days), which question a run waits on, and what a run that waits had used so far, so that a worker that died leaves its record. Closed words, times, ids and a lock's name, never a word of a question or an answer. Nothing to restore: every sandbox is closed when its worker stops, and its question stays open in its own record |
| `run:checkpoint:*`, `run:recover:*` | Where each durable run's latest checkpoint is, and the recoveries queued or claimed |
| `run:steer:*`, `run:inbox:*`, `run:await:*`, `run:held:*` | Steering: each running job's inbox (an hour, and three days while its run sleeps or waits to go on), the targets a comment can reach, and answers held for a run that is parking |
| `run:messages:*` | Who sent each message a run got, when, when pi read it and how it ended (issue #1603), never a word of it: kept as long as the run's record is listed. A display |
| `run:spent:*`, `run:step-times:*` | What a run at work has spent so far (8 days from the last amount), and how long each step of a skill took the last time it ran to its end (35 days) (issue #1603). A display: a run settles from its own last line, never from this |
| `run:live:*`, `run:progress:*`, `run:steps:*`, `run:no-step:*`, `run:tools:*` | The live transcript (redacted, 24 hours), the progress summary and the declared steps of each run (24 hours after it ends), since when a run at work has taken no step and what keeps it going (from an hour on, issue #1634; 5 minutes), and the last failed tool calls of each run (kept as long as its record is listed). A display |
| `wait:*` | Jobs held on `run.waitFor` or on a dated request (`pi:after:`), their dedup and dated leases, that a job's own conditions cleared, the held dated jobs of each item, when a dated hold of an item last ended because its labels went or was last woken, the check slots, a person's Start now for a held job (`wait:start:<id>`, a day), and when a waiting job was last asked for by a request that joined it (`wait:asked:<id>`, 31 days past the moment it waits for, at most a year, issue #1309). Lost, a job whose issue closed while it waited is judged by its first request alone, so one asked for again after the close can be dropped |
| `defer:job:*` | Why each deferred job waits. A display |
| `pause:held:*` | When the pause window over everything that held a review or a council ends, for a day after it. Lost, their 6 hours count from when they were asked |
| `cancel:*` | Cancel requests and their acknowledgements |
| `slot:*` | Fleet-wide slots: a scoped-limits row's `concurrent`, a model endpoint's slots, and each named lock's holder (`slot:s:<hash of lock:name>:0`, issue #1394) |
| `lock:*` | Named locks' lines (issue #1394): the jobs waiting for each lock, oldest first, and when each first met it (7 days after the last ask). Ephemeral: a lost line rebuilds as the waiting jobs ask again, each by its own age, and only their wait clocks start over |
| `watch:*` | Watch rules' findings, boards, fingerprints and daily counts, the issues a rule opened, and when a rule was last seen switched off (`watch:issue:rested`), from which an issue's quiet spell counts |
| `health:*` | [Health targets](watch.md#health-targets): each target's last answer, since when it is off or unknown, how long it has been met and how long its branch is red (`health:state:*`, 35 days after its last look), one mark per target and interval so one worker measures it (`health:claim:*`), one per target whose probe a live worker can run (`health:able:*`, 3 minutes), and what the repair record would have started and how that compared with what people started (`health:repair:*`, 35 days). Lost, the next look measures again: an issue then waits its whole quiet time once more, and a red branch counts from its current commit's own failure |
| `dispatcher:*` | Each dispatcher's journal of decisions (30 days), its UTC-day counts and holds (8 days), its open events and its pause; a workflow dispatcher's workflows, their checkpoints, open sets, recent index and the fleet's wake schedule under `dispatcher:wf:*` (kept while a workflow is open, 15 days after it ends); what learning automations started or would have started (180 days, at most 200 each), the switches a person set for them, the stop of all of them and what they proposed (30 days), under `dispatcher:start:*` and `dispatcher:propose:*`. **Back it up**: with a lost stop, starts that someone stopped begin again where their switches are kept; lost switches only put automations back in shadow |
| `council:*` | Each project's [council](council.md): a record per request it looked at, the text it judged with its members' reasons, and the project's index (35 days), the day's money held and spent (3 days), and the project's earlier choices, the newest 50 for 90 days, with what was asked. `council:open` and `council:waiting` are its lists of what to look at again, and `council:i:*` the issue as the run was given it, for at most 7 hours and never past a council's end. `council:decide:*` is the switch that lets a project's council decide, with the ten requests it stands on, for a year after its last use; `council:numbers` is each switch's last number, `council:writes` the ids of the newest 512 changes, and `council:settled:*` what was settled on an item (35 days) and in a project in 24 hours. Lose it and the votes are gone, and each council waits for five new choices before it votes again, and one that decided is back in shadow until a person turns it on. Put an older copy back and the same happens, on purpose: it would not know of a switch you turned off since, or of what was settled. Every council goes back to shadow (`restored`), and no council settles anything for the next 24 hours |
| `needs:*` | Which requests the script for what waits for a person was run for ([notifications](notifications.md#pi_on_needs_person-when-something-waits-for-you)): `needs:told:<digest>` for 35 days each (400 for the end of a sign-in), and `needs:held`, those a council may still answer. `needs:passed` holds [who a request was passed to](console.md#a-tasks-page), two names and a time each, until 90 days after the last pass. `needs:late` holds the tasks that [take longer than usual](work.md#about-when-a-task-is-done) and are not done, each with the time and whether its one message went out. `needs:done` holds the tasks somebody [asked to hear of once they are done](notifications.md#pi_on_needs_person-when-something-waits-for-you), each with a name and a time, until that message is sent. Ids, names and fixed words, never a question's text. Lost, a request that is asked again may push once more, one that was held for a council pushes no more, nobody's name stands beside a request, and no message comes for a task that somebody asked about before. |
| `notify:off` | Which kinds of message an operator [turned off](notifications.md#the-switches) for the whole deployment, by whom and when. No expiry. Lost, all are on again. |
| `merge-gate:*` | The merge gate's decisions per run and per trigger, each review's verdict and the queue it was put on (35 days), and the stop every worker reads (no expiry: lose it and merging resumes) |
| `outcome:*` | [What became of each run's work](outcomes.md) (issue #1308): its pull request, checks and merge, the looks still to come, and when following began. As long as the run history, 92 days at most, and kept nowhere else: lose it and the outcomes start again from there, said as a gap. Beside it, for 30 days, which folders each change touched (`outcome:folders:*`, operators alone see them) and the patterns a person said Not now to (`outcome:later:*`) |
| `main:*` | For each [After a merge](triggers.md#after-a-merge) automation (issue #1581): whether the default branch works, at which commit, what was merged since, the task that fixes it and the merges that wait. Lost, the branch reads as not tested until the next merge that changes those files, and a merge that waited looks again by itself within 15 minutes |
| `workset:*` | For each project, the changes that [span repositories](merge-grant.md#merging-a-change-in-several-repositories-together) (issue #1319): the tasks of each, their order, which are ready and which merged. Lost, each part that waits says it is ready again within 10 minutes. A set that had merged half way is then no longer known as one, so the parts that are left are judged as a set of their own |
| `work:*` | Each item's work record (issue #1309): its runs, their causes and spend, its pull request, checks, review and whether it merges, the follow-ups sent for it, for a task made in the console who it was opened for (issue #1358), and a job's own pull request joined to its issue, each kept 35 days after its last write ([work items](work.md)); the items the looks follow and their bounds, each item's lane facts, its title for the Tasks board (cut and scrubbed, operators alone read it) and, for each repository, which items have one (`work:titles:`, issue #1698, up to 1,000, no title in it; lost, New task finds a task again once its title is written the next time), what a task that came back was before (issue #1698, `work:back:`, up to 10 tasks with their titles and pull requests, kept a year; lost, the next time counts from one again), which [pictures](work.md#pictures-with-a-task) came with it (`work:pic:`, issue #1697: their places in the store and the person's words under each; lost, its runs are told that they are gone), who opened it and the newest five replies with a first sentence each (issue #1792, `work:sd:`, scrubbed, an operator's page of that task alone reads them; lost, the next look at a task somebody writes on reads them again), who merged its pull request (issue #1699, `work:mb:`, a name an operator's page of that task alone reads; lost, the page says that it is merged and not by whom), what a review found on it (issue #1310, `work:fd:`, the newest three reviews' keys and lines, scrubbed, operators alone read them; the record keeps each verdict's word and count), the tests on it that only a person can do and what they reported (issue #1573, `work:pt:`, read by the merge gate, the item's reviews and nobody's page; lost, a merge grant leaves the change to a person), what people settled on it (issue #1568, `work:s:`, the questions and their answers, operators and the item's own runs alone read them, 35 days after the last run that did), what people keep for a whole project (issue #1568, `work:sp:<project id>`, on the same terms, for every run of the project), what it is done by (issue #1568, `work:dm:`, the lines, who set them, how the last review found them and the issues its reviews opened, on the same terms), [how long it was worked on](work.md#about-when-a-task-is-done) (issue #1699, `work:c:`, times and steps alone, and `work:clock:look`, which machine looks this minute), what the last 20 finished tasks of each automation took (`work:took:<mark>`, 180 days after the last one; lost, its tasks show no time until 5 more are finished), and each forge's last known budget. Lose it and the runs listed so far are gone, and pi may ask again what you answered; the run records on disk still hold every run |
| `progress:*` | [What works in a project](progress.md) (issue #1668): what was said of each part of a project (`progress:part:*`: named, passed, failed, marked by whom, taken back), what a person was asked, the repair tasks, which files a pull request changes, which picture each week has, and a photo that waits for a worker (an hour at most). **Kept nowhere else.** Lost, a part starts again from Not started until its next test, and the weeks that are closed keep what they said |
| `week:*` | [What each week came to](outcomes.md#what-a-week-came-to) (issue #1572): one small record per project and week (`week:p:*`, the newest 53, gone 400 days after the last one), the console's time zone, and which worker closes now. **Kept nowhere else.** Lost, the last four weeks are counted again from the runs that are still there, and older ones are gone |
| `tasks:drafts*` | The [drafts of a task by pi](work.md#a-draft-by-pi) (issue #1358): your words, what pi wrote from them, what it cost and, for one on a folder, that folder's path, for a day, and how many were asked for today. A backup of Valkey holds them, so treat it as you treat the repositories. Restoring an old copy buys nothing again |
| `projects:part-drafts*` | The [parts pi proposed](progress.md#let-pi-propose-them) (issue #1668): each one's name, line, label and files, which repositories it read and what it cost, for a day, and how many were asked for on a day. Restoring an old copy buys nothing again and names no part |
| `projects:plan-drafts*` | The [tasks pi drafted for a goal](work.md#let-pi-draft-a-goals-tasks) (issue #1707): the goal in the person's words, its day, each task's title, text, repository and what it needs, which repositories were read and what it cost, for a day, and how many were asked for on a day. Restoring an old copy buys nothing again and opens no issue |
| `questions:steps-drafts*` | The [new steps pi was asked for](questions.md#ask-pi-for-the-steps) (issue #1743): which request, who asked, where it stands and what it cost, for a day, and how many were asked for on a day. The steps are in the request itself. Restoring an old copy buys nothing again |
| `zero-touch:drafts*` | The [fixes pi drafted](zero-touch.md#let-pi-draft-the-fix) (issue #1314): the sentence, why, which runs it read and what it cost, for a week, and how many were asked for on a day. Restoring an old copy buys nothing again |
| `tasks:folder*` | The [tasks of projects with no forge](work.md#a-task-with-no-forge) (issue #1358), which are kept nowhere else: your words, the folder's path, what pi said and which files it changed, while a task is open and 35 days after, and each project's last number. A backup of Valkey holds them. What pi changed is in the artifacts folder of the machine that has the folder (`.folder-changes`): without it a restored task says that its change is not there, and you run it again. Beside it, in `.folder-changes/.kept/`, is what an Apply kept of your own uncommitted files, for 7 days whatever becomes of the task: they are nowhere else, so a backup of that folder in those days holds them, and one without it cannot put them back. Restoring an older copy of Valkey alone loses none of them, and applies nothing twice: that machine's own notes (`.folder-changes/.apply/`) say what is in. After restoring an older copy a number given since can be given again |
| `tasks:*` | The tasks asked for through New task (issue #1358): one ask each, with the person's words until a worker has opened the issue, then its outcome for a day, and for half an hour a mark that keeps the same words from being asked for twice. Restoring an old copy brings no issue and no job back: an ask past its five minutes is one nobody takes. Words a person adds to an issue that is there are such an ask too. And for a minute at most, the loose words a page looks for on a forge with and what was found (`tasks:same`, issue #1698), and for an hour at most how many calls GitHub said are left, which nothing misses |
| `skills:*` | What the workers last read of each project's skills for its Skills page (issue #1355): one answer a repository and one a host, kept 30 minutes, and the reads asked for. A display: lose it and a page asks again |
| `answerer:*` | Answer drafts for parked questions |
| `knowledge:*` | [What a project knows](knowledge.md): each host's last look at the files its answers rest on (`knowledge:looks`), the notes runs proposed and nobody decided on yet (`knowledge:note:*`, `knowledge:notes:*`, 30 days), the ones that were decided on (`knowledge:seen:*`), and the daily check's claims, counts and asks. The answers themselves are in the triggers file. Without these an answer whose file changed is told again until the next daily look, which is due at once, and proposed notes are gone |
| `egress:opened` | Who opened a site and when, the newest time for each (issue #1872): one hash, each line kept 30 days. A To do that met the site says it, to an operator alone. A display: lose it and the page says only on which list the site is |
| `egress:reached:*` | Which sites on no list a project with any site reached, counted by host, project and automation (issue #1876): one hash a UTC day, 7 days, each job's secrets taken out of the host before it is written. A display, for an operator alone: lose it and the counts start again |
| `egress:refused:*` | What the egress proxies refused, counted by host, project and automation (issue #1416): one hash a UTC day, 7 days, each job's secrets taken out of the host before it is written. A display: lose it and the counts start again |
| `fleet:*` | The fleet's upgrade from the console (`fleet:upgrade`, issue #1361): which machine is at which step, and which queues stay paused at the end; which console drives it (`fleet:upgrade:lease`, a minute); and which refused runs were run again after it (`fleet:upgrade:reruns`, 30 days). A restore from the middle of one shows it stopped or going as it was: look at each machine's release before you go on with it |
| `touch:*`, `zero-touch:*` | Interventions for the zero-touch report, the grouped questions and the fixes |
| `alloc:*` | The priorities plan in force, its lock, its log and the envelope it expects, and `alloc:snapshot`, what the last portfolio snapshot gave each project (issue #1318), which Budget split shows: counts only, written again by the next portfolio job |
| `dispatch:*` | Model failover attempts and cooldowns, subscription status and quota, and the model role canary's lease. A job's model attempt has no expiry while the queue may still retry the job, expires 32 days after the job finished, and is deleted when a cancel removes the job |
| `faults` | The runs that a fault stopped, what they had in common, and what waits for it ([one fault](reasons.md#what-happens-when-several-runs-stop-for-one-fault)). It expires 30 days after its last change. Without it nothing is held, and the jobs that waited are taken when their wait is over. |
| `host:*`, `receiver:*`, `poller:*`, `doctor:*`, `hook:*` | The host registry, the receivers' and doctor's published results, the pollers' heartbeats (`poller:h:<host>`, with the pollers in `poller:live`), and the failure hook history (`hook:h:<host>`, with the hosts that have one in `hook:hosts`; the same for the script of what waits for a person in `hook:n:h:<host>` and `hook:n:hosts`). A display, except that a host's registry row is how other hosts route to it. `host:seen` and `host:seen:<host>` hold when each machine was last seen and what it ran then, for 30 days, and `host:away` which machine's silence was already told, so that it is told once. `host:req:pending:<host>:<n>` are the console's host requests in flight (each gone two minutes after it was asked; the requests and their answers are jobs on `bull:pi-host-requests@<host>`), and `host:req:result:<host>:<id>` the answer of one that carried a sealed value, whose job is removed as it ends (two minutes, never a value), and `host:login:<host>:<session>` a subscription sign-in under way on that host, its frames for the console (the provider's link, a code, the question, how it ended; never an answer), gone two minutes after it ends, so a restore loses only those; `host:backups:<host>` the host's list of backups and its last backup or restore for the console's Backup card, published again every minute from the files; `host:disk:<host>` what the host last read of its disk, what it would remove and whether it holds new jobs (issue #1422), `host:disk-held:<host>` that hold for the worker after it and when each disk was last told of (two days), and `host:retry:<host>`, `host:retry-hosts`, `host:retried:<queue>:<job>:<ms>`, `host:ran:<queue>:<job>:<ms>`, `host:fault:<host>` and `host:retry-slot:<queue>:<job>:<ms>` the jobs that stopped because of the machine: which wait to run again, which already did (kept 35 days, so none runs a second time for the same reason), and the budget slot each keeps. A restore from before such a job ran again can let it run once more. `host:retired:<host>` says that a machine was retired, by whom and which steps were done, until a machine takes that name (one that was called off, for 30 days); a restore from before that brings the machine's queue and keys back, so retire it again. `host:renamed:<host>` says which name a machine that had this one goes by now, for the page of the old name and for a job whose login a file still gives that machine: a restore from before the rename loses that line, and such a job then waits for the old name |
| `runs:*` | The run mirror, a copy of every host's run records. The records on disk are the truth: a lost mirror fills again ([multi-host.md](multi-host.md#reference)). `runs:ever` says that a run ever ended here, with no expiry: lost, a worker's next run or start writes it again |
| `console:here:*` | When each person last opened a page of the console and last saw Home or System (issue #1724), which Home's Today opens on. Each goes 60 days after their last visit. Without it Today is as on any day |
| `automation:changed` | What an automation's models, limits and instructions were before a person last changed them (issue #1724), for **Put it back** and for its runs before and since; and who added one in the console, and when. 60 days, at most 128. Without it nothing can be put back from its page; the triggers file is as it is |
| `console:audit`, `console:trail:*` | The newest 500 console audit rows (the files in `console-audit/` are the record), and the claim that keeps a console answer to one trail comment |
| `sandbox:*`, `sandbox-gateway:*` | Kept workspaces per host, open shells, preparation requests, and the sandbox gateway's leases. A display, except pending requests |
| `agents:trial:*` | What the last [trial of an agent](agents.md) saw on each machine. May be deleted while the fleet runs: the console then says it was not tried |
| `updates:*` | What the Updates page found and applied per host, and the canaries run. Any `updates:*` key may be deleted while the fleet runs |
| `artifact:pins*` | The kept files and pages pinned to Home (issue #1192), at most 8, and the 7-day holds a person's unpin puts on a resident's page. **Back it up** if your pins matter to you: a lost key empties Home's Pinned row, and nothing pins them again on its own except a resident whose page asks |
| `local:event:*` | Reviewed event-local command intents (one current and one next generation), their index and delivery receipts. Active intents have no expiry; receipts use the forge delivery retention. Back these up with the BullMQ queues, never separately. |
| `poll:*`, `steer:steered:*`, `trigger-fire:*` | The poller's cursors per repository, the marker that keeps a steered comment from also starting a job, and the guard that refuses firing one cron trigger by hand twice in a minute |
| `pi-dispatch:join:*`, `pi-dispatch:joined:*` | A line of [Add a machine](multi-host.md#add-a-machine) that waits: what the new machine gets, encrypted with its code and gone after an hour or its first use, and the name that the machine took with it. Lose them and a line that waits has to be made again |
| `pi-dispatch:owner`, `pi-dispatch:sched-stalls` | Which deployment owns this Valkey, and the cron stall counter |

A reset (a flushed, replaced or newly made Valkey) or a restore of an older copy loses or rolls back all of this.
**Every cap reopens** for the rest of its window: the job counts, the token counter and every dollar window. Doctor
notices it for the deployment's own day, week and month dollar windows only (`dollars.window-reset`, see
[When a counter resets](costs.md#when-a-counter-resets)). The job, token, scoped and model windows reset in silence.

### The settings overlay is the one that fails quietly

A missing overlay is not an error. The worker reads a missing file as an **empty** overlay, so every
cap you set from the panel falls back to `.env` and the built in defaults. A `dailyCap` of 5 becomes
25. Restoring the run history without the overlay gives you a deployment that looks right and spends
more than you told it to, so treat the two as one unit.

The same asymmetry runs the other way. The overlay is a file and the **pause flag is in Valkey**, so
restoring files without the volume can leave you running with caps you never set, and restoring the
volume without the files can leave you paused with nothing on disk explaining why.

### An overlay that does not load stops every job

A settings file that is present but invalid is the opposite case: the worker refuses every job with
`settings-overlay-invalid` rather than guess. The panel and `dispatch_set` also refuse to write over
it, so a later `set` cannot erase the keys it still holds (it used to rebuild the file from nothing).
Fix the key the message names, or delete the file to start from an empty overlay. `pi-dispatch doctor`
reports such a file, with the reason, and never prints a value.

**Upgrading.** Since issue #501 a settings file with the same key twice is refused. Before, the last
value silently won. A hand-edited file that loaded before can stop every job after the upgrade. Run
`pi-dispatch doctor` after upgrading to find one. A misspelled dollar key (`maxcostusd`, `max_cost_usd`,
`PI_MAX_COST_USD` written into the file) is refused by name too, rather than ignored.

### A key or a file from a newer release

During an upgrade the panel, the console and the workers can run different releases, and they all share this file.
Since issue #761 none of them deletes what it cannot read:

- **A key this release does not know is kept.** The worker ignores it, as before, but every write (`/dispatch set`,
  `dispatch_set`, the console, `/dispatch secrets`) now writes it back as it was, in its place. A key that a later
  release added survives an edit from a console of 5.0.0 or later. An earlier `/dispatch` panel (4.3.1
  included; 4.3.1 had no web console) or an earlier console build still drops every key it does not know when it
  writes the file, `secretBundles` included, so **upgrade
  every panel and console before anyone sets a key only the new release knows** (the whole order is in
  [upgrading.md](upgrading.md#the-order)). `pi-dispatch doctor` names such keys (names only, never a value) in one warning,
  so a typo stands out too: a misspelt key is kept the same way, so remove it if it is one.
- **A file written by a newer pi-dispatch is not a broken file.** It says so in a `version` key, which a release writes
  only when the file uses something an older release would misread: `maxTurns` set to `none`, no turn limit, needs version 2
  (issue #1456), and nothing else needs more than 1. A worker that meets one waits
  instead of refusing: when the file is newer as a job starts, that job, of whatever kind, is deferred with the reason
  "Queued or configured by a newer pi-dispatch: waits for this host's upgrade" (`newer-release`) before any check that
  could refuse it, and looked at again every ten minutes. A file that turns newer while a job is already past that
  point is caught when the job reads its settings, but a check before that which does not read them (a `waitFor` it
  cannot read, a job too big for the host) can still refuse the job as it would with today's file. The panel and the
  console refuse to write over such a file, and say that nothing was written and no
  key was lost. Doctor fails on it with the upgrade as the fix. **Upgrade; do not edit or delete the file**, which would
  lose what that release wrote. The one exception is a `version` you added yourself: no release wrote that file, so
  remove the key (see Upgrading, below).
- **Each write checks that nobody wrote in between.** An edit compares the file with what it read just before it
  renames its own over it, and refuses (nothing written) when another session changed it. Look again and retry.

**Upgrading.** Earlier releases ignored a top-level `version` in this file, in `pause-windows.json` and in
`triggers.json`; since issue #761 it is read. If you put one there yourself (a revision number of your own, say),
remove it before you upgrade. A `version` that is not a whole number of 1 or more makes the settings file invalid, so
every job is refused `settings-overlay-invalid`, and stops a worker from starting on either of the other two; one above
1 reads as a file a newer release wrote, so jobs wait for an upgrade as described above. `pi-dispatch doctor` after
upgrading shows either.

The pause windows and triggers files follow the same rule ([`docs/pause-windows.md`](pause-windows.md),
[`docs/triggers.md`](triggers.md#the-files-version)).

## What is deliberately not backed up

These are all regenerated or bounded, and copying them buys nothing:

- `PI_JOBS_DIR` (default `<OS temp dir>/pi-dispatch-<uid>/jobs`, one per account): the read only `/job`
  inputs, rebuilt from scratch for every job.
- `PI_RESIDENTS_DIR` (default `<OS temp dir>/pi-dispatch-<uid>/residents`): each resident's heartbeat, its copy of the
  lifecycle feed, a model-side resident's `models.json` copy, and a writer's credential drop and file secrets, all made
  again when its container starts (a writer's two folders are removed when it stops), and its `pages` folder (issue
  #1162), which the resident writes and the worker keeps across restarts; the worker copies what it holds into the run
  artifacts store above, so the folder itself needs no backup. Its answers counter and `inbox` (issue #1166) are the
  exception, in the table above. What a resident keeps is its own `folder`, which is yours to back up like any folder a
  job works in.
- `PI_SANDBOX_DIR` (default `<PI_JOBS_DIR>/sandboxes`): a finished run's workspace, kept for
  `PI_SANDBOX_RETENTION_HOURS` (24 by default) so you can re-open it, and disposable by design.
- `<deployment>/logs/worker.out.log` and `worker.err.log`: your service manager's capture of the
  worker's stdout and stderr. **This is not the run history**, and `PI_LOGS_DIR` must never be pointed
  at that directory: the retention sweep deletes any `.log` or `.json` older than the window, and it
  would eat the daemon's own logs.
- A run record's temporary file in the run history, `<job id>.json.<pid>.<12 hex characters>.tmp`: the worker writes
  each record there first and renames it into place, so one is left behind only when the worker died in between. The
  sweep removes one that is more than an hour old, also when retention is `0` (keep forever), and never touches a
  `.tmp` of any other shape. Most other files pi-dispatch writes with a temp file and a rename (the settings file,
  the console's tokens, and the pause windows, projects, scoped-limits and subscriptions files the panel and the
  console write) use the same shape, so if you keep one of them in the run history folder, a temp file it left behind
  goes the same way after an hour.
- `console-login-codes/` beside the tokens file: one-time sign-in codes, each gone 60 seconds after it was made (a code
  to type, 5 minutes), and `.short-code-salt`, which names the codes to type and is made again with the next one.
- `<PI_LOGS_DIR>/sandbox-gateway-active/`: the sandbox gateway's journal of the attachments open right now, named by
  their process ids, so that a restarted gateway can close their audit rows. A copy describes processes that no longer
  exist.
- `.staging-*`, `.stage.lock` and `.retired.json` inside the overlay's `packages/`: a package stage that was running,
  and the stager's own bookkeeping. They come along when you copy `PI_GLOBAL_PI_DIR` whole, which is fine.

- `.pi-dispatch-backup-run.json` in the deployment folder, and on macOS `.pi-dispatch-backup-run.plist` and
  `.pi-dispatch-backup-run.log` beside it: the record of the last backup or restore the console asked for, and its
  launchd job and log. They describe one run, not the deployment, and a restore that brought one back would bring back
  a run long over. The worker publishes the record as `host:backups:<host>` in the `host:*` family, made again every
  minute from the files.
- `<jobDir>.secret-files/`: temporary per-attempt secret material, never a backup source. Its `secrets/` child
  holds the resolved files; `owner.json` records the staging process and venue. The worker removes it on every
  settled attempt, including a kept workspace or checkpoint. After a crash the next startup removes it once
  the owner is known dead and that venue has been reaped. A live or uncertain owner, or a venue whose reaping
  failed, is preserved and logged. Do not copy this folder into a workspace, checkpoint or backup.

## Stop, copy, start

This is what `pi-dispatch backup` does, by hand, for a host where the command cannot run (a hand-rolled service it
cannot stop, a Valkey it does not recognise as this deployment's). Stop writers before you copy, outermost first. Each individual file is safe to copy on its own: `settings.json` and
`triggers.json` are both written with a temp file and a rename, and `triggers.json` takes a lock as well because it has
two writers. Since issue #761 a run record is written the same way, to a temp file beside it and renamed into place, so
a copy taken mid-run, or a worker that dies mid-write, finds the previous record or the new one, never a cut one. The
one exception is a host where that rename failed: the worker then writes the record in place, the old way, and logs
`run_record_in_place` with the job and an error code, so `grep` the worker's log for it if a copy matters. When that
error code is `ELOOP`, a symbolic link sat at the record's name and nothing was written: the worker never writes a
record through a link (except on Windows). What you cannot get while things are running is a consistent snapshot of the
SET. Stopping first is what buys the group.

1. **Stop the worker.** It owns the record writer, the retention sweep and one of the two
   `triggers.json` writers. If you installed it with `pi-dispatch service install`, use this project's
   own wrapper, which knows the scope it installed into:
   ```bash
   pi-dispatch service stop
   ```
   For a hand-rolled unit, stop it however you started it.
2. **Stop the receiver**, if you run one. It enqueues while you copy.
3. **Stop the console and close any `/dispatch` panel.** They are the other writers of `triggers.json` and the only
   writers of `settings.json`, and the console writes the tokens file and the audit trail. A console you installed as
   a service stops with `pi-dispatch service stop --console`. Stop a sandbox gateway too, if you run one: it writes
   audit rows.
4. **Copy the Valkey volume.** A live `BGSAVE` is not enough with AOF on, so stop the container first.
   Which names to use depends on how you started it. For `pi-dispatch up`:
   ```bash
   docker stop pi-dispatch-valkey
   docker run --rm -v pi-dispatch-valkey-data:/data -v "$PWD":/backup alpine \
     tar czf /backup/valkey.tgz -C /data .
   ```
   For `deploy/docker-compose.yml`, the service has no fixed container name and Compose prefixes the
   volume with the project name, so ask it:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml stop valkey
   docker volume ls --filter name=valkey-data          # the prefixed name is what you tar
   ```
   In a folder `/dispatch setup` laid out, add `-p <folder name>` after `compose` (and
   `-f deploy/docker-compose.valkey.yml` when setup wrote that file): without it compose names the project `deploy`
   and stops nothing of this folder's. Where that file exists, the Valkey's volume is `pi-dispatch-valkey-data`,
   as for `pi-dispatch up` above.
5. **Copy the files with `cp -a`.** The session store is listed separately and on purpose: it is the
   most PII bearing thing here, so it is never swept up by a wildcard. If yours lives under
   `~/.pi-dispatch/sessions`, which is what `docs/sessions.md` suggests, then copying that whole
   directory takes the transcripts with it. Decide that deliberately.
   ```bash
   cp -a ~/.pi-dispatch/logs            /backup/run-history     # with console-audit/, allocations/, councils/, roadmaps/, project-views/, lifecycle/, residents/, dollars/, touch-outbox/ and zero-touch-outcomes/
   cp -a ~/.pi-dispatch/settings.json   /backup/settings.json
   cp -a ~/.pi-dispatch/subscription-auth /backup/subscription-auth  # secret: keep the backup encrypted
   cp -a ~/.pi-dispatch/mcp-auth        /backup/mcp-auth        # secret too, if you signed in to an MCP server
   cp -a ~/.pi-dispatch/agent-auth      /backup/agent-auth      # secret too, if you signed in to Antigravity for jobs
   cp -a /path/to/deployment            /backup/deployment      # includes .env, the *.pem and console-tokens.json
   cp -a ~/.config/pi-dispatch          /backup/config-pi-dispatch   # opener hosts; on Podman valkey.env (secret)
   cp -a "$PI_GLOBAL_PI_DIR"            /backup/global-pi       # the overlay and its staged packages
   cp -a ~/.pi/agent/pi-dispatch-deployment.json /backup/deployment-pointer.json
   cp -a "$PI_SESSIONS_DIR"             /backup/sessions        # ONLY if you accept holding transcripts
   ```
   The workspace checkpoints sit inside `PI_SESSIONS_DIR` unless `PI_CHECKPOINTS_DIR` moves them, and they hold the
   same kind of text: copy them only when you copy the sessions. Paths that a `*_FILE` or `*_DIR` setting moves are
   wherever you set them.
   **Use `cp -a`, or an archive that preserves timestamps.** The retention sweep decides a run
   record's age from its `mtime` and never from anything in its filename, so a copy that resets
   timestamps resurrects records the retention window had already retired, and they then live a
   second full window.
6. **Start again in reverse**: Valkey, worker, receiver, console and panel. On the rootless Podman venue Valkey is
   `systemctl --user start pi-dispatch-valkey` (the unit makes a new container on the same volume).

## Restoring

`pi-dispatch restore` does this and says what it brings back ([Restore](#restore)). By hand, it is the same order
reversed. Two things are worth knowing before you do it.

Run records are keyed by job id and the writer is last write wins, so a newer file store over an older
Valkey does not corrupt the history. What an older Valkey *does* restore is an older wait list and older
spend counters (`budget:*`), so caps under count for the rest of that window and held jobs come back.
Nothing about the file store gates a re-run: dedup and the wait list live entirely in Valkey. `pi-dispatch doctor`
notices a dollar counter that is now below what this host's own run records settled into its window
(`dollars.window-reset`), and says how to put it back ([When a counter resets](costs.md#when-a-counter-resets)). It
cannot see the job, token, scoped or model windows.

**Restoring an old `triggers.json` over a newer one re-arms spent one-shots.** A trigger with
`"once": true` (and the `"number"` naming the item it watches) records that it fired by rewriting its
own entry in that file, so an older copy is a copy from before it fired. Restore it and the one-shot fires again, which costs a real job against
a real provider. If you are restoring triggers from a backup, diff it against the current file first
and keep the newer `on.disarmed` marks.

## Upgrading from a version that kept state in the OS temp directory

Run history and the settings overlay used to default under your OS temp directory. They now default to
`~/.pi-dispatch`. Nothing is moved for you, and the ORDER matters, because the thing that tells you where
your old records are turns itself off once you have moved on.

1. **Run `pi-dispatch doctor` before you restart anything.** It prints one line per store while the old
   path still holds files and the new one is empty, naming both paths and the command.
2. **Act on those lines, or decide you do not care about the old records.** Anything older than
   `PI_LOG_RETENTION_DAYS` is swept on the next worker start whichever directory it is in, because `mv`
   keeps timestamps and the sweep ages a record by its mtime. Moving old records does not preserve them
   past their window; it just puts them where the panel can see them until then.
3. **Then restart.** Both hints retire themselves, deliberately, and both retire on things you are about
   to do: the run history hint goes as soon as one new record lands, and the settings hint goes as soon
   as the panel writes an overlay for any reason. That is what keeps a permanent warning off a healthy
   deployment, and it is why step 1 comes first.

Two more things worth knowing:

- **`pi-dispatch up` does not migrate anything.** It scaffolds, checks, and fills in `.env` lines that
  have no value yet; it never moves a file and never replaces a value you set.
- **If your worker runs as a different account than your `/dispatch` panel**, set `PI_LOGS_DIR` and
  `PI_SETTINGS_FILE` explicitly in the deployment's `.env`. `pi-dispatch up` now writes both, as the
  account default resolved by whoever ran it, which is the same answer you would have typed and is
  worth checking against the account the service runs as. It refuses, and says so, if your own shell
  already sets either to a relative path or to one inside the deployment folder: the retention sweep
  would then delete the deployment's own files. The default sits under a home directory, so
  two accounts resolve two different directories, and the symptom is not an error: the panel shows an
  empty run list and reports no spend, while caps set from the panel land in a file the worker never
  opens. Everything `pi-dispatch service install` sets up runs the worker as the account that installed
  it, so this only bites a hand-rolled unit whose `User=` you chose. All three templates under `deploy/`
  say so at the top.

## About permissions

`~/.pi-dispatch`, its `logs` folder and the audit log's folder are created at 0700, and the audit log, its lock and
the lifecycle log at 0600, whatever the umask. The run records and the settings overlay take the service's umask:
every unit `pi-dispatch service install` writes sets 022 (issue #1371), so they are 644, readable by other local
accounts but writable by yours alone. A unit installed by an earlier release sets none, and under the umask of 002
that Debian 13 gives a user with a group of their own (and so the systemd user manager that runs the unit) they come
out 664, writable by that group too (measured on Debian with the user manager at 002; nothing that reads them refuses
them for it). Install the unit again, as doctor says, to close that. The run records are PII free by construction. The
raw container logs are not: with `PI_CAPTURE_JOB_LOGS=1` that directory holds issue and comment text, and whatever secret a
job printed (the console blanks out what it knows as it shows a log; the file keeps it). If that matters
on your host, `chmod 700 ~/.pi-dispatch`, the same thing `docs/sessions.md` tells you to do for the transcript store.

## Moving a deployment, or changing where state lives

Set `PI_LOGS_DIR` and `PI_SETTINGS_FILE` to the new paths, move the files, restart. An explicit value
always wins over the default. Do not point `PI_LOGS_DIR` at your deployment's `logs/` directory, for
the reason in [What is deliberately not backed up](#what-is-deliberately-not-backed-up).

On more than one machine, give each host its own `PI_LOGS_DIR` unless you have read the sharing
section of [`docs/multi-host.md`](multi-host.md). One caution that is new: the default now sits under
your home directory, so if that home is on a network mount shared between hosts, the fleet shares one
run history by accident. That is a supported shape, but it should be a decision.

## What `doctor` tells you

`pi-dispatch doctor` reports on this directly:

```
✓ Durable state: run history /home/you/.pi-dispatch/logs, settings /home/you/.pi-dispatch/settings.json — both survive a reboot (docs/backup.md)
```

(doctor prints the expanded absolute paths, never a `~`.)

If either path resolves under your OS temp directory, which the OS may sweep on its own schedule, it
says so instead and keeps going. It is a warning, not a failure, and doctor still exits 0. An account with
no home directory gets its own temp root, `<OS temp dir>/pi-dispatch-<uid>` (issue #464; it used to be the
`<OS temp dir>/pi-dispatch` every account shared), created mode 0700; if another account made that directory
first, the worker refuses to start and doctor fails, naming the owner. You will
also see a one line hint while an older deployment's records are still sitting at the previous
default and the new location is still empty, and that hint retires itself once anything lands there.

Two more lines speak about what this page covers:

- **`state.older`** names a store still in a shape an older release left behind, with the step that moves it. Today
  that is the Valkey image, wherever it still says `valkey/valkey:8` rather than the pinned `valkey/valkey:8.1`: a
  compose file's `valkey` service, a Podman unit, or a `pi-dispatch-valkey` container this deployment's `up` started
  and still runs itself ([upgrading.md](upgrading.md#valkey-and-bullmq)). It also names an exact 5.3.3 host row
  without consumer observations, which an upgraded worker replaces or expiry removes. Each such store gets a line of its own.
- **`dollars.window-reset`** warns when a dollar window's counter in Valkey is missing, or below what this host's own
  run records settled into it, which is what a flushed, replaced or restored Valkey looks like
  ([When a counter resets](costs.md#when-a-counter-resets)).

The `history:request:` and `history:reply:` names are transient Valkey pub/sub channels, not stored keys. Overview history browsing writes no archive or index to back up. Its directory cursors and recent browser pages live only in memory; the run JSON files above remain the durable source.

The `artifacts:request:` and `artifacts:reply:` names are transient Valkey pub/sub channels too, not stored keys. A console reads another host's kept files over them a chunk at a time (issue #942); no key ever holds a file's bytes and nothing is retained, so there is nothing of them to back up. The run artifacts folder above, on the host that kept them, remains the only copy.

Random-pool runs (#922) add `dispatch:model-selection:v1:*`, within the `dispatch:*` family. Preserve it with BullMQ: a missing choice after possible execution refuses safely. Active/deferred state has no expiry; completed state uses the existing finished model-state retention. Parked random sessions add the host-written `model-selection` sidecar beside the canonical transcript, bound to its identity. Copy that entire session directory with the approval store, never just the transcript. There is no older format of either store.

Which [logins](subscription-auth.md#which-work-uses-which-login) each run was started on is in `dispatch:job-logins:*` (issue #1605), in the same family: 400 days, or 32 after a job that nothing goes on with. Keep it with the queue. A run whose record names a login and whose note is gone is refused as `login-pin-missing`.

What was spent of [the credit that comes with a plan](subscription-auth.md#the-credit-that-comes-with-a-plan) is in `dispatch:plan-credit:*` (issue #1606), in the same family, and the same count is in `plan-credit/` of the private subscription store. The later of the two counts, so restoring one of them gives nothing back. Restoring both from one backup brings back the count of that day. `pi-dispatch restore` therefore closes the credit of each such login until you say what was spent: `pi-dispatch auth credit-count <login> --spent <amount>`, from the provider's own page. Jobs that need the credit wait until then. It does the same with `--files-only` on a machine that has no count of its own yet. Where the count here is the later one, it stays, and so does the credit. **If you put both back by hand, without `pi-dispatch restore`, nothing closes the credit**: it is open again with the count of that day, and what was spent since can be spent once more. Set the count yourself, with that command, before you start the worker.

How full each plan was when it was last read is in `dispatch:plan-use` (issue #1746), a field for each machine, and `dispatch:plan-use-looked` says for a minute that a page with a plan on it is open. Both are for showing alone: no job reads them, and a lost one is written again with the next read.
How full [Antigravity](subscription-auth.md#antigravity-on-a-machine) is on a machine that has it is in `dispatch:agent-use` (issue #1778), a field for each machine, for showing alone too.

Random recovery also keeps `cp-N/model-selection.json` with each checkpoint snapshot. Its version-1 annotation binds the exact model and billing identity to the manifest hash. Copy the complete checkpoint directory; its manifest and pointer formats are unchanged.

Session roots, their per-key `forks/` directories, and `.fork-sources` may hold
`.retired-<pid>-<epoch-ms>-<sequence>` directories (#924). A sweep has already committed their deletion.
Exclude these from a backup or leave them under their reserved names; never restore them as live sessions or
fork sources. The next sweep retries removal. The sandbox's existing `.reap-*` names keep their pin-aware rules.
