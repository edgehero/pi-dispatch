# Polling ingest: GitHub triggers with no public URL

The webhook receiver needs to be reachable from GitHub. A tunnel, a reverse proxy, DNS, an open port,
and a secret to prove that whoever reached the port is really GitHub. `pi-dispatch-receiver poll` does
the same job from the other direction: it reads `api.github.com` with your own credential, on
connections it opens itself, and enqueues exactly the same jobs. No inbound surface at all.

It is the same gate, not a second one (with one addition: a close rule resolves the closer's write
access first, which the webhook arm does too, and which has its own failure mode below). Every
object the poller reads is reshaped into the webhook
payload it corresponds to and run through the receiver's own `parseSubset` and the unchanged
`filter()`: the label allowlist, the author gate, the pull request author gate and the bot loop guard
have one implementation, and the poller cannot drift from it because it reimplements none of it. What
the HMAC buys on the inbound path, the outbound TLS handshake buys here.

The cost is latency. A webhook fires in about a second; a cycle is 60 seconds by default.

## Enable it

```
# .env
POLL_REPOS=acme/web,acme/api
# or app, see below
GITHUB_AUTH_SOURCE=pat
GITHUB_PAT=github_pat_...
# GitHub comes from the poller, so serve mounts no GitHub route
GITHUB_INGEST=poll
VALKEY_URL=redis://127.0.0.1:6379
```

```
npx @edgehero/pi-dispatch-receiver poll
```

`WEBHOOK_SECRET` is not needed: there is no inbound delivery to verify, so demanding one would block
exactly the deployment this mode exists for. `poll` reads it not at all, nor any other setting only
`serve` uses: `RECEIVER_PORT`, `RECEIVER_BIND`, the GitLab, Forgejo and Azure DevOps webhook settings and a
watch source's push secret. Unset, blank or malformed, none of them stops `poll`, which is what lets one env
file serve both commands. Before this release `poll` loaded them through `serve`'s loader and refused a
`WEBHOOK_SECRET` of spaces, a malformed `RECEIVER_PORT` and a `GITLAB_TOKEN` set without the GitLab
webhook settings beside it, none of which it uses.

`GITHUB_INGEST` says which transport carries GitHub, and `serve` reads it too. `poll` is the one to set here: `serve`,
if it runs for another forge, then mounts no GitHub route and needs no `WEBHOOK_SECRET`. Left unset, `serve` takes a
GitHub trigger, or a set `GITHUB_AUTH_SOURCE`, to mean it serves GitHub, and refuses to start without the secret.
`webhook` makes `poll` refuse to start, and `both` runs the two side by side, which is for the move described in
[Moving to webhooks later](#moving-to-webhooks-later).

Everything else is shared with `serve`: the same `triggers.json` (`PI_TRIGGERS_FILE`), the same GitHub
auth block, the same queue. The poller reads `triggers.json` again at the start of each cycle and before it judges
each event, so an edit applies without a restart. A bad edit keeps the last copy that loaded: the poller logs
`triggers_reload_invalid` each time the text it refuses changes, with the reason and `"kept": true` (it compares each
read with the one before, so a bad file left alone is said once, and a return to a text it refused earlier is said
again), goes on polling with the rules it had, and logs `triggers_reloaded` when a good file is back. A poller
started on an invalid file exits 2 instead, as `serve` and the worker do. Pair it with `pi-dispatch setup github --no-webhook`, which mints
credentials without asking you for a public URL, and writes `GITHUB_INGEST=poll` with them. The App it creates has
its webhook switched off. GitHub requires a
webhook URL all the same, so the App names `https://no-webhook.invalid/`, an address that never resolves. The ping
GitHub sends when it creates the App fails there, and nothing can ever be delivered to it. To switch to webhooks
later, see [Moving to webhooks later](#moving-to-webhooks-later).

## Which repos, and the two ways to say

`POLL_REPOS` is a comma separated list of `owner/name`. Duplicates are dropped. Each entry must be
exactly one slash with no whitespace, or the receiver refuses at boot and names the entry it could not
read.

Leave it unset **only** under `GITHUB_AUTH_SOURCE=app`. The poller then lists the App installation's
own repositories at boot and re-lists every tenth cycle (about ten minutes at the default interval), so
installing the App on a new repository starts polling it without an edit or a restart.

Unset under any other auth source is a boot refusal, and deliberately so:

> nothing to poll: set POLL_REPOS=owner/name[,owner/name...] or use GITHUB_AUTH_SOURCE=app so the
> poller can list the App installation's repositories

A personal access token names no repository set. A poller watching nothing would cycle forever, log
healthy summaries and trigger nothing, which is indistinguishable from working until somebody labels an
issue and waits.

The App path has the same guard one step later. If the installation grants no repositories, the boot
refuses with:

> the App installation grants no repositories -- install the GitHub App on the repos to poll, or set
> POLL_REPOS=owner/name[,owner/name...] explicitly

And a `POLL_REPOS` that parses to nothing at all, `,` for instance, refuses rather than falling back to
discovery: an empty list is not the same statement as no list.

## What it watches

Four endpoints, covering every trigger type a forge event can fire. `cron` is the worker's own
scheduler and has nothing to do with ingest, so it is not here.

| Endpoint | Serves | Notes |
|---|---|---|
| `GET /repos/{o}/{r}/issues/events` | `label`, and the close action of `pull_request` and `issue` | `labeled` entries cover issues and pull requests alike, because a PR is an issue here. An item's labels in this feed are as they are now, so a `labeled` entry for a `pi:after:` date label that is already gone starts nothing (`deferred-start-label-gone`), and for an item that carries a date label or gains or loses one in the cycle, each label entry is routed on the labels the item had at that entry's moment (the labels as now, with the cycle's later entries undone), so a cycle that saw a date added, the job label added and the date taken off again queues the dated job and then cancels it, as the webhooks would have (every other item routes on the labels as now, as it always has: a job label added and taken off again within one cycle starts nothing); an `unlabeled` entry for a date label or a job label wakes that item's dated holds ([dated requests](wait-for.md#dated-requests)); `poll_cycle.woken` counts the wakes. A PR label fetches the PR once so the synthesized payload carries the same author association, labels, head and base a real delivery would. `closed` entries carry the closer as `actor`, and a merged PR emits `closed` too, which is what lets a close trigger release post merge work. The close half is read only when a close rule is armed, so an unarmed deployment's cycle is byte identical to one before close triggers existed |
| `GET /repos/{o}/{r}/issues/comments?since=` | `comment` | PR conversation comments are issue comments, so one endpoint covers both, as one webhook event does. The comment object lacks the issue fields the subset needs, so each new comment fetches its issue once |
| `GET /repos/{o}/{r}/pulls?state=open` | `pull_request`, actions `opened` `synchronize` `reopened` | diffed against a per PR head sha snapshot: an unknown number is `opened`, a known number with a new sha is `synchronize`, a number that left the open list and came back is `reopened` |
| `GET /repos/{o}/{r}/pulls/{n}/reviews` | `pull_request`, action `review_submitted` | per open PR, cursor is the last processed review id. At most 50 open PRs per cycle, with a `poll_reviews_gap` line when a repository has more; only the first 100 reviews returned for each PR are read, without pagination or a per-PR truncation warning |

These feeds also wake [local event commands](triggers.md#a-forge-event-running-a-local-command). The poller applies
the same source gates and per-listener App review allowlist as the webhook receiver, then durably signals the local
trigger's coalescer. It passes the reviewed trigger and a stable delivery identity, never event text. A failed signal
holds the feed's cursor so the next cycle tries the same identity again. `poll_cycle.localAccepted` counts accepted
local signals separately from ordinary jobs enqueued; repeated signals may coalesce into one local run.
Response ETags are saved only after that feed's admissions and cursor or PR snapshot are durable. Review ETags
wait for the entire sweep and its shared cursor. A failed admission therefore cannot be hidden by a subsequent
304 response; a crash between cursor and ETag writes may refetch data already handled, whose identities remain
deduplicated.

The polling limitations still apply: review sweeps cover open PRs, and a close and reopen between cycles can be missed.
A local command can also listen to the close feed to reconcile after a PR closes. With `GITHUB_INGEST=both`, a webhook
GUID and the poller's synthetic id are different deliveries. They coalesce within the configured quiet interval,
but can produce separate runs outside it; this is not an exactly-once guarantee across the two transports.

Two inherited limits matter for local reconciliation commands:

- Only the first page of up to 100 reviews per open PR is read. Reviews outside that page can be missed even
  while polling reports success. Webhook review deliveries avoid this polling page limit.
- A synthesized PR event uses `poll-pr<number>-<headSha7>`, without repository or action. Reopening with the same
  head, or events in different repositories with the same PR number and seven-character head prefix, can reuse
  an earlier matching event's id and be suppressed while that id is retained. Local receipts use that supplied
  identity per trigger; they cannot distinguish these events. Webhooks supply distinct delivery GUIDs instead.

A paired cron trigger can call the same local command on the same worker and folder to reconcile current source
state periodically, even when polling supplies no new signal. The shared folder mutex still prevents overlap.

## How it works

**Cursors, per repository, in Valkey.** Each source keeps its own position: the last event id, the
comment `since` timestamp, the open PR head sha snapshot, the last review id. They carry a 35 day TTL,
counted from when the repository's next poll is due, and are refreshed together at the end of each cycle
that polled it. 35 days deliberately outlives the 31 day `gh-*` job id retention, so the cursor and the
job id stay two coherent dedup layers rather than one expiring under the other.

**A fresh poller starts from now.** On first boot, and on a repository newly added to the set, cursors
are initialized to the current position without enqueuing anything. A label applied months ago was a
human approval for that moment's issue text and that moment's budget, not a standing order.

A poller started again after a stop gets the same treatment once it has been away longer than
`POLL_CATCHUP_MINUTES`, an hour by default. Just before it first polls each repository, it works out how
long that poll is overdue. Every cycle renews the cursors' 35 days counting from when the next poll is
due, so what is left of them gives the time, and the wait the poller had planned anyway (the interval,
GitHub's `x-poll-interval`, a rate limit sleep) does not count as time away. A repository overdue by
longer than the setting allows has its cursors cleared and starts from now, with a `poll_rearmed` line
that names it and says how many minutes it was away. Nothing that happened in the gap starts a job,
including events a webhook receiver already ran while the poller was down. A shorter stop, a host restart
say, catches up on what it missed, with a `poll_resumed` line saying how many minutes back it reached.
`0` never catches up. A repository the App installation lists again after leaving it is checked the same
way when it comes back.

A host that sleeps is a stop the poller does not see, so a wait that ends later than the setting (and
more than a minute late) is treated as one: a `poll_woke_late` line, and every repository is checked again
before its next poll. Otherwise the check does not run inside a running poller, so a failed token mint or
one repository's outage is still caught up on afterwards, however long it lasted. If Valkey answers the
check with an error, that repository is skipped with a `poll_catchup_check_failed` line and checked again
before each cycle, and it is never polled from cursors whose age is unknown. Those failed cycles count
toward its age.

**Dedup without a delivery id.** Polling has no `X-GitHub-Delivery`, so each source mints a
deterministic stand in that survives a retried cycle: `poll-e<eventId>`, `poll-c<commentId>`,
`poll-pr<number>-<headSha7>` and `poll-rv<reviewId>`. The PR id is keyed on the first seven head-SHA characters,
so a retried cycle reuses its id and a different prefix mints a new one, subject to the collision limits above.

**Politeness.** Per endpoint, per repository ETags make the idle steady state nearly free, because 304
responses do not count against the rate limit. GitHub's own `x-poll-interval` header is honored as a
minimum cycle delay whenever it arrives, so a busy hour slows the loop rather than the loop hammering
the API. An exhausted rate limit sleeps until the reset, plus jitter, and says so.

**The closer gate, on close rules only.** A close carries the closer as `actor`, and their write
access is resolved before the trigger gate runs, exactly as the webhook arm does it. That lookup can be
indeterminate (GitHub answering neither yes nor no), and when it is, the events feed for that repository
ends for the cycle with a `poll_close_gate_retry` line, leaving the cursor before the event so the next
cycle tries again. After twenty consecutive indeterminate attempts on one event, the close is dropped
with `poll_close_gate_gave_up` and the cursor moves past it. Those two lines are the ones to read when a
close trigger has not fired, and nothing redelivers to a poller, so the second one is a real loss stated
loudly rather than hidden.

**Failure isolation.** One repository's API error skips that repository for the cycle and is logged;
it never kills the loop, because one archived or deleted repository must not stall nine live ones. The
close gate above is the one case that ends a single feed early rather than skipping the whole
repository. Configuration errors at start exit 2, so a supervisor does not restart loop a config that cannot
parse. A running poller never exits for a bad `triggers.json`: it keeps the last copy that loaded (see
[Enable it](#enable-it)). `SIGTERM` finishes the repository in flight, prints the cycle summary, and closes cleanly.

## Is it running

A running poller publishes a heartbeat in Valkey, `poller:h:<name>` under the name a worker on its host takes
(`PI_WORKER_NAME`, else the host name), and `pi-dispatch status` and the console's Connections page read it. It beats at
the start of each cycle, between repositories and between its requests to GitHub once a minute has passed since the last
beat, and before each wait. A beat in a cycle lasts five minutes, so a long cycle (many repositories, or one with many
open pull requests, on a slow API) still reads as running while each request answers within four minutes (a beat can
come up to a minute before a request starts), and the beat before a wait lasts for that wait plus five minutes, so a
poller sleeping out an hour-long rate limit does too. A stopped poller deletes it; one that died stops renewing it and
it expires. It holds counts, times and digests, never a repository name, a path or the reason a file was refused.
Deleting it changes nothing about polling: the next beat writes it again.

`pi-dispatch status`, run in the deployment folder, prints a `pollers` object beside `consumers`:

```
"pollers": { "expected": true, "hosts": [ { "name": "mini1", "triggers": "kept", "ageMs": 20000, ... } ],
  "complete": true,
  "note": "poller: running on the previous triggers.json, the current file is invalid: cron trigger \"probe\": run.flow must be a non-empty string (or use run.command): /srv/pi-dispatch/triggers.json" }
```

- `expected` is whether this deployment runs a poller: `true` for `GITHUB_INGEST=poll` or `both`, `false` for
  `webhook`. With `GITHUB_INGEST` unset it is `true` when `POLL_REPOS` names repositories, since only the poller reads
  that setting, and `null` otherwise: a GitHub App deployment (`GITHUB_AUTH_SOURCE=app`) may take webhooks and run no
  poller, which is what `pi-dispatch setup github` sets up with a webhook. A poller on any host counts.
- `hosts` has one heartbeat per running poller: `triggers` is `current`, or `kept` when it refused the file and runs on
  the last copy that loaded, `nextAt` when its next cycle starts, and `ageMs` how long ago it beat.
- `note` says what needs saying. The poller keeps the previous file because the current one is invalid: the reason is
  the one `pi-dispatch triggers check` gives the poller for the file in this folder, when that is the file the poller
  refused (the heartbeat carries the file's digest, not its reason). No secret is asked for it: a watch source's
  secret and `WEBHOOK_SECRET` are `serve`'s alone. The file it refused is another copy: run the check where the poller
  runs. `expected` is `true` and no poller has published a heartbeat: none runs, or it is older than this
  release, which publishes none; when this folder's file is invalid, the note adds the reason a poller would refuse to start on it.
- `complete: false` means the heartbeats could not all be read, and an empty `hosts` then proves nothing. `local` says
  what of this folder could not be read (a setting this shell and `.env` disagree on, a missing file). What `pollers`
  says never changes `status`'s exit code; a queue that did not answer in time does
  ([status output](service.md#status-output)).

Connections shows the same under GitHub's polling: the host of each poller and when it beat, "on an older triggers file"
when it keeps one, and, where `expected` would be `true`, "no poller reported" when none publishes and "poller not
known" when the heartbeats could not be read. Both apply the same rule, Connections to the deployment's `.env` and
`status` to this shell and the `.env` as `run --trigger` reads them, so an App deployment that takes webhooks gets
neither alarm, and a heartbeat that exists is shown whatever the settings say. A `POLL_REPOS` left in the `.env` after
the poller is gone, with `GITHUB_INGEST` unset, keeps that alarm in both: remove it, or set `GITHUB_INGEST=webhook`.

## The traps

### 1. It is a producer, not a worker

`poll` enqueues jobs. A worker still has to run somewhere to take them, exactly as with the webhook
path. A deployment with a poller and no worker fills a queue.

### 2. GitHub only

GitLab, Forgejo and Azure DevOps have no polling path at all, and their setup docs say so. A deployment
servicing those forges needs the webhook edge for them, and can still poll GitHub beside it. Set
`GITHUB_INGEST=poll` in the `.env` the two share. Without it, `serve` reads your GitHub triggers, or a set
`GITHUB_AUTH_SOURCE`, as GitHub webhooks it must take, and refuses to start without a `WEBHOOK_SECRET`.

### 3. Latency is a cycle, and the floor is 30 seconds

`POLL_INTERVAL_SECONDS` defaults to 60, and a positive value below 30 is raised to 30: a typo'd `1`
must not turn the harness into a hammer. Only a positive integer gets that treatment. `0`, a negative,
a fraction or junk refuses the boot instead, which is the same split `PI_WAIT_INTERVAL_MS` makes.
The effective delay is the larger of your interval and any `x-poll-interval`
GitHub asked for, so it can be longer than you configured and never shorter than 30.

### 4. A reopen inside one cycle is invisible

The open PR list shows presence, not transitions. A pull request closed and reopened between two cycles
was never absent from the list, so nothing fires. A reopen that also pushed fires a single `reopened`
where webhooks would fire two events, and the fresh sha still rides the job. Both are stated because
they are the price of diffing a list rather than receiving events.

### 5. A deep backlog is skipped, loudly

The events endpoint has no `since`, so the poller reads at most five pages of it per repository per
cycle. A backlog deeper than that is skipped with an explicit log line rather than stalling the cycle.
Comments self heal, because their cursor advances and the next cycle collects the rest.

### 6. A bad edit stops a poller that starts on it

A running poller keeps the last `triggers.json` that loaded and logs `triggers_reload_invalid`. A poller that starts
on an invalid file exits 2 and its service manager leaves it down, while the worker goes on with its old schedules, so
nothing but the poller's own log says polling stopped. `pi-dispatch service` installs no poller unit: `POLL_WITH_RECEIVER=1`
lets the receiver's service poll as well, and any other poller service is one you set up yourself, and its restart after an upgrade or a reboot is when this happens. Check each edit
before you move it into place ([Check a file before you swap it in](triggers.md#check-a-file-before-you-swap-it-in)):
`pi-dispatch triggers check` names the poller when it would refuse the file. Afterwards `pi-dispatch status` says when
no poller has published a heartbeat, and why a poller would refuse the file ([Is it running](#is-it-running)). A watch
source whose push secret (its `secretEnv`) is unset is not such an edit: only `serve`, which verifies pushes with it,
refuses it, and the poller starts on the file and takes it live (earlier releases refused it at the poller's start).

## Moving to webhooks later

An App made with `--no-webhook` can take webhooks once you have a public URL for the receiver. In this order:

1. In the App's settings on GitHub, under Webhook, set your receiver's URL and a webhook secret, and leave **Active**
   unticked for now. If `.env` already has a `WEBHOOK_SECRET` that another GitHub webhook uses, give the App that
   value: the receiver checks every GitHub delivery against that one secret. Otherwise make a new one and put it in
   `WEBHOOK_SECRET`. The wizard wrote none for this App. Then set `GITHUB_INGEST=both` in `.env` (the wizard wrote
   `poll`), so the receiver serves GitHub while the poller keeps running. A new App made with
   `pi-dispatch setup github --webhook-url` over this `.env` writes `both` itself, and its secret.
2. Start `pi-dispatch-receiver` where that URL reaches it. If one already runs, restart it: it decides whether to
   serve GitHub, and reads `WEBHOOK_SECRET`, only when it starts. Until then a GitHub delivery gets a 404, or a 401
   against an older secret.
3. Tick **Active**, and wait until the App's **Recent Deliveries** (under **Advanced**) shows the next event with a
   green tick, a 2xx answer. The poller keeps running meanwhile, so nothing is missed while you wait. A 401 there means
   the two secrets differ, and a 404 that the receiver is not serving GitHub yet (it read `GITHUB_INGEST=poll` when it
   started: set `both` and restart it). If nothing shows at all, check the
   App's **Permissions & events**, under Subscribe to events.
4. Then stop the poller. Stopping it first leaves a gap in which no event is seen, by either. While both run, each
   event arrives twice, under different ids. Repeats are normally merged into one job, but not around a run that takes
   steering: a comment can reach such a run twice, and once it has ended, the other copy of an event can start it again
   ([steering.md](steering.md#per-forge)). Keep the overlap short. Once the poller is stopped, set
   `GITHUB_INGEST=webhook`: a poller started again by mistake then refuses to start. The receiver treats `both` and
   `webhook` alike, so it needs no restart for this.

If you start the poller again later after more than `POLL_CATCHUP_MINUTES` (an hour by default), it starts from now
and acts on none of the events the webhook handled meanwhile; sooner than that it catches up on them, and an event
whose webhook job was queued more than ten minutes before, or whose run has parked, can then start a second job.

## Reference

| Variable | Default | Meaning |
|---|---|---|
| `GITHUB_INGEST` | unset | which transport carries GitHub, read by `serve` and `poll` alike. `poll`: `serve` mounts no GitHub route and needs no `WEBHOOK_SECRET`. `webhook`: `poll` refuses to start. `both`: the two run side by side, for a move between them. Unset, `serve` serves GitHub when your triggers name it or `GITHUB_AUTH_SOURCE` is set. Any other value refuses every receiver command at boot |
| `POLL_REPOS` | unset | comma separated `owner/name`, deduplicated. Unset means discover from the App installation, and is a boot refusal under any auth source but `app` |
| `POLL_WITH_RECEIVER` | unset | `1` lets the receiver's service (`pi-dispatch service install --receiver`) poll GitHub in the same process, so one service does both. The setup talk sets it with the App it makes. Leave it unset where `poll` runs as a service of its own, or GitHub is read twice |
| `POLL_INTERVAL_SECONDS` | 60 | seconds between cycles, floored at 30 (a positive value below it is raised; 0, a negative, a fraction or junk refuses at boot), raised further by GitHub's own `x-poll-interval` |
| `POLL_CATCHUP_MINUTES` | 60 | how long a poller may have been away and still catch up when it starts again, counted from when its next poll was due; a repository overdue by longer starts from now (see [How it works](#how-it-works)). `0` never catches up. 50400 (35 days, the cursors' lifetime) or more always resumes, as the poller did before this setting; a negative, a fraction or junk refuses at boot |
| `RECEIVER_IDENTITY_RETRY_SECONDS` | 600 | how long the boot's identity lookup retries a transient failure (a 502, a refused connection, GitHub mid-restart) before exiting 1 for the supervisor, floored at 60 with the same raise-or-refuse rules; the poller's gate and `serve`'s arms share the one window |

`WEBHOOK_SECRET`, `RECEIVER_PORT`, `RECEIVER_BIND`, the other forges' webhook settings and a watch source's push
secret are `serve` concerns, and `poll` neither uses nor judges them: it reuses the receiver's loader rather than
forking it, as a command that does not listen, so what it does judge (the triggers file, the GitHub auth settings,
`GITHUB_INGEST`, `RECEIVER_IDENTITY_RETRY_SECONDS`) is parsed exactly as `serve` parses it. Everything in
[`docs/secrets.md`](secrets.md) about the receiver applies here unchanged: the poller holds the same forge credential
and the same queue URL.
