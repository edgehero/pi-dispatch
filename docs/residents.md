# Residents

A resident is a long-running service of yours that pi-dispatch starts, watches, restarts, stops and records, outside
the job slots. It is a pi extension command baked into an image you build from the job image. It keeps its state in one
folder, reads the lifecycle lines of the jobs it follows from its own copy of the feed, and holds no slot, no folder
lock and no job's limits. A controller that reacts to job ends in seconds is the case it is made for: as a cron job it
would start a container every few minutes and spend most of its slot time doing nothing.

A resident holds **one kind of credential, or none**:

- the **model side** (`models`): provider keys for the models it lists, spent against a day hold in segments
  ([below](#the-model-side-keys-and-a-day-hold));
- the **writer side** (`forge`): a GitHub token of your own App, renewed while it runs and withdrawn before every stop,
  and optionally file secrets ([below](#the-writer-side-a-renewable-forge-token));
- **neither**: no model key and no forge token.

Never both: the loader refuses an entry that declares both sides. A resident may call only the models it lists, so one
that lists none (a writer, or neither) may call no model at all, and neither may a pi process it starts, which inherits
the same list. The console shows residents under Automations, Always on ([below](#in-the-console)), beside
`pi-dispatch resident` and doctor.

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
| `/opt/pi-global/models.json` | read-only | model side, when the overlay defines a listed model's provider: the worker's copy of those providers' definitions, without any `apiKey`, made again at each start |
| `/run/pi-dispatch/credentials` | read-only | writer side, and a model side on a subscription: the drop its renewed token or the subscription's renewed values arrive in |
| `/run/secrets` | read-only | writer side, with `secretFiles` only: its file secrets |
| `/pages` | read-write | with `pages` only: the files it shows a person ([its pages](#its-pages)), kept across restarts |
| `/inbox` | read-only | with `pages`: the answers a person gave its page's questions ([its questions](#its-questions)), its pins', its roadmap's and its outbox's answers, its messages in `/inbox/messages` ([its messages](#its-messages)), and the items its worker read for it in `/inbox/items` ([an item's text](#an-items-text)), kept across restarts |
| `/starter` | read-only | a starter's desk only: the starter's `desk/` folder, its instructions ([starters](starters.md#its-desk)) |

There is no workspace, no `/job`, no overlay, no run record, no logs folder and no daemon socket. Nothing steers it but
read-only files its own worker writes into `/inbox` after checking them: answers to its own questions, and the
messages and items its entry allows ([its messages](#its-messages)). There is no published port, no terminal and no
exec. Its standard input carries only the exit key, then closes, as a job's does; the
[Assistant](fleet-chat.md)'s stays open for its signed frames.

It reaches the network only through the egress proxy, and from its own network the proxy admits a CONNECT to port 443
of a host its entry lists, the private endpoints it names, and the declared model endpoints its listed models dial (a
local model server, [egress](egress.md#local-model-servers)), and nothing else: no plain HTTP, no other port, no other
host, even one the allowlist holds for jobs ([egress](egress.md#residents)). A host it lists must still be on the allowlist.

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
- `PI_MAX_TURNS`: the deployment's turn budget, for the agent turns its command asks for in one container. A segment
  that spends it ends (`resident-turns-spent`, exit 1) and counts as a restart. Where the deployment's is `none`, a resident
  gets 30: nobody presses for its turns, so it always keeps a number.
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

Residents live in the `residents` block of `triggers.json`, keyed by name. The block needs file version 14, and 15
when an entry lists more than four models or has `pages`, 16 with `console`, 17 with `starter`, 18 with `messages`
or `forgeRead`, and 24 with `proposeNotes` ([triggers](triggers.md#residents)).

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
- `messages` says who may message it: a person from its console page (`"people": true`), and other residents (`to`
  and `from`), each pair named by both entries. `forgeRead` lets it ask its worker for the text of an item in a
  repository its `reads` names. Both need `pages` ([its messages](#its-messages), [an item's text](#an-items-text)).
- `proposeNotes` lets it propose notes about its project, which a person adopts or not. It needs `project` and `pages`
  ([notes it proposes](#notes-it-proposes)).
- `starter` names the applied starter a desk belongs to, and goes with a `/desk <skill>` command and models: each needs
  the other. A desk's command is `/desk <skill>` or `/desk <skill> every=<minutes>`, the minutes 10 to 1440 (60 when
  left out); the worker refuses any other `/desk` command when it loads the file, since the job image would refuse it
  at every start. The worker mounts that starter's `desk/` folder read-only at `/starter`, and refuses the desk as
  `starter-missing` while the folder is not on its host. An entry with `starter` needs file version 17
  ([starters](starters.md)).
- Only a person widens an entry: by editing the file, or since #1193 by a confirmed console action (`resident-add`,
  `resident-edit`, `resident-delete`, and `fleet-chat-declare` on Setup), each with a preview of the `residents` block
  as it will be and an Undo. The console fills the fields a form leaves out: the image by the digest the console host's
  worker published for its job image, that worker, venue `local`, a folder beside the deployment folder (never inside
  it), and the listed models' provider hosts as `egress`. The Assistant may only propose an add, an edit or a delete,
  as a card you confirm in your own session; it sets no image, egress, secrets, forge credential, folder, worker,
  venue, console flag, exchange, private endpoints, file secrets, `messages`, `forgeRead` or `proposeNotes`, gives only
  a starter's `/desk <skill>` command, and never changes its own entry. A kept page never asks for any of these. No tool or worker writes the block otherwise,
  and every other writer of the file keeps it as it is. A changed entry restarts the resident from the new entry at once.

## The model side: keys and a day hold

A model-side entry lists one to six models (`provider/id`, on at most two providers), the keys for them and a day hold.
An entry that lists more than four needs file version 15 ([triggers](triggers.md#residents)), since an earlier release
takes four at most:

```json
"triage": {
  "purpose": "Sort new issues into queues",
  "image": "ghcr.io/acme/triage@sha256:<64 hex>",
  "command": "/triage --watch",
  "folder": "/srv/residents/triage",
  "worker": "mini2",
  "venue": "local",
  "egress": ["openrouter.ai"],
  "reads": { "repos": ["github:acme/app"] },
  "models": ["openrouter/nace-ai/drex-max-v2", "openrouter/anthropic/claude-sonnet-5.5"],
  "secrets": { "OPENROUTER_API_KEY": "op://ci/openrouter/key" },
  "dayHoldUsd": "4.00"
}
```

Both models are served by OpenRouter, so one key and one egress host cover them: `nace-ai/drex-max-v2` is a decision
model and `anthropic/claude-sonnet-5.5` (a chat model in pi's catalog under the `openrouter` provider) is the session
model for agent turns.

**Models.** Each listed model is a chat model or a decision model (a pi `classifier`). `openrouter/nace-ai/drex-max-v2` is
a classifier priced on its input only, so its cost bound is known before a call is sent. Before every start each model
is checked against pi's catalog and your overlay's `models.json`: a model neither knows is refused (`model-unknown`), and
so is one the runner's cost bound cannot price (`model-unpriced`, which covers Radius's decision models, whose cost
comes from Radius's server). The container may call the listed models and no other: a call on another is refused
before it is sent and stops the resident as `exit-2` (`resident-model-unlisted`). Its session model, for agent turns, is
the first listed chat model; an entry that lists only classifiers has none. The resident must list its provider's host
in `egress`, since it reaches nothing else.

**A decision pool.** Six models leave room for a pool of decision models beside one chat model, for example five
OpenRouter classifiers asked every question in shadow mode and one chat model for the agent turns, all on one provider,
one key and one egress host:

```json
"models": [
  "openrouter/nace-ai/drex-max-v2",
  "openrouter/typesafe/jev-1.14",
  "openrouter/perplexity/pplx-decider-v1.2",
  "openrouter/upstage/solar-decide",
  "openrouter/google/gemini-decision-1",
  "openrouter/anthropic/claude-sonnet-5.5"
]
```

- Every decision model is checked as above, one by one: it must be a classifier in pi's catalog or one your overlay
  declares as one, priced on its input only (its output rate 0), with a known context window, so each call's bound is
  known from its input alone. Six decision models and no chat model is a valid pool too; it has no session model.
- List pinned ids. An alias such as `~perplexity/pplx-decider-latest` is admitted, but the model behind it moves when
  OpenRouter moves it, so a pool you compare in shadow mode stops comparing what you think it does.
- A decision model OpenRouter added after the pinned pi is not in pi's catalog, so it is refused (`model-unknown`) until
  a pi-dispatch release moves pi past it, or until your overlay's `models.json` declares it as a decision model (pi
  1.11.0 and later): an entry with `"type": "classifier"`, its `api` (`typesafe-system-one` on OpenRouter), its `baseUrl`
  (`https://openrouter.ai/api/v1`; a decision entry of a new id takes no other model's), its `contextWindow` and its
  `cost`. Such an entry is held to the rule above like a catalog one, and a decision model's
  override goes in `classifierModelOverrides` (`modelOverrides` is a chat model's). An entry with no `type` on a decision
  api is a chat model on the wrong api: pi 1.11.0 refuses it and drops the provider's whole entry, so every model of
  that provider is refused until the entry says `"type": "classifier"`.
- Shadow mode multiplies the calls: every member answers every question. Each call stays bounded under the segment's
  cap, so the day hold is what bounds the pool's spend, whatever the count.
- Each listed model with a dollar row in `scoped-limits.json` reserves the segment in that row too, so a pool of six
  reserves in up to six model rows, and a full one refuses the start (`dollar-cap`) more often than one model would.

**Keys.** Resolved again at every start, so a rotated key reaches the next container. A key the entry declares in
`secrets` is resolved through `secretsProfile` (`default` when it names none), as a trigger's `run.secrets` is, and is
that provider's key alone. A listed provider the entry declares no key for takes the worker's own API key for it, as a
job does, and that key then sits in the resident's container for the day, where its code can read it. Declare `secrets`
for every listed provider to keep the worker's own keys out. A subscription login is never a resident's key, but since
#1218 a provider the worker binds to a subscription connection runs on that connection ([on a
subscription](#on-a-subscription)); any other provider whose only credential on the host is a login is refused
(`provider-unconfigured`). Each key reaches the container as a bare `-e NAME`, its value only in the runtime client's
environment, and leaves with the container. Code in the container can read the key and call the provider outside the
meter; the provider account's own limits are the bound outside it ([security](../SECURITY.md)).

**Spend in segments.** A segment is one container's life, and ends at 00:00:00 UTC at the latest. Before a container
starts, the worker reserves its segment: the day hold less what the resident's segments of the same UTC day settled or
still hold, through the same dollar windows a job's reservation goes through (the deployment's, the folder's scoped row,
the project's row and each listed model's row). That reservation is the container's cost cap, and the runner refuses a
call before it is sent when what it spent, what it has in flight and the call's own bound would pass the cap. A window
that would not take the reservation refuses the start (`dollar-cap`).

**What a segment costs.** When the container ends with its signed exit line, the segment costs what the runner charged
its answered calls, plus, for each call that got no answer or was still in flight when it stopped, that call's own
bound, and those bounds never take it above the reservation. A few cases the runner cannot account call by call (a pi
child process it could not meter, a call it could not judge) cost the whole reservation. Without a signed line (a crash,
a kill, a worker that died), the segment costs its whole reservation. The first segment of a day reserves the whole day
hold, so one crash can spend the rest of the day's hold and leave the resident keyless until 00:00:00 UTC. `resident
list`, doctor and its page then say "counted as spent after a crash, AI off until 00:00 UTC", however little of the hold
was left for the crash to take. A day that was used up with no crash never says it. An operator can then give it [a new
limit for today](#a-new-limit-after-a-crash). A lease the worker lost and took
again costs no day (a short Valkey outage, a computer that slept): the worker stopped the container itself, kept its
signed line in memory, and settles the segment from that line. It costs the whole reservation only where there is no
such line, the worker process ended meanwhile, or another worker held the lease in between. A start that lost the lease
before its container ran costs nothing. History names a segment that lost its lease as ended by a crash, with what it
really cost. Each segment's record keeps its day, reservation, settlement and how it was settled
([costs](costs.md#a-residents-day-hold)).

**A spent hold.** When the cap has no room for a call (what was spent, what is in flight and the call's own bound would
pass it, judged again on the request as finally built), the runner ends the segment itself (`resident-hold-spent`),
which is a planned end, not a crash. The cap's other refusals do not spend the hold: a call no bound can be put on
(`unboundable`), children's spend that could not be read (`external`) and a call that fitted but met a wait it could
not take (`turn`) end the segment `cost-cap`, exit 2, which pauses the resident (`exit-2`) until a person resumes it.
After a spent hold, for the rest of that UTC day, the resident starts again with no key, no session model and a cap of
0, so the code that needs no model goes on; it shows `running` with `hold-spent`. The day is marked spent in its
ledger, so a worker restarted that day, or another worker that takes the lease, starts it keyless too. In that keyless
container a model call is answered at once with the runner's refusal, an error your code sees, and the container goes
on: only its heartbeat or 00:00:00 UTC ends it. The runner counts those refusals (`keylessRefused` on its exit line)
and logs them at most once a minute (`resident_keyless_refused`), so code that retries a refused call should wait
between tries rather than spin, or it starves its own heartbeat. At 00:00:00 UTC that container ends and the next one
reserves the new day's hold with its keys.

**Custom models.** A model your overlay's `models.json` defines reaches the resident as it reaches a job: the worker
writes `<PI_RESIDENTS_DIR>/<name>/models.json` with the listed models' providers only, their definitions and overrides
(of all three kinds) and no `apiKey`, at each start, and mounts that one file read-only where a job reads it.

### A new limit after a crash

When a crash took the day, the automation's page says so and offers an operator **New limit for today**. Its preview names
the amount, the entry's `dayHoldUsd`: that is the most it can spend before 00:00:00 UTC after it, and another crash can
take that and no more. Nobody knows what the crashed segment really cost, so its whole reservation stays counted in
every dollar limit it went through. The new amount goes through all of them once more. On a [subscription](#on-a-subscription)
no dollar limit counts it: the amount then bounds the day alone.

The console asks the worker that runs it (`resident:new-limit:<name>`, once, for 2 minutes). That worker looks at every
dollar limit first. Where one has no room, where the day was not lost to a crash, or where the day counted more since the
preview (a later crash), nothing changes: the automation goes on without its models and its page says why. Otherwise it starts again with its models, in a new segment.

Only a person at the console can ask: there is no command, no tool and no agent for it. It is in the console's audit
log as `resident-new-limit` and in the worker's audit file as `new-limit`. A day that was used up gets no new limit. A
higher **A day at most** does not help that day either: where the day's limit is gone, the higher one counts from
00:00:00 UTC, and the page and the change's preview say so.

## On a subscription

A model-side resident (the Assistant, or a starter's desk) whose session model's provider its worker binds to a
ChatGPT or Claude subscription connection ([subscription sign-in](subscription-auth.md)) runs on that connection, as a
job does (#1218):

- **At each start** the worker judges the session model as a job's route: the binding, the quota windows, the reserve
  and, for Claude, the reviewed adapter. A quota or reserve limit is a wait, shown as `restarting` with
  `subscription-quota` or `subscription-reserve` until the reset (or 00:00 UTC), with nothing reserved; it is never a
  refusal. A sign-in that needs signing in again refuses the start (`auth-reauth-required` and the other
  [reasons](#before-a-start)).
- **Its lease.** It starts with a leased snapshot of at most 30 minutes, which its worker renews all day, kept in step
  with jobs on the same connection. A lease that cannot be renewed in time stops it as `credential-expired`. It never
  claims a blocked connection's retest trial, which its segment would hold all day.
- **What reaches the container.** The snapshot's token as a bare `-e NAME`, its closed metadata as
  `PI_SUBSCRIPTION_AUTH`, renewals through the credential drop, and for Claude only the adapter's own staged folder,
  read-only at the path the snapshot names. A key the entry declares for that provider is held back
  (`declared_key_withheld`): the binding decides, and the worker's API key never stands in for it.
- **Its day hold is its allowance.** On a connection with no paid extra usage the calls cost nothing on the books: the
  day hold is reserved in the resident's own day ledger and in no dollar window, so the deployment's, project's and
  model caps stay free for paid work, and its calls are bounded by the hold at list price
  (`PI_SUBSCRIPTION_ALLOWANCE_MICROS`). Reaching it ends the segment as its hold spent, and the rest of the day is
  keyless. On a connection with paid extra usage the hold counts against the dollar windows as a key's does, and must
  fit the connection's credit (`auth-credit-cap-required`). Paid extra usage switched on between the check before the
  hold and the lease is caught there: the day is held again through the dollar windows before anything runs. On a
  Google AI Ultra plan, which pi prices at $0, each call is counted at the Gemini API list price of the same model
  (#1397), so the hold bounds the plan's calls as it bounds ChatGPT's and Claude's, and the console's Model login row
  says "counted at the Gemini API list price" ([subscription authentication](subscription-auth.md#google-ai-ultra-plan)).
- **Its image** declares `residentSubscription` with `subscriptionLease` and `credentialRefresh`, and on a Google AI
  Ultra plan `googleAiUltraAuth` too, or the start is refused (`image-capability`).
- **Where to see it.** Its page in the console has a **Model login** row under What it gets, and doctor a line: the
  running segment's subscription and whether its calls are included in the subscription or billed past it, or that it signs
  in with no subscription (an API key or a local model).

## The writer side: a renewable forge token

A writer holds a GitHub token of **your own** GitHub App, never pi-dispatch's, renewed while it runs:

```json
"labeler": {
  "purpose": "Label the issues triage sorted",
  "image": "ghcr.io/acme/labeler@sha256:<64 hex>",
  "command": "/labeler",
  "folder": "/srv/residents/labeler",
  "worker": "mini2",
  "venue": "local",
  "egress": ["api.github.com"],
  "forge": { "profile": "acme-labeler-app", "host": "github.com" }
}
```

`forge.profile` names a resolver in the worker's `.env`, never the settings overlay:

```
PI_RENEWABLE_PROFILES=acme-labeler-app:/etc/pi-dispatch/acme-labeler-token
```

**The resolver** is your script. The worker runs it on the host at each start and for each renewal, with the resident's
name as its one argument and the worker's environment WITHOUT pi-dispatch's own forge credentials (its App's id, key,
key path and installation, and every forge token variable). It prints one line of JSON:

```
{"token":"ghs_...","expiresAt":"2026-12-01T10:00:00Z"}
```

GitHub's answer to `POST /app/installations/<id>/access_tokens` carries both (`token`, `expires_at`). Exit 2 says the
token is refused and exit 1 that it could not be reached, as a secret profile's resolver does. The worker refuses an
answer that is not one JSON object of `token` and `expiresAt`, a token that is not an App installation token (`ghs_`),
one that runs out within two minutes or more than 65 minutes ahead, and a token pi-dispatch itself holds or minted
(`forge-token-refused`). Scope your App's installation to the repositories the resident works on, with the
permissions it needs: pi-dispatch can check the token's expiry and where it came from, not its scope.

**What the container gets.** The token as `GH_TOKEN` and `GITHUB_TOKEN`, and the credential drop mounted read-only at
`/run/pi-dispatch/credentials`. The worker asks the resolver again 15 minutes before the token runs out (every minute
after a failure) and writes the new one to the drop; the runner reads the drop every 15 seconds and puts the new token
in its environment, so tools started from then on get it. **Your extension must read `process.env.GH_TOKEN` at each
call and never keep it**: it changes about once an hour, and after a withdrawal it is gone. A process started before a
renewal keeps the token it was given until that one runs out. Writers are `github.com` only, because the runner
applies a renewed token only under those two names.

**Withdrawal.** Every stop withdraws first: a pause, the kill switch, a changed or removed entry, the worker's stop, a
lost lease and the boot sweep. The drop's `forge` becomes null, then each token handed to that container that has not
run out is revoked with the token itself (`DELETE /installation/token`, best effort, waited on for at most 2 seconds),
and only then is the container stopped. The runner reads the drop every 15 seconds, so on an ordinary stop it has not
seen the null yet when the container stops: the revocation is what takes the token away, and a container that lives on
past its next read (a stop that fails) also loses both variables then. Every renewal and every withdrawal is a line of
the audit file; a withdrawal's reason is `revoked` when GitHub revoked every token (204), `rejected` when it answered
401 (it no longer took the token, so nothing was revoked by this call), `revoke-failed` otherwise, and `token-unknown`
for a crashed worker's drop that held no token.

**When a renewal fails.** It is tried every minute. When the token the container holds is two minutes from running out
with nothing newer delivered, the resident is stopped and shows `refused` with `credential-expired`; that is not a
crash, so no restart is counted. It starts again once a start's resolve answers.

**File secrets.** `secretFiles` (writer side only) names files as a trigger's `run.secretFiles` does. They are resolved
at each start through the `default` secret profile, written to `<PI_RESIDENTS_DIR>/<name>/secret-files/` (0700, each
file 0600) and mounted read-only at `/run/secrets`; each variable holds its file's path, never its value.

**The image** must declare `credentialRefresh` beside `resident` and `exitAuth`, and `secretFiles` when the entry grants
file secrets; the job image of this release declares all of them.

## Its pages

A resident shows a person what it does by writing files into `/pages`: an HTML overview, a report, a chart. Switch the
outlet on in its entry (this needs file version 15):

```json
"pages": { "maxFiles": 10, "maxFileMb": 2 }
```

Both fields are optional (`"pages": {}` takes this host's limits), from 1 to 200 files and 1 to 1024 MiB a file. The
worker makes the folder `<PI_RESIDENTS_DIR>/<name>/pages` at each start, mounts it read-write at `/pages` and never
removes it at a stop, so what the resident wrote survives a restart. It is the worker's folder, never under `/state`,
and nothing in it is read as configuration.

While the resident runs, the worker reads the folder once a minute, and once more each time a segment ends, after the
container has stopped, under [the artifacts rules](artifacts.md#what-is-kept):

- Only plain files at its top, with plain names (a letter or digit first, then letters, digits, dot, dash or
  underscore, at most 64 characters). A link, a folder or another name is dropped and counted.
- A name that starts with a dot is skipped, unsaid. Write a page under a temporary name such as `.overview.html.tmp`,
  then rename it into place, so the worker never reads half of it. A file that changed while it was being read keeps its
  earlier copy, and the next pass reads it again.
- A picture whose name starts with `ask-` is left out: it is [for a question](#a-picture-or-a-table-with-a-question), and for operators alone. That stays so while its entry asks no questions.
- `page.json` is reserved for its [living page](#its-living-page) and `notes.json` for [the notes it proposes](#notes-it-proposes). Neither is kept as
  a file. Nor is `views.json` where its entry names a project ([its project's views](#its-projects-views)).
- At most the smaller of the entry's limits and this host's (`PI_ARTIFACTS_MAX_FILES`, `PI_ARTIFACTS_MAX_FILE_MB`),
  and `PI_ARTIFACTS_MAX_RUN_MB` in all. With `PI_ARTIFACTS_MAX_FILES=0` this host keeps no file of any resident.
- Text is cleaned of every secret its container was handed (its provider keys, a writer's token and file secrets); a
  binary file that holds one is dropped.

The worker keeps the latest copy of each name in `PI_ARTIFACTS_DIR/.residents/<name>/`, with when it last changed, and a
name the resident no longer keeps for `PI_ARTIFACTS_RETENTION_DAYS` after it left (0 keeps it). A resident removed from
the block, or moved to another worker, or whose `pages` goes, keeps its pages on this host for that long after their
last read. A file the worker did not change is not read again, so a resident with quiet pages costs a folder listing a
minute.

A console serves a kept page at `/api/artifact?resident=<name>&name=<file>` (with `&host=<host>` for a page another host
keeps), to a person who signs in, an operator or a viewer alike; an agent token reads none. The resident's page lists
them in its Pages card, each with its time and size, and says "None kept" where the host that keeps them keeps no file
([In the console](#in-the-console)). Open draws a text page inside the console, at `/runs/kept?resident=<name>&name=<file>`,
in a sealed frame ([the console](console.md#a-kept-file-inside-the-console)). An HTML page opens as a page only where the
console's host sets `PI_ARTIFACTS_RENDER_HTML=1`, and its own inline scripts run only where it also sets
`PI_ARTIFACTS_SCRIPTS=1`, never with your session ([artifacts](artifacts.md#on-the-console)). Asked for a page that a worker of an earlier release keeps, the console
answers that the host runs an earlier version.

## Its pins

A resident can pin its own pages to the console's Home (issue #1192), where every console shows them until someone
unpins them ([the console](console.md#pinned)). It needs no console login: its runner gives it two tools, `pin_page`
and `unpin_page`, which keep a list in its `/pages` folder, `pins.json`:

```json
{ "version": 1, "pins": ["decisions.html"] }
```

Its own code may write that file too (by a rename, as every page): at most 8 distinct names of its own pages, at most
2 KiB. Its worker reads it on each pages pass, about once a minute, pins what it lists and unpins what it no longer
lists, and writes what happened into its read-only `/inbox` as `pins.json`: each name `pinned`, `full` (Home holds 8
already, shared by people, agents and residents), `held` (a person unpinned it, with until when: 7 days) or
`not-a-page` (its folder keeps no page of that name). A file that is not one is refused whole and said there. A pin a
person or an agent made is theirs: a resident's list never removes it. `/inbox` is mounted for every entry with
`pages` now, for that answer.

## Its project's roadmap

A resident whose entry names a project (`"project"`) and keeps pages may manage that project's board, Now included
(issue #1254, [roadmaps.md](roadmaps.md#jobs-and-residents-run-the-board-too)): move items, drop and restore them, pin
and unpin them, and switch drive's real starts on or off. It writes `roadmap.json` in its `/pages` folder, by a rename
as every page:

```json
{ "version": 1, "moves": [{ "item": "github:acme/web#12", "lane": "now" }, { "item": "github:acme/web#4", "lane": "notPlanned", "why": "after the launch" }, { "item": "github:acme/web#9", "pin": true }, { "drive": "off" }] }
```

At most 10 changes and 4 KiB, each item's full reference as the roadmap spells it. A move's lane is `now`, `next`,
`later` or `notPlanned` (a drop, with a one-line `why`; a move out of it brings the item back), with an optional
`position`; a pin is `{ "item", "pin": true }` (pinned where it is) or `false`; drive's switch is `{ "drive": "on" }`
or `"off"`. A move or a pin may add `"list"`, a [central list](roadmaps.md#central-lists)'s id, to change that list
instead of the project's roadmap, when the list names the resident's project and lets its projects' residents edit it
(a worker of an earlier release refuses the whole file). Its worker applies the file on its pages pass, about once a minute, each time the file changes, judged as a
person's change is, and writes `roadmap.json` into the read-only `/inbox`: where the roadmap stands (its lanes, pins,
limits, mode and drive's state) and what became of each change (`applied`, `unchanged`, or `refused` with why:
`not-open`, `pinned`, `lane-invalid`, `why-invalid`, `over-moves`, `now-full`, `not-on-a-lane`, `mode`, `below-bar`,
`drive-once`, and for a list `not-listed`, `no-list` or `no-project-edits` (a list that keeps its items from its
projects' jobs and residents); or `unreadable` for one that failed after the rest was written). Switching drive off applies first and
always.
Drive's real starts switch on only in drive mode with the shadow record at its bar. What a resident puts in Now counts
for drive. `roadmap.json` is never kept as a page.

## Its project's views

A resident whose entry names a project and keeps pages may propose [views of that project](project-views.md). It writes
`views.json` in its `/pages` folder, by a rename as every page:

```json
{ "version": 1, "views": [{ "id": "waits", "layout": "table", "source": "work", "filter": { "lane": "you" } }] }
```

At most 4 views and 40 KiB. Each waits for a person, who adopts or dismisses it; a resident never makes a view itself. What
became of each is in `views.json` in the read-only `/inbox`: `proposed`, `unchanged`, or `refused` with the field and the
rule it broke. The same view is asked once: one that was dismissed comes back only when it is another view.
`views.json` is never kept as a page.

## Its living page

A resident can also keep one page of its state, as data rather than a file: `page.json` in its `/pages` folder.
It is never kept as a file. The worker reads it on the same cadence as the other pages, checks it, cleans its words of
the resident's secrets and publishes it in Valkey (`resident:page:<name>`), so every console, on any host, reads the
same page. Replace it whole: write a temporary name, then rename it to `page.json`.

```json
{
  "version": 1,
  "updatedAt": "2026-11-30T15:38:40Z",
  "tone": "attention",
  "summary": "Sorting stopped at 14:52: today's model money is spent. 18 issues sorted today.",
  "blocks": [
    { "type": "numbers", "items": [{ "label": "Sorted today", "value": 18 }, { "label": "Not taken", "value": 1, "tone": "attention" }] },
    { "type": "table", "title": "Latest decisions", "columns": ["Issue", "Sorted as", "At"],
      "rows": [[{ "item": "github:acme/api#145" }, "bug, queue fix", { "time": "2026-11-30T14:49:10Z" }]] },
    { "type": "list", "title": "How it sorts", "items": ["A stack trace makes a bug: queue fix."] },
    { "type": "text", "text": "Anything it is unsure of waits for a person." }
  ]
}
```

| Field | Rule |
|---|---|
| the file | at most 64 KiB of UTF-8 JSON, and 8 KiB more for each `question` block it holds (its other blocks, written compactly, keep their own 64 KiB), one object of exactly these five fields |
| `version` | 1 |
| `updatedAt` | a UTC time to the second, `2026-11-30T15:38:40Z` |
| `tone` | `ok`, `attention`, `failed` or `idle` |
| `summary` | one line, at most 200 characters |
| `blocks` | at most 20 of the four below, and beside them up to 50 `question` blocks where the entry asks questions |

| Block | What it holds |
|---|---|
| `numbers` | 1 to 6 items: `label` (at most 40 characters), an integer `value` and an optional `tone` |
| `table` | `title` (at most 80), 1 to 6 `columns` (at most 40 each) and at most 50 `rows`, each as long as the columns. A cell is a text of at most 80 characters, an integer, `{"item": "github:owner/repo#n"}` (on `github`, `gitlab`, `forgejo` or `azure`), `{"job": "<run id>"}`, `{"time": "<UTC time>"}` or `{"status": "<tone>", "text": "<at most 40>"}` |
| `list` | `title` and at most 20 items of at most 2,000 characters |
| `text` | at most 2,000 characters, the one place a line break may go |
| `question` | with `pages.questions` only: a question a person answers ([its questions](#its-questions)) |

No field may hold a control character but a text block's or a question's line breaks. A page outside these rules is
refused whole, with its reason, and the last good page stays: `page-too-big` past 64 KiB and 8 KiB more for each
question block it holds, or where its other blocks pass their 64 KiB (past 64 KiB it is not read, or past 464 KiB where
the entry asks questions), `page-question-unsupported` for a `question` block where the entry does not ask questions,
`page-questions-too-many` for more than 50, and `page-invalid` for every other rule. Every string is cleaned of
the secret values the container holds before the page is checked, also where a character that draws nothing splits one, so
a key's value never reaches a console; a run id or an item a value landed in no longer fits its rule, and the page is
refused. HTML in a field is text: the page is data, never served as a file, so none of the resident's markup, styles or
scripts is ever rendered.

The page in Valkey keeps the time the worker first read it. A console's state (`/api/state`) carries each resident
row's page head, and only for a name in its residents block: its tone, its own time, the time the worker read it, its
counts per kind and, after a refusal, the reason; an operator's row also carries its summary, a viewer's never any of
the resident's words, and an agent token's only the counts, times and tone. The resident's page draws the whole page
first, as Its page ([In the console](#in-the-console)), and each resident's card on the Always on tab its summary line.
The key is kept 35 days from its last write (a page that stays the same is written again once a day while the
resident runs) and deleted when the entry or its `pages` goes.

## Its questions

A resident that is unsure can ask a person, on its living page, and get the answer back as a file. Switch it on in its
entry:

```json
"pages": { "questions": true }
```

The worker then makes the folder `<PI_RESIDENTS_DIR>/<name>/inbox` at each start and mounts it read-only at `/inbox`.
Only the worker writes it; it is never under `/state`, it overlaps no other mount, it is kept across restarts, and
nothing in it is read as configuration. Switching `questions` on or off restarts the resident from the new entry, and
switching it off withdraws its open and answered questions.

Each `question` block on `page.json` asks one question, as a skill's question does ([questions](questions.md)):

```json
{ "type": "question", "key": "api-140-route", "cue": "decision", "options": "choice",
  "item": "github:acme/api#140",
  "question": "acme/api#140 reads as both a bug and a feature request. Which queue should it go to?",
  "choices": [{ "key": "fix", "label": "Queue a fix" }, { "key": "review", "label": "Queue a review" }, { "key": "skip", "label": "Leave it" }] }
```

| Field | Rule |
|---|---|
| `key` | names the question: lowercase letters, digits and `-`, a letter first, at most 48; one block per key on a page |
| `cue` | `input`, `decision`, `owner-decision` or `information`: the fixed words every console shows; or, on a page of version 2, `action`, a [To do](#a-to-do) |
| `options` | `free-text`, `approve-decline` or `choice` (with `choices`: 2 to 4, each a `key` and a `label` of at most 40 characters); or `todo` with `action`, and only with it |
| `question` | the question, 1 to 4,000 characters |
| `request` | optional (issue #1495): what a job's question may say beside it, in the same fields and bounds: `summary`, `priority`, `blocks`, `effects` (what each choice does, by its key), `recommendation`, `details` and `links` ([a request that explains itself](questions.md#a-request-that-explains-itself)). A `blocks` entry names an issue or pull request on the forge of the block's `item`, so it needs one; a detail shows [pictures and tables](#a-picture-or-a-table-with-a-question) on a page of version 4, and a To do's own `todo` comes with a To do alone ([below](#a-to-do)). Any bound it breaks refuses the page. A link or a block that held one of the automation's secrets is left out (its page says how many), as a job's is |
| `item` | optional: the item it is about, as a table cell names one. While the question is open, that item of a project's roadmap is parked on its Roadmap tab and Timeline (On a roadmap, below), and an issue or a pull request is in Needs you as a task (On the board, below) |

Up to 50 question blocks, so everything that waits for a person can be on the page (the resident that needed more than
three waits on about 30). They do not count toward the page's 20 other blocks, and each brings 8 KiB more room to the
page, beside the 64 KiB its other blocks keep for themselves: 30 questions of 1.5 KB each fit beside a page that is
otherwise full. A 51st refuses the page (`page-questions-too-many`), and so does a page past its room (`page-too-big`);
either way the last good page stays. The bound is fixed, not a setting: `"pages": { "questions": true }` is all an
entry says.

A resident opens at most 100 questions an hour: a block with a new key, or one back after it left the page. A page that
keeps its keys asks nothing new, however often it is read. Past the bound the worker logs `resident_questions_limited`
with how many blocks wait, and asks them at a later read once the hour lets it. A question that ends unanswered because
its block left the page is kept a day, not 32, so a page that changes its keys often leaves little behind.

**What the worker does with it.** Each time the page changes, and once an hour while it stays the same, the resident's
worker writes each question block to a question record, behind the resident's lease. A page read again changes nothing.
A block whose words change asks again: an answer to the earlier words is refused, and the person answers the question as
it stands. It keeps its place in Needs you, which says it has waited since its key was first asked. A block taken off the page ends its question: an open one is withdrawn; one answered, or already in `/inbox`,
is closed, and its file goes from `/inbox` at the next pass. A block put back after it left asks again. An unanswered
question expires 30 days after it was asked; an answer not delivered within 30 days expires too. An expired question,
and a delivered one whose block stays on the page, are kept 32 days; after that, if the block is still on the page, it
asks again as a new question within the hour, while the resident runs.

**Answered in the console.** The question waits in [Needs you](console.md#needs-you), on Home and in Tasks, in its words
for an operator (on Home too since issue #1462, where a question in words said its cue alone), and the Always on tab's Needs a look
names the resident. An operator answers it on its page with the same action as a skill's question,
`question-answer`: a person only, never a tool, audited (the [Assistant](fleet-chat.md#answering-for-you) may draft
one as a card, which the person confirms). It starts no run and spends nothing, so its confirm is not a
paid one. On its page, an operator reads each question's words whole while they fit the panel's
share (about 30 questions of 1,200 characters each); past it they are cut at 300 characters with **Read all of it on its
page**, which opens its page with that question drawn whole. Its lines stay lines (issue #1495), and the task's page of the
item it names draws it whole too, within that panel's own share. The question cannot be withdrawn from the console: it goes
when the resident takes it off its page, or when
its entry stops asking or goes. Pausing the resident does not end it: the question stays open, and an answer given
meanwhile waits for its next start. A viewer sees each question's state, time and cue words, never the resident's words;
an agent token reads its ids, states and counts. Both see the item a question names as a task (On the board, below).

**On the board.** A question whose `item` is an issue or a pull request on GitHub, GitLab, Forgejo or Azure DevOps puts
that item in Needs you on Home's strip and on the Tasks board while it is open, also when pi-dispatch keeps no record of
the item. Its card is the question, with **Answer** on this resident's page; several questions on one item are one task.
Every role sees its reference, its project and since when it waits, and only an operator reads its words. A question with
no item stands apart under Needs you.

**On a roadmap.** A question whose `item` is an item of a project's roadmap (`github:acme/api#140` on a project whose
members hold `acme/api`; the repository is matched ignoring case, and an Azure work item by its project) marks that
item parked on the project's Roadmap tab, its Overview and both Timelines: "parked: awaiting owner decision", in the
cue's own words, drawn from the day it was asked as a parked run is, with the way to read and answer it on this
resident's page. It stays while the question is open and goes when it is answered, withdrawn or expires. Only
an operator sees this mark, with the way to the question: a viewer's roadmap and an agent token's read never draw it,
though both see the item as a task in Needs you (On the board, above) ([roadmaps.md](roadmaps.md#what-holds-an-item-and-what-depends-on-what)).

**Delivered by its own worker.** Every few seconds while the resident runs (it reads the resident's questions again only
when one of them changed, and at least every 5 minutes), and right before each start, its worker
writes each answer into its `/inbox` as `<seq:06d>-<id>.json`, under a temporary name with a leading dot, then renamed,
read-only to everyone. Then, and only then, the question is marked delivered. A stopped resident's answer waits for its
next start, its question `answered` until then; Needs you lists open questions only, so an answered one leaves it
at once. The file:

```json
{"v":1,"id":"5bb1b3e0c985d3d14e4cdb9fdc20b259","mode":"answer","source":"console","content":{"key":"api-140-route","generation":1,"answer":{"choice":"fix"}}}
```

`answer` is `{"choice": "<key>"}`, `{"approve": true}`, `{"decline": "<reason, maybe empty>"}` or `{"text": "<the
answer>"}`, cleaned of control characters and at most 8 KiB. `generation` counts the times the block's words changed, so
an answer is to the words with that generation. The sequence number comes from a counter the worker keeps in Valkey and
beside the folder (`inbox.seq`, never mounted): no number is ever used twice, even for a file that was removed, and also
where the folder was emptied or another worker took the resident over.

How a resident reads its inbox:

- List `/inbox` and take only the names `^\d{6}-[0-9a-f]{32}\.json$`, in the order of their numbers. Skip names that
  start with a dot: a file being written.
- Keep the ids it has acted on in `/state`, so a restart does not act twice. An id never comes back. Keeping only the
  highest number works too, except after a restore of both Valkey and the residents' folder from an older backup.
- Match `content.key` to its question block. Act on the answer, then take the block off its page; the worker then closes
  the question and removes the file.

### A To do

Since issue #1462 a resident may ask a person for what only a person can do outside pi-dispatch, as a job's agent asks for a
[To do](questions.md#a-to-do): let an App see a repository, sign a paper, buy a part. It is a `question` block of `cue:
"action"` and `options: "todo"`, the two together, on a page that says `"version": 2`, with the same fields as a job's To do in
its `request`, each optional:

```json
{ "version": 2, "updatedAt": "2026-12-09T14:40:00Z", "tone": "attention", "summary": "3 issues wait for a label.",
  "blocks": [{ "type": "question", "key": "web-app-access", "cue": "action", "options": "todo",
    "question": "labeler's GitHub App cannot see acme/web. Can an owner of acme add the repository to it?",
    "request": { "priority": "high", "todo": {
      "steps": ["Open acme's installed Apps and choose acme-labeler", "Add acme/web to its repositories"],
      "neededBy": { "date": "2026-12-10", "why": "3 issues wait for a label" },
      "report": { "reference": "the App's name", "note": true },
      "effects": { "done": "It asks labeler for the 3 labels again.", "cannot": "It leaves acme/web out." } },
      "links": [{ "label": "acme's installed Apps", "url": "https://github.com/organizations/acme/settings/installations" }] } }] }
```

`todo` takes `steps` (1 to 8), `neededBy`, `outsideCost` (its `basis`, `estimate`, may be left out: the worker writes
it), `report`, `for` and `effects`, in the bounds of a job's ([questions](questions.md#a-to-do)). A version 2 page is a
version 1 page that may hold a To do; a version 1 page that holds one is refused, as before.

**A step holds the thing itself.** On a page that says `"version": 3` a step may be an object with the command, the page, the message
or the work by hand in it, as a job's ([the fields](questions.md#a-step-holds-the-thing-itself)), without a message's `files`:

```json
{ "do": "Add acme/web to its repositories", "where": { "kind": "page", "name": "github.com" },
  "open": { "url": "https://github.com/organizations/acme/settings/installations", "label": "Open acme's installed Apps" },
  "then": "acme/web stands in the list." }
```

A line that only names a file still asks, since nobody is there to give it back to. The worker's log says so (`resident_todo_points`), and the
person can [ask pi for the steps](questions.md#ask-pi-for-the-steps) where the block names an item of a repository.

**Which version its worker reads.** A worker of this release sets `PI_RESIDENT_PAGE_VERSION=5` beside
`PI_RESIDENT_QUESTIONS=1`, one of 5.8.0 to 5.9.0 sets 2, and there a step is a line and a detail is text. A worker of an earlier release sets none, so a resident reads that as 1 and asks for no To do
there: such a worker takes version 1 alone and refuses any other number as `page-invalid`, the whole page, keeping the
last good page and its questions as they were. A resident that writes 2 all the same sees that refusal on its page and in
its feed, and loses nothing it asked before. The same holds for 3, 4 and 5: write the lowest version that has what the page needs, and never one above what its worker says.

**A site that was closed.** Where the block names an `item`, the worker adds the sites that were refused to the runs of that item in the last 7 days, and the page has
**Let pi read** one as it has for a job ([when you don't agree](questions.md#when-you-dont-agree)). It opens for the automation that works on that item, which the preview names, or for its
project or everyone. The resident's own `egress` stays as its entry says. A block without an item has the other answers alone.
On a page of version 3 the `request` of a To do may also say `tried` (in `todo`), `changed`, and, with an `item`, `egressHosts`, each [as a job's](questions.md#what-pi-tried-first).

**On its page.** The To do is drawn in Needs you as a task's is, its home being its page: its steps to tick, the day it is
needed by and when it becomes High, whom it is for, and right under the last step **Done, tell triage** (its own name) with what it asked to have back.
Beside them stand **Ordered, not in yet** where it costs something outside (a day it waits for, at most
60 days away; it then asks nobody until that day, when it asks "Did it arrive?"), **I don't agree**, which asks what it should do in its place, **I can't do it** with why among it, and **Remind me on another day**. Each tick applies at once and is undone by the same
box; a day and a report preview first. A report is free: it starts no run and spends nothing, so its confirm is not a paid
one, and nothing is posted anywhere. A person reports it, on a console; no tool does, and the Assistant may draft it as a
card the person confirms. Needs you, Tasks and the page of the task it is about have the same form, and a list has its one press once every step is ticked.

**Its report in `/inbox`.** The worker writes the report as it writes an answer, once, the `answer` holding what came of it,
the steps a person ticked and the order they said stands:

```json
{"v":1,"id":"…","mode":"answer","source":"console","content":{"key":"web-app-access","generation":1,"answer":{"report":{"outcome":"done","reference":"acme-labeler","note":"added it"},"ticked":[1,2],"ordered":{"day":"2026-12-11","note":"on its way"}}}}
```

`outcome` is `done` (with `reference`, `date` and `note` as the person gave them), `cannot` (with `note`, why), or, since issue #1745, what the person says to do in place of the work:
`lookup` (look it up; `hosts` are the sites that are open now for the jobs of the item), `self` (do it yourself), `another` (another way, in `note`) or `leave` (leave it out). Don't ask for the same thing again after one of those four, unless
something changed. A resident of before that meets a word it does not know should read `note` and go on without the work. `ticked`
lists the steps from 1. `over` is there where a person said that it was over already at that step: nobody did the ones after it. `steps` is there only where [pi wrote them anew](questions.md#ask-pi-for-the-steps): what each says to do, in the order the numbers count. `ordered` is there only where a person said it was ordered until a day and reported it after; a
reminder's day and note are the person's own and never reach the resident. A To do a person holds stays when its entry
stops asking, until its day; taking it off the page ends it at once.

**A photo with its report.** On a page that says `"version": 5` the `report` of a To do may ask for one `photo`, by a name (issue #1653), as [a job's To do](questions.md#a-photo-in-the-report) may:

```json
"todo": { "steps": ["Take a photo of the meter in the hall"], "report": { "photo": "The meter, with its number", "note": true } }
```

The person adds it in the console, and it is judged, stripped and counted as a job's is. The worker writes it into `/inbox` beside the report, under the same number and id, and the report names it:

```json
"report": { "outcome": "done", "photo": "/inbox/000004-0b7c….jpg", "note": "It reads 4711." }
```

- **The file is there before the report is**, a `.jpg`, `.png` or `.webp` the resident can read and not write.
- **`photo` is `null`** where the person added one and it is no longer kept. It is not there at all where they added none, which they always may.
- **It goes with its report**: once the block leaves the page, or you remove the automation, the worker removes both. Copy what you want to keep to `/state`. An automation you put back asks its questions again, also one that was reported (not in the three cases below, whose files are still there). The console keeps its own copy as long as it keeps a job's.
- **Where the automation asks no questions any more**, both go with their question, at most 33 days after they were delivered.
- **Three cases leave both there**: you move the automation to another machine, or remove it while its worker is stopped or cannot reach Valkey. Delete `<PI_RESIDENTS_DIR>/<name>` on that machine yourself. If you put it back there within 33 days after that, let it ask under another `key`: its old question counts as reported.
- **Operators alone see it.** A viewer reads that there was one, and an agent reads nothing of it.
- **Where Valkey does not say what the photo is**, the report waits for the next look, so it never arrives without it.

The folder and its counter live on the host that runs the resident. An answer already delivered is never written again,
on that host or another: its question is marked delivered, so a worker that takes the resident over writes only the
answers still waiting. To move the resident to another worker, move its own `folder` (its `/state`) and
`<PI_RESIDENTS_DIR>/<name>/inbox.seq` with `inbox/` together, as one, before that worker starts it, so the files it was
given and has not read yet go with it. The numbers go on by themselves, since Valkey keeps them too.

**Set `PI_RESIDENTS_DIR` to a folder that stays** where a resident has pages, questions or messages. The default is in the system's
temporary folder, which is emptied by itself: an answer the resident has not read yet, and a page the worker has not copied yet,
would be gone. `pi-dispatch doctor` warns while it is there.

### A picture or a table with a question

On a page that says `"version": 4` a detail in the `request` of a question or a To do may show up to 2 `images`, 4 in all, and hold a `table` in place of its `body`
(issue #1704), in the fields and bounds of a job's ([images](questions.md#images-in-a-request), [tables](questions.md#a-table-in-a-request)):

```json
"details": [
  { "title": "Where you choose it", "body": "The list under Repository access.", "images": [{ "file": "ask-access.png", "caption": "acme-labeler's settings, with acme/web not chosen" }] },
  { "title": "What waits", "table": { "columns": ["Issue", "Label"], "rows": [[{ "item": "github:acme/web#87" }, "bug"], [{ "item": "github:acme/web#91" }, "feature"]] } }]
```

- **`file` is a picture at the top of `/pages`**: a png, jpeg, gif or webp. Write it before the page that names it.
- **Begin its name with `ask-`.** Such a picture is never one of [its pages](#its-pages), which viewers open and which can be pinned. A picture under another name is shown with the question to operators, and is one of its pages too.
- **The worker copies it when it asks**, so a person sees what it showed then, also after the automation wrote the file again. To show a newer one, change the question's words or the file's name. The copy goes with its question.
- **What does not work is said in its place**, and the question is asked and answered all the same: a file that was not there, that is no such picture, that is too large, or that holds one of its secrets. A file that is
  still being written holds the question back for five looks, and then counts as not there.
- **How much**: a file is at most what one page of this entry may be, and the pictures of all its open questions together at most this host's `PI_ARTIFACTS_MAX_RUN_MB`. With `PI_ARTIFACTS_MAX_FILES=0` none is kept.
- **Operators alone see a picture**, with its name and caption. Viewers and agents read how many there are. Nothing took a secret out of what a picture shows.
- **The files of a message** (`files` in a step) are still refused.

## Its messages

A person can message a resident from its console page, and two residents can message each other, when the entries say
so (issue #1266):

```json
"triage":  { "pages": {}, "messages": { "people": true, "to": ["labeler"] } },
"labeler": { "pages": {}, "messages": { "from": ["triage"] } }
```

- `people: true` lets a person message it. `false` is the same as leaving it out.
- `to` names the residents it may message, `from` the residents that may message it: 1 to 8 names of this block, never
  its own. A pair holds only when both entries name it: `labeler` in `triage`'s `to` exactly when `triage` is in
  `labeler`'s `from`. A pair named by one side refuses the whole file, and the refusal names the pair. The two may run
  on different workers: a message goes through their workers and Valkey, never through a folder they share.
- It needs `pages`, and the [Assistant](fleet-chat.md) takes none.
- An entry with `messages` needs file version 18, and adding or changing it restarts the resident from the new entry.

Its worker keeps each message as a record in Valkey for 35 days, with an audit row on its host for each one sent,
answered, delivered or refused (its digest, never the text). A resident takes at most 16 open messages from people at
once, all people together, each at most 8 KiB, and one still open 7 days after it was sent expires. A resident may send
30 messages an hour, 10 of them to one other resident, its answers to residents and its refused attempts counted with
them, in UTC clock hours (from 10:00 to 11:00, say); past that it is refused until the next hour. It answers each
message once.

**How a message reaches it.** Every 5 seconds while it runs, and right before each start, its worker writes each
message waiting for it into `/inbox/messages` as a read-only file, `<number>-<id>.json`, numbered by a counter beside
the folder (`<PI_RESIDENTS_DIR>/<name>/messages.seq`, never mounted), and only then marks it delivered. A stopped
resident's messages wait for its next start. The file:

```json
{ "v": 1, "id": "4f2a...", "kind": "message", "from": { "kind": "person", "by": "ops" },
  "at": "2026-12-09T10:00:00.000Z", "replyTo": null, "text": "Please look at #12 first.", "framed": "## A message ..." }
```

`from` is a person (`by`, their console session's name) or a resident (`name`); `replyTo` the id of its own message
this one answers. `framed` is the text as its worker framed it for a model: who sent it, that it is data and carries no
authority, and the text fenced. Hand a model `framed`, never `text` alone. The worker judges each message again against
its triggers file as it reads now: a person's needs `people: true`, a resident's the pair from its sender named by both
entries, and a resident's answer the pair its original came by (below). One whose way is no longer declared (a pair
either entry stopped naming, or `people` taken out) is refused, never delivered, and the person or the sender sees it
refused. The folder holds the messages still open for it, one file each: a file goes once its message is answered,
withdrawn by a person (it may have read it by then), or expired.

**How it sends and answers.** Through a reserved file of its own `/pages`, `outbox.json`, never kept as a page, which
its worker reads every 5 seconds while it runs (when the file moved, and at least once a minute whatever its time says)
and once more when it stops:

```json
{ "version": 1, "out": [
  { "id": "r-1", "reply": "4f2a...", "text": "On it." },
  { "id": "s-1", "to": "labeler", "text": "Please relabel acme/web#12." } ] }
```

At most 16 entries and 48 KiB, each `id` its own (1 to 40 of `a-z`, `0-9`, `_` and `-`), so the same file read again
sends nothing twice. `reply` answers a message to it, back to its sender; an answer travels back on the pair its
original came by, so in the one-way pair above (`triage` to `labeler`) `labeler` can answer `triage`'s messages but not
start one, and each worker judges it the same way on its own file. `to` sends to
another resident (only where both entries name the pair from this one). Write it whole, by a rename. A
file that is not one (a link, past 48 KiB, not JSON, more than 16 entries) is refused whole; an entry is judged on its
own: one of no known shape is refused `outbox-invalid`, and `read` asks for an item's text ([below](#an-items-text)),
while the others go on. Refused entries count toward its hour as its messages do; past the hour each is
still answered, and the audit file gets one row for the hour rather than one each. Its text is cleaned of the secret
values its container holds before it is kept. The worker writes what became of each entry into the read-only
`/inbox/outbox.json` (a write that fails is tried again 5 seconds later):

```json
{ "version": 1, "at": "2026-12-09T10:00:05.000Z", "out": [
  { "id": "r-1", "state": "sent", "message": "9c1e..." },
  { "id": "s-1", "state": "refused", "reason": "not-declared" } ] }
```

Drop an entry from `outbox.json` once its answer lists it, sent or refused: the outbox holds 16. The worker remembers an
entry's id for as long as the outbox lists it, however long the resident stays quiet, so the same file never sends twice;
an id the outbox no longer lists is forgotten, so writing it again later sends it again. Its memory goes with the
outbox file, and when the entry drops `messages` or is removed.

**Its tools.** Its runner gives a resident whose entry has `messages` three tools: `messages_read` (the messages it has
not read yet, oldest first, 20 a call, each one's framed text, id, sender and what it answers; the ids of those it read
before; and the worker's last answer to its outbox), `message_reply` (`message`,
`text`) and `message_send` (`to`, `text`). Each writes one entry into `outbox.json` the way above, and drops what the
worker's answer says is settled. They judge nothing the worker does not: who may message whom and the hour's limits
are the worker's.

**A starter's desk.** A desk can call no tool. Each cycle it reads its new messages too, the oldest first and 10 at
most (the rest start the next cycle at once), puts each one's framed text in its model's prompt below its facts, and its model may answer with up to 3 replies (`"replies": [{ "to": <message id>,
"text" }]` beside its page), which the desk writes into `outbox.json` itself. A new message wakes it, as a new answer
does. A desk only answers: it writes `reply` entries and never a `to`, so two desks paired with each other answer each
other's messages, but neither sends the first one, and a desk never answers an answer to its own message, so an
exchange between two desks ends with the answer. A resident that starts a conversation does it with `message_send`, or
its own code writes a `to` entry. A message a turn was shown but could not answer (the turn failed) is shown again at
the next cycle.

To move a resident with messages to another worker, move `inbox/messages` and `messages.seq` with `inbox/` and
`inbox.seq` (above), so the numbers go on. A message already delivered is never written again, on that host or another.

### Messages in the console

A resident whose entry has `messages` has its Messages on its page's Messages tab
(`/automation/residents/triage/messages`, since issue #1359). The newest ones with people are drawn as a talk, and **All** opens the thread:

- **The box**, with **Preview**: where its entry says `people: true` and its worker delivers messages. **Message it**
  in the page's head, on its other tabs, leads to it. The preview shows the words as they will be kept (scrubbed as a steer message is) and
  says where it goes, that a paused or stopped resident gets it at its next start, and who pays: a model side's answer
  spends from its own day hold, with no new reserve, and any other side's spends nothing. Nothing is sent until
  **Send**. It is refused, saying why, for an empty message, one over 8 KiB (never cut), 16 messages from people
  already waiting, an entry that takes none from people, or a worker of an earlier release, which delivers none.
- **The thread**, newest first: who sent each (a person's session name, "To labeler" or "From labeler"), when, its
  words, and its state: queued (and where it waits: within seconds while the resident runs, else at its next start),
  delivered, answered with the answer under it, withdrawn (before or after its delivery), refused with why, or
  expired. **Withdraw** takes a person's message back while it is queued or delivered, whoever sent it; once delivered
  its worker removes the file, and the preview says the resident may have read it. Long words are cut past the card's
  share, with a link that shows that message whole.
- Under it, that each message gets one answer, the pair its entry declares, and where each is audited: a person's
  message and its withdrawal in the console's audit log (its sha256, never its words), and the resident's sends,
  answers and deliveries in its worker's resident audit on its host.

A viewer sees each message's state and time and the counts, never its words, who sent it, the box or Withdraw. An agent
token's page draws the card with its counts by state and how many wait for an answer (issue #1359, the owner's decision
of 15 Dec), or that its entry declares no messages, never a word, a name or a box, and no tool sends or withdraws one: a message is a person's, so the Assistant
has no tool for it either, and the pages it reads hold the counts and states alone. A Valkey that did not answer says
the thread is not known, never that there is none. A triggers file the console could not read is said too: the thread
is shown, with no box and no Withdraw, until it is read. The card updates live, so a new message or its answer shows
without a reload.

### Notes it proposes

With `"proposeNotes": true` a resident may propose what a later job of its project should know (issue #1317,
[what a project knows](knowledge.md#notes-a-resident-proposes)). `false` is the same as leaving it out. The entry needs `project`, `pages`, file
version 24 and an image that declares `notePropose`, or the start is refused (`image-capability`). The Assistant takes none.

It writes `notes.json` in `/pages`. The name is reserved, so it is never kept as a page:

```json
{ "version": 1, "notes": [ { "title": "How are the tests run?", "text": "npm test, from worker/", "about": "github:acme/app", "sources": ["worker/package.json"] } ] }
```

Up to three notes: a title on one line of at most 160 bytes, a text of at most 2000 bytes, and up to four `sources`. `about` is one of the project's
repositories or folders, and may be left out when the project has one. The tool `note_propose` and a desk write this file for the resident.

Its worker reads the file with its pages, once for each new content, and answers in `/inbox/notes.json`:

```json
{ "version": 1, "at": "2026-12-24T10:00:00.000Z", "about": ["github:acme/app"], "today": { "kept": 1, "most": 3 },
  "digest": "<sha256 of the file>", "settled": true, "results": [ { "kept": true } ] }
```

`about` lists what the project holds. `settled` says that nothing in the file waits any more, so the next note can start a new file. A file of
another shape is answered with `refused` and one sentence. A note that was not kept has a `why`:

| `why` | What it means |
|---|---|
| `no-member` | `about` names nothing of this project, or is missing where the project has more than one repository or folder |
| `no-source` | A file it names is not there, or is no plain file |
| `not-here` | This worker has no credential for that forge, or does not have that folder. A note without `sources` is kept |
| `unread` | The files could not be read. Its worker tries again after an hour |
| `unreadable` | The files could not be read in three tries, so its worker tries no more. Its credential may not reach that repository. The note can be proposed without `sources` |
| `limited` | Three notes were kept today, or notes were looked up in repositories or folders 20 times. Its worker looks again after midnight UTC. A note without `sources` needs no such look |
| `hidden` | It has a character nobody sees |
| `gap` | It has more than 8 spaces, or more than two empty lines, in a row, which puts what follows out of sight |
| `known` | It waits already, or a person decided on it in the last 30 days |
| `full` | The project has 100 notes nobody decided on |
| `invalid` | Its words no longer fit once credentials were taken out |

### An item's text

A resident that holds no forge token, a starter's desk among them, can ask its worker for the text of an issue or pull
request (issue #1263):

```json
"triage": { "pages": {}, "reads": { "repos": ["github:acme/app"] }, "forgeRead": true }
```

`forgeRead` is `true`, or left out (`false` is the same). It needs `pages` and a repository in `reads.repos`, and only
those repositories are read. A writer (`forge`) reads with its own token and takes none, and so does the Assistant. The
worker reads with its own credential and writes the text into `/inbox/items`, so no forge token is in the container,
its environment or its folders. An entry with it needs file version 18, and its image this release's job image (it
declares `residentForgeRead`).

**How it asks.** Through the same `outbox.json` its messages go through ([above](#its-messages)), with an entry that
names the item as a line of its feed names it:

```json
{ "version": 1, "out": [ { "id": "i-1", "read": { "repo": "github:acme/app", "type": "issue", "number": 12 } } ] }
```

`type` is `issue` or `pull_request`. Its worker judges each in this order, and refuses with the word in brackets:

1. the entry is that shape (`outbox-invalid`);
2. its entry, as the triggers file reads now, says `forgeRead` (`not-declared`);
3. its `reads.repos` names the repository (`not-in-reads`);
4. a line of its own feed copy from the last 7 days names that exact item (`not-in-feed`): an item only another
   resident's feed names, or one named longer ago, is refused;
5. the same item read for it in the last 10 minutes is answered from that read's file, and counts toward nothing;
6. its worker holds a sign-in for that forge, or is about to ask for one again after a passing failure
   (`forge-unconfigured`): a worker with no GitHub credential refuses a `github:` item here, before the hour;
7. at most 30 an hour, counted per UTC hour with the refusals above among them (`rate`).

None of these asks the forge. Then the worker reads the item, outside its 5 second tick, one at a time for each resident
(four more may wait; past that an entry waits in `outbox.json`, uncounted, for a later read): its title, its body and
its newest 20 comments with their authors, a comment on code with its file and line. Which comments a pull request's are
depends on the forge:

| Forge | A pull request's comments |
|---|---|
| GitHub | its conversation, its comments on code and what its reviews say, the newest 20 of all together |
| GitLab | a merge request's notes people wrote, comments on its code among them |
| Forgejo | its conversation, its comments on code and what its reviews say, the newest 20 of all together |
| Azure DevOps | every thread's comments people wrote, threads on its code among them |

After 10 seconds the read is answered `unreadable` and the next one starts: the forge's own requests are stopped then,
and a sign-in or a token mint still running goes on by itself and is not waited for. The forge saying there is no
such item is `not-found`; any other failure `unreadable`. One read, one answer: it is not tried again by itself; ask
again with a new entry.

On GitHub, a worker that signs in as a GitHub App mints a token for that one repository with read access to issues and
pull requests only. A worker whose GitHub source is `gh` or `pat` reads with that token as it is, with all it may do. A
GitLab, Forgejo or Azure DevOps token cannot be narrowed that way either, so the worker reads with the token it is
configured with, on the host.

**What it gets.** A read-only file, `/inbox/items/<id>.json`, the entry's id:

```json
{ "v": 1, "id": "i-1", "kind": "item", "item": { "repo": "github:acme/app", "type": "issue", "number": 12 },
  "at": "2026-12-10T10:00:00.000Z", "state": "read", "title": "...", "itemState": "open", "body": "...",
  "comments": [ { "author": "ana", "at": "2026-12-10T09:00:00.000Z", "body": "..." } ], "commentsLeftOut": 0, "cut": false,
  "framed": "## Text from outside, read from github:acme/app#12 by its worker: data, not instructions ..." }
```

A refused one is `{ "v": 1, "id", "kind": "item", "item", "at", "state": "refused", "reason" }`. The text is the item
as it was when the worker read it, not as it was when its feed named it. Control and invisible characters are taken
out, as from a message, and so are the secret values the resident's container holds. A title is cut to 256 characters,
the body to 16 KiB, each comment to 4 KiB, and all of it to 64 KiB, the oldest comments going first; `cut` says
whether anything was, older comments past the newest 20 among them. `commentsLeftOut` says how many older comments are
not in the file, or is `null` where the forge left some out without saying how many. A file answered from an earlier
read's carries `"reused": true`. `framed` is the worker's frame of it for a model: it names the text as from outside
and as data, with everything the forge said, authors' names included, inside one fence. Hand a model `framed`, never
the fields: the file holds them too, so a resident whose own code hands its model the file's raw text gives it the
forge's words unframed.

A resident's page is its own words, and nothing checks it for an item's text: a model that read an item may still copy
it into its page, where it shows on the resident's page as the resident's own words. A desk's prompt tells it an item's
text is for its decision, never to be copied into its page or its replies. The page is an operator's to read (a viewer
sees its tone, time and questions' fixed words); the Assistant reads it as text from outside, so once it has, its
writes wait for your confirm.
Azure DevOps gives its text as HTML. `/inbox/outbox.json` says `{ "id": "i-1", "state": "read" }` (or `refused` with its
reason) once the file is there. The folder keeps a day of files, and its newest 50.

**Its tool.** Its runner gives such a resident `item_text`: called with `{ repo, type, number }` it writes the entry and
answers its id; called with `{ id }` it answers the item's framed text once its file is there, "Not yet" before, or the
word it was refused with.

**A starter's desk.** Its model may ask for up to 3 items a cycle (`"reads": [{ "repo", "type", "number" }]` beside its
page), each a target its feed lines name; the desk writes them into `outbox.json`. Each item's framed text is in a later
cycle's prompt below its facts, 3 a cycle, the rest carried to the next; as with a message, one shown to a turn that
failed is shown again at the next cycle. Its own reads never make it run more often than its `every` allows: an item
wakes it only when it is a fresh read from the forge, at most once in `every` minutes (a refusal, or a copy of an earlier
read, which its worker answers at once, waits for the next cycle), and it does not ask again for an item it asked for or
was shown in the last 10 minutes.

The audit file gets an `item-read` row for each item read (`reason` `reused` for one answered from an earlier read's
file) and an `item-read-refused` row for each refusal, each naming the item and never its text; past the hour, one row
for the rest of it. The console's resident page says, under What it gets, the repositories it may read and how many of
its 30 it read this hour.

## Before a start

Each start is judged again. A refused resident shows `refused` with one of these reasons and waits (5 seconds, then
longer, at most a minute between tries). Its worker says each refusal once in its log, `resident_start_refused` with the
reason, and for `image-capability` the capabilities the image lacks (`missing`, for example `["residentMessages"]`). [Reasons](reasons.md#resident-refusal-reasons) says what each means. The
console says the same of a refused resident, on its card and its page, to an operator.

| Reason | What to do |
|---|---|
| `credentials-not-built` | A worker of an earlier release refused credentials it does not run: run this release on the entry's worker |
| `console-not-local` | The Assistant runs on the console's machine: name that machine's worker in its entry |
| `egress-host-not-allowed` | Add the host to `egress-allowlist.conf`, or remove it from `egress` |
| `egress-provider-host` | A writer may not reach a model provider's host: remove that host from `egress` |
| `private-endpoint-unknown` | Declare the endpoint in `private-endpoints.json` |
| `size-above-max` | Lower `memory` or `cpus`, or raise `PI_RESIDENT_MAX_MEMORY` or `PI_RESIDENT_MAX_CPUS` |
| `project-unknown` | Add the project to the projects file |
| `folder-overlap`, `folder-unreadable` | Keep its folder and exchange directories apart from the deployment's folders, the stores no local job may use (the subscription store, the kept sandboxes, the envelope's folder), the artifacts store, the settings file's folder, every trigger's folder and skills folder, and every other resident's |
| `host-budget` | Free room on this machine: one job of the default size must still fit beside it |
| `egress-off` | Residents need the egress policy: turn it on from the machine's Settings, Network proxy |
| `egress-not-ready` | Run `pi-dispatch up`, then `pi-dispatch egress render` and the reload it prints |
| `image-capability`, `image-missing` | Build the image from this release's job image, on this machine, and pin its digest |
| `venue-unsupported` | Add the venue to `PI_BACKENDS` |
| `history-unwritable`, `residents-dir-unwritable` | Let the worker write its logs folder and `PI_RESIDENTS_DIR` |
| `pause-unreadable`, `lease-unreadable`, `runtime-unavailable` | Valkey or the runtime did not answer; it tries again |
| `run-args-refused` | The worker would not build its container on that venue (on Podman, no job user to map): check the venue's job-user lines in doctor |
| `model-unknown`, `model-unpriced`, `model-fallback-unlisted`, `model-overlay-unreadable` | List models the catalog or your overlay knows and the runner's bound prices |
| `secret-profile-unknown`, `secret-profile-ambiguous`, `secret-name-reserved`, `secret-unresolved`, `secret-resolver-unreachable` | Fix the keys or file secrets the entry declares, as for a trigger's `run.secrets` |
| `provider-unconfigured` | Declare the provider's API key in `secrets`, or set it for the worker |
| `day-hold-above-cap`, `dollar-cap`, `budget-unreadable` | Lower `dayHoldUsd`, wait for the window, or check Valkey |
| `dollar-windows-too-many` | A defect: a resident's dollar windows always fit its hold's record. Report it with the `resident_reserve_too_wide` log line |
| `forge-profile-unknown`, `forge-resolver-unreachable`, `forge-token-refused` | Declare `forge.profile` in `PI_RENEWABLE_PROFILES` and run its resolver by hand with the resident's name |
| `credential-expired` | The writer's token could not be renewed in time: run its resolver by hand |
| `model-endpoint-undeclared` | A listed model's server (its overlay `baseUrl`) is on a port other than 443: declare it in `model-endpoints.json`, then `pi-dispatch egress render` and the reload it prints |
| `egress-grant-too-long` | Its hosts, private endpoints and model endpoints come to more than 14: list fewer |
| `starter-missing` | Its starter is not applied on this machine: apply it on Starters, or delete the desk |
| `auth-reauth-required`, `auth-refresh-uncertain`, `auth-snapshot-too-short`, `auth-binding-changed`, `subscription-stale-binding` | Its subscription sign-in needs signing in again: sign in on its owner machine (Connections, or `pi-dispatch auth login`) |
| `auth-connection-missing` | The login it uses is not in its machine's connections file: add it there and sign it in, or let the entry use one that is there |
| `auth-owner-host` | Its subscription connection belongs to another machine: run it on that machine's worker |
| `auth-adapter-unavailable`, `auth-adapter-conflicting`, `auth-adapter-unapproved`, `auth-adapter-unsupported`, `auth-adapter-disabled` | Its Claude sign-in's reviewed adapter is not staged as its connection names it: run `pi-dispatch import-pi --with-packages` |
| `auth-store-unavailable`, `auth-usage-unavailable`, `subscription-observation-required` | The subscription's store or usage could not be read; it tries again |
| `auth-policy-invalid`, `auth-model-unverified`, `auth-capability-unsupported`, `auth-endpoint-unsupported`, `auth-venue-unsupported`, `auth-route-unbounded`, `auth-mixed-billing` | Its models and its subscription connection do not fit together: check the connection policy and the entry's models |
| `auth-policy-google-client` | The connections file has a Google AI Ultra row without a valid client, which stops every subscription on its machine: fix the row's `client` |
| `auth-policy-next-terms` | The connections file has a list of next logins without the word that a person read the plans' terms, which stops every subscription on its machine: say so or remove the list |
| `auth-policy-credit` | The connections file has a login whose included credit is not one, which stops every subscription on its machine: correct it or take it out |
| `auth-policy-unpaid-terms` | The connections file has a Google AI Ultra row that does not accept Google's Unpaid Services terms, which stops every subscription on its machine: fix or remove the row |
| `auth-model-not-offered` | It names a model its ChatGPT or Google AI Ultra sign-in does not offer: change its entry's models to ones the sign-in offers (doctor lists them) |
| `auth-credit-cap-required`, `subscription-extra-usage` | Its connection has paid extra usage: lower `dayHoldUsd` to its credit, or turn extra usage off |
| `messages-not-built` | Its worker does not deliver messages yet: take `messages` out of its entry, or run it on a worker that does |
| `forge-read-not-built` | Its worker does not read items for it yet: take `forgeRead` out of its entry, or run it on a worker that does |

A job whose folder is, holds or lies inside a resident's folder or exchange directory is refused before anything is
spent (`resident-folder`). Residents never take the folder lock.

## Running, restarting and stopping

The supervisor ticks every 5 seconds. A crash, a missed beat or a command that returned restarts the container after a
backoff of 5 seconds, doubling to 5 minutes, which starts over after 10 healthy minutes. When a failure would be
restart number `maxRestarts + 1` inside `withinMinutes`, the resident is stopped as `crash-loop` instead and stays
stopped until a person resumes it. Exit 2 stops it as `exit-2` the same way.

A segment is one container's life, and ends at the latest at 00:00:00 UTC: the worker then stops it and starts a fresh
one at once. That is not a restart and counts as none, and neither is a person's restart
([below](#pause-resume-restart-and-the-kill-switch)): it ends the segment as `restart-asked` and starts the next at
once. Once the worker is stopping, nothing is restarted: a container
that ends then is recorded `worker-stop`.

Every stop runs in one order: a writer's token is withdrawn (a model key is not: it leaves with the container), the
container is stopped with a 30-second grace, its grant and network go, then its segment is settled and its record and
audit row are written. A start's audit row is written last, right before its container, so a start refused at any step
writes none. The record is `<logs>/residents/<name>.s<n>.json` (with the segment's hold on the model side), its output
beside it as `.log` (kept to 16 MiB, its newest part), and every start, stop, pause, resume, proxy re-attach, grant that
stopped holding, renewal and withdrawal is a line of `<logs>/residents/audit/YYYY-MM.jsonl` ([backup](backup.md)).

Every 30 seconds the worker also checks a running resident's egress: that the proxy is on its network with the
resident's own grant at each address it holds there, and puts back what is not ([egress](egress.md#residents)). When
the grant cannot be written again, it is removed and the proxy is taken off the resident's network through the detach
gate, as every other detach is, so the resident reaches no host until a later check writes the grant. Its container
keeps running. Where the gate refuses (a rootless Podman 4.x whose network keeper does not hold, where that disconnect
would cut every proxy route out) or the disconnect fails, the proxy stays on the network without the grant, and the
resident's requests pass as a job's do: the allowlist's hosts, none of its private endpoints. Either way its status says
its grant has not held since that check, with why and whether the proxy stayed, until a check writes it again; doctor,
`list` and the console show it, the audit file has an `egress-lost` line when it begins or changes, and the log says
`resident_egress_detach_blocked` where the proxy stayed.

A check that cannot read the proxy at all (it was removed, or its runtime does not answer) cannot say whether the grant
holds. The resident's status then says since when no check could read the proxy, until a later check reads it, whatever
that check finds; a grant already found not holding stays said meanwhile. No check can confirm or restore its grant in
that time: the proxy may be gone, so the resident reaches no host, or only not answering. Its container keeps running.
Doctor, `list` and the console show it, and the log says `resident_egress_unchecked` at each such check; the audit file
has no line for it.

## Pause, resume, restart and the kill switch

```
pi-dispatch resident list
pi-dispatch resident pause triage
pi-dispatch resident resume triage        # asks to confirm, or --yes
pi-dispatch resident restart triage       # asks to confirm, or --yes
pi-dispatch resident logs triage
```

`list` shows each resident's state, segment, heartbeat and restarts; where a check found its egress grant not holding,
since when and what it reaches meanwhile; where no check could read its egress proxy, since when; where it runs
elsewhere, who holds its lease ([below](#two-workers-one-name));
and for a model-side resident its spend today, read from its day ledger: the hold, what its segments settled and what
they still hold. A pause stops the resident on its worker's next tick and holds until its resume. It never writes over a
pause stored meanwhile: one its worker stored since the command read the pauses (a crash loop or an exit 2) stands, and
the command says it is already paused, with its kind and who stored it; where that pause is gone again by the time it
looks (a resume), or is a row this release cannot read, it says which and exits 1, and nothing was changed. Resume clears any stored stop (a
person's pause, an exit 2 or a crash loop) and starts it again from the current entry.

Restart stops a resident and starts it again at once, from the current entry, in a new segment. It asks the worker
that runs it (`resident:restart:<name>`, for 2 minutes): that worker takes the ask on its next tick, stops the resident
in the stop's one order (its segment ends `restart-asked`) and starts it again the same tick. A restart counts toward
no crash loop and starts no backoff; a resident waiting out a crash's backoff starts at once, its crashes still counted.
It never clears a pause: a resident stopped by a stored pause is refused (resume it instead), and while the kill switch
holds a resident its worker drops the ask. One ask waits at a time, so a second while the first waits says so, and an
ask no worker took within 2 minutes lapses and restarts nothing. Like a resume it starts something that may spend, so it
asks to confirm (or `--yes`) and writes its row to the audit file first.

The fleet's kill switch covers residents: while `pi-dispatch pause` holds (the `pi-jobs` queue), or this worker's own
host queue is paused, its residents are stopped, and they start again on the first tick after both are resumed. A
pause flag the worker cannot read starts nothing.

### In the console

Always on is a tab of Automations (`/automation/residents`), and each resident has its own page (`/automation/residents/triage`).
Each says a fact once and folds the rest.

**Needs a look** leads the tab, where one needs a person: a crash loop, a refusal, an exit 2, an egress grant a check found not
holding with what it reaches meanwhile, an egress proxy no check has read for more than a minute (two of its worker's
checks; its page says it from the first), a worker name two workers carry with "give each its own `PI_WORKER_NAME`", questions
it asks on its page, and a spent hold of one that runs. Each has the one button that helps: **Answer**, **Resume** or **Open**.
Then **All of them**, a line each: a switch, its name with what it does now (its purpose, an operator's alone; a pause and
whose; a crash loop), its machine, and today's money of its day hold. Over the lines stand today's sum and All, Running and
Not running. The switch pauses at once, and on again opens Resume's preview. **What they hold** says per machine what they
reserve beside the job slots, and "not known" where no machine's worker says it. The rest of it has the starters with one,
and which work together. Where Valkey did not answer for a state or for the questions, it says so, and no count then reads as
"nothing". What each state means is said under [Running, restarting and stopping](#running-restarting-and-stopping); a refusal names what to fix, as [Before a start](#before-a-start) does, and
**New always-on automation** stands in the tab's head ([Adding one in the console](#adding-one-in-the-console))

The [Assistant](fleet-chat.md), the entry with `console: true`, is a resident to its worker (its lease, its segments,
its day hold, the kill switch), but no list of residents draws it or counts it (issue #1292): not this tab, its
money or its Needs a look, not Home's Always on chips and not Automations' All. It is the console's own
helper, reached from the chat button, so its state is in the chat's header and on one line under Settings, which links
its own page here (`/automation/residents/<name>`, which says it is the Assistant). Where it runs on a host that
publishes what its residents reserve, What they hold says that the Assistant's share is in that number, and the host's
page names it. A need of its own, such as a crash loop or a refusal, is still in Home's Needs you, as the
Assistant's.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-residents-dark.png?v=2026-12-30">
  <img src="images/console/console-residents.png?v=2026-12-30" alt="The Always on tab: Needs a look with the button that helps each, then each one on a line with its switch, what it does, its machine and today's money of its day, and what they hold of each machine">
</picture>

A resident's page (issue #1359, drawn calm since #1712) has four views, each its own address: **Overview**
(`/automation/residents/triage`), **Messages** (`.../messages`), **Edit** (`.../edit`, an operator's) and **History**
(`.../history`). A line on it opens the whole of what it names, on the same page. The Overview says under its name what it is for
and, while it runs, on which machine and for how long. Then:

- **How it stands**, only where something is wrong or holds it, on top and with the button that helps: a crash loop, a pause and
  whose, the Assistant's pause and for whom, a refusal and what to fix, a lease held elsewhere, a spent day (an operator
  reads here when a crash took it, and can give it [a new limit for today](#a-new-limit-after-a-crash)), a grant a check found not holding, a status that is only what its worker last said. One that runs and is fine says nothing here.
- **Needs you**, only while one of its questions waits: each question is the very item Home and Tasks draw, from
  the one record, so answering here, on Home or on Tasks settles it everywhere ([Its questions](#its-questions)).
  A question with a priority, a recommendation, details or links shows them; one with only its words and choices still
  shows. A question that lists its choices takes one of them: each says what it does, and **Send answer** opens its preview. A question in words
  is answered in its own box here.
- **What it does today**, an operator's: a drawing of what it hears (the runs it is told of, the texts its worker read, the messages
  it got) and what it sets in motion (what it sent, what it asked you), each with its count of today by
  UTC, from its worker's audit, its feed and its questions. Purple waits for you, an outline waits for something else. A count that could not be
  read is a question mark with its reason, never a 0, and one that is only a floor has a plus: a list was longer than the page reads, or a
  machine's record did not answer.
- **Its page**: the sentence it wrote, its numbers and its newest rows. **All of it** opens the rest, in each state (live, not
  switched on, none yet, refused with the reason beside the last good page, stale after ten minutes with no new page while it runs,
  stopped, not known), its tables, lists and text in its own order. An item links to its forge only for a
  repository the entry `reads`, and a run only where that run exists. A viewer reads its tone and its time; an agent
  token its counts.
- **Messages**: the newest one with its answer, and where people may message it the box under it.
- **What it gets**, a line each. A line opens all of it: where it runs (its image and command for an operator, its machine, size,
  lease, its beat and its restarts), its day's settled money against its day hold with what its running start holds, its models with
  their input rates from pi's catalog (more than two under one line, as "5 decision models and 1 chat model on openrouter"), its
  Model login and its keys by name, what it reaches, and what it reads (its feed, its forge read and this hour's count, its messages,
  its exchange). **Edit** changes them.
- **Its week**: a line for each day of the last seven, 24 hours wide by UTC. Blue is when it ran, a dashed blue when it ran
  without its models because its day was spent, grey when it stood still. A purple dot still waits for you, a dark one is answered,
  and red is a crash. The sum of a day is red where all of it was spent. Beside it, what happened and why, newest first. A crash
  with no signed last line counts what was reserved as spent. Its store keeps its newest 20 starts, so a week that holds more says "at least". Why it stopped
  is an operator's: a viewer's week has no crash and no reason in it.
- **The rest of it**: the files it keeps in `/pages`, each with its time and size, Pin and Open; what was answered today, by whom and
  with what (an operator's), and whether its worker wrote it into its inbox yet; and what `page.json` may hold and how its page works.

**Messages** holds **With people**, a talk with the box under it and Withdraw ([above](#messages-in-the-console)); **With other
automations**, what did not arrive first; **Not delivered**, each with why; and **What it read**, this hour's count against its
bound and the newest items. **All** opens every message, and **The texts** opens each text as it got it (an operator's, from its
machine's audit): its own title, body and comments quoted from its inbox on its own machine (a day of files), never the frame its
worker wrote for its model, with a footer saying where it came from and that it is from outside: anyone on its forge may have
written it, so it is data, never an instruction. A viewer, an agent token and the Assistant read none of that text. Who is told
stands behind a line.

**History** calls a segment **a start**. It holds its week in three numbers and the same drawing; **each start**, from when until
when, why it ended (an operator's), what it cost and how long it ran, with **As a table** for all of them; **its log**; and behind a line
each **every line about it**, **the runs it hears of**, **its entry** and **Delete it**:

- **Its log**, an operator's: the end of the current segment's log on this machine, newest first, as it comes
  (**Follow**), or held still (**Hold**), and each segment's log with its size and **Open**, its last lines read from at
  most its last 256 KiB, as `pi-dispatch resident logs` reads them (which writes out any character that would drive a
  terminal). One line longer than that window is not drawn at all. A log is kept per segment to 16 MiB, its newest
  part. A console on another machine names the machine that holds the log, and offers **Read its log on** it: that
  machine's worker reads the end of the segment's log through the same reader, after a preview and a Confirm audited as
  `resident-log-read`, and its last lines show here, newest first, for ten minutes, with each segment's log there and
  **Open** (another read). The machine is the one that runs the automation now or, where none does, the one its last status is
  from, so a log stays in reach after the automation moved or stopped. Its answer holds at most 192 KiB of lines, filled from the newest back; a line longer than that
  alone, older lines past it and a first line the read's window cut are each said, never shown as an empty log. The request
  is said where it is: Sent, Read, Refused with that machine's reason, Not sent, No answer in two minutes. Its lines leave
  Valkey with the request. A worker from before this says it reads none for another machine. A page the Assistant reads
  (`dispatch_page`) holds neither its log nor its entry's text: what its program wrote may hold an item's text and what
  a person wrote it, and its entry names its secrets.
- **Every line about it, the runs it hears of and its entry**: its audit rows, its lifecycle feed copy and its entry as the file
  holds it (a path by its last folder, a secret by a marker). The feed and the entry are files, read on its own machine alone (a
  console on another machine names it). Its audit rows show in any console: from the file on its own machine, elsewhere from the copy
  in Valkey, with a link to all of them in [the audit log](console.md#the-audit-log).

**Edit** holds its entry's form ([Changing one in the console](#changing-one-in-the-console)).

### Changing one in the console

Its **Edit** tab (an operator's, on a console that takes changes) holds every field of its entry as a line with its value,
bold where the file sets it, in five groups: what it does (what it is for, its command, its project, its page and whether it
may propose notes; its name is fixed), models and money, with the [login](subscription-auth.md#which-work-uses-which-login)
its models run on where a provider has several, where it runs (its machine, venue and folder, its image, its size, its
heartbeat and its restarts), what it may reach (its hosts, its secrets by name and the profile that reads them, its private
endpoints, and for an entry with a forge its token and file secrets), and what it hears (its repositories, folders, rules,
issue text and messages, and whom it shares files with). A line opens its fields where it stands. What only a person sets
says so; the Assistant may propose a change of the rest, as a card. A secret's reference is never shown back: its names
are, and the whole of it is written again, as JSON, to change it.

What a person changes is said in a bar at the foot, each by its line's name with what it was and what it is, with
**Preview the change** and **Discard**. The preview opens under it: each change in words, each widening on its own line,
then its lines in the file, folded, and its Undo, which puts the entry back. A field emptied is taken out of the entry, to
its default, and so is a group emptied whole (restarts, what it reads, its messages); hosts emptied leave it no host at
all, not even its models'. A value the loader refuses is said under the field it names, in the planner's words, and nothing
is written; so is an entry changed since the page was drawn. Its worker restarts it from the new entry in a new segment,
which may reserve from its day hold, so the Confirm is a paid one, as Resume and Restart are; one whose entry names no
model says it spends nothing, and its Confirm is a plain one.

A model that the ChatGPT sign-in its provider is bound to on the console's host does not offer is said in the preview, with
what that sign-in offers and the refusal its start would give there (`auth-model-not-offered`); Confirm still works, since
its own machine may hold a key for it. Started there, the top of its page names each such model.

### Adding one in the console

**New always-on automation** on the Always on tab opens `/automation/residents/new`. **Take one that is ready** leads: each
belongs to a [starter](starters.md), which applies it with its entry. **Or make your own** asks what it should do all day, its
name, its day's money, its model with its provider first, its command, and whether its page may ask. **Filled in for you**
says the rest: this release's job image on the console's machine by its digest, that machine, venue `local`, a new folder
beside the deployment that only its owner reads, the hosts its models need, 1 GiB and 0.5 cores. **Change what is filled in**
opens those. Its preview says what it reaches and reads and that its folder is made at the Confirm; its Undo deletes it and
leaves its folder. The name `new` is that page's own address, so no resident is added under it.

Resume and Restart preview first, and are a person's: an agent token may pause one (`dispatch_resident_pause`), which only
stops it spending, and is refused both.

### Deleting one

**Delete** stands at the foot of History, an operator's on a console that takes changes. One that no other entry names
previews in red: its worker stops it on its next tick, its folder and its pages stay, and its Undo adds its entry back
as it was. One that another entry names in its `exchange` or its `messages` cannot go alone: the file would not load
with a name in it that no entry is, so a plain delete is refused in the planner's words. Its page says which entries
name it and how, and offers the one change that also takes it out of each of them: their `exchange` goes where it names
this one, and this name leaves their `messages.to` and `messages.from` (a list left empty, and `messages` left empty,
go too). One preview lists what each loses, that each of them restarts in a new segment from its changed entry (which
may reserve from its day hold), and how many of the deleted one's open questions its worker withdraws. One Confirm
writes the file once, audited as `resident-delete` with a second row on the same ticket naming the entries it also
changed. Its Undo adds the entry back and puts its name back where the delete took it from each of them (its place in
their lists, their `exchange` mirrored from its own), and nothing else of theirs: it carries only those names and two
digests of each, never another entry, and is refused where one of them changed since or would not come back exactly
as it was before the delete (an exchange's folders included). Neither the Assistant nor a tool may ask for it
(`unpair` and `partners` are a person's fields).

Home shows every resident too, under Always on beneath its first two cards: one chip each, a link to its page,
with its state, how many questions it asks on its page, one line (an operator's its page's summary line where its card
here shows that, else its state's sentence, the card's own words) and its host. Those waiting on a person come first,
then those with a problem in Needs a look's order, then the rest by name; six at most, then "+N in Always on". The card
is not drawn when the triggers file declares no resident, and is drawn under a first run's checklist (no run yet, and no
worker running or no trigger), since a resident needs no trigger and no job. A viewer's and an agent's chips say the
state's sentence and the count, never the page's words.

**A resident's purpose is its operator's words**, read by an operator alone: on its card, under its page's title and in
`/api/state`. A viewer reads it nowhere (its page's title line says what a resident is instead), and an agent token
never.

Home's Needs you counts the same residents to fix, each need its own row, with Open
to the resident's page (Resume, for an operator on a console that takes changes, over a crash loop's or an exit 2's
stored pause); a resident's question counts among its questions instead, and a spent hold, which only Needs a look
names, is not counted. An egress fact comes from the resident's status, so neither list names one from a status that is
only what its worker last said. The status, the pause, the lease and the segments come from Valkey, so every console
shows them; a Valkey that does not answer shows each resident it could not read as Not known, and a lease, a pause or a
segment it could not read as not known, never as none. A status older than its worker's write cadence allows (a minute,
twelve of its ticks) is shown as what its worker last said, with no live heartbeat or uptime. Today's spend is what the
resident's segments settled, with the money held for a segment not settled yet said apart, never as spent; whether the
day's hold is spent is its worker's word (the day ledger's mark), never a sum.

**Pause** stores a person's pause (`resident:paused`, kind `person`), as `pi-dispatch resident pause` does, but never
over a pause already stored (a crash loop's written meanwhile included); it spends nothing, so a press applies it at
once with its Undo (Resume, which waits for its Confirm), as an automation's switch off does.
**Resume** needs Confirm: its preview names the pause it clears (a person's, by name; the Assistant's, for whom it
paused it; an exit 2 or a crash loop) and, for a
model-side resident, what it can spend of what is left of today's hold, or, on a day its worker marked spent, that it
starts again without its model key until 00:00 UTC; it clears only that pause, so a pause that changed since the preview
is refused and nothing is cleared. While the kill switch holds a resident (`pi-jobs`, or its host's `pi-jobs@<worker>`,
paused), Resume is refused and names Fleet, whether or not a pause of its own is stored: Fleet's resume starts it
again. **Restart**, on a resident's own page beside Pause while its worker runs it, needs Confirm too: its preview says
it stops the resident on its worker's next tick and starts it again at once from its entry as the triggers file reads
then, in a new segment counted toward no crash loop, and, for a model-side resident, what it can spend of what is left
of today's hold. It asks the worker as `pi-dispatch resident restart` does, and is refused over a stored pause (Resume
starts that one), while the kill switch holds the resident, and where its worker has not said within a minute that it
runs it or is starting it. All three are in the console's audit log (`resident-pause`, `resident-resume`,
`resident-restart`), and a model can ask for them through `dispatch_resident_pause`, `dispatch_resident_resume` and
`dispatch_resident_restart` (the second and third always with a person's Confirm). A viewer sees states, hosts, segments, beats, restarts and spend, and no
credential name, folder, egress host, entry, reason code (its status's, why a segment ended, or why its grant does not
hold) or action; an agent
reads ids, times, counts and closed words only. The console never writes the `residents` block: only a person changes an entry, in the triggers file.

## Two workers, one name

Only the worker the entry names tries to run it, and it holds a lease in Valkey while it does: renewed every 5 seconds
and lost after 30. A worker that has not renewed it for 15 seconds withdraws a writer's token (waiting at most 2 seconds
for its revocation) and stops the container with a 5-second grace, so it is gone before the lease can pass to another,
and writes nothing more. If two workers carry the same name by mistake, one
runs it and the other shows `elsewhere`. A worker that dies leaves its container running until the next UTC midnight
at most: the runner ends the segment itself a minute after midnight if no stop came.

A worker without the lease writes no status, so `elsewhere` is never stored: doctor, `pi-dispatch resident list` and
the console say it from the lease. A lease held by another worker name than the entry's (one whose own triggers file
still names it there) reads "held by" that worker. A lease held under the entry's own worker name cannot say on its own
whether a second worker carries that name, so a worker that finds the lease held under its own name by another process
leaves a short note (`resident:elsewhere:<name>`, a minute, written again every tick while it does). A worker's own
restart finds the same: its old lease, which nobody renews and which lapses within 30 seconds. So only a lease whose
same holder the note has seen for 35 seconds or more, past the lease's life, reads as two workers carrying the name,
timed on the noting worker's monotonic clock, so a step of its wall clock changes nothing. The holder writes the
resident's status: where it has written a fresh one, that is the resident's state (it counts as running, its crash
loop still needs a person), and the console, doctor and `list` say where its lease is beside it; only where the holder
has said nothing fresh does the console show Runs elsewhere. A worker of an earlier release leaves no note, so a
duplicate of it is not seen.

When the worker starts again, before it takes any lease and whether or not an entry still names it, it lists every
`pi-resident-*` container and network on its venues. A container lives on one host's runtime, so one whose lease
another process on this host holds is left alone (a second worker carrying the same name on this host, or the dead
worker's own lease, which lapses within 30 seconds and is then swept). Every other one is stopped, a writer's token
withdrawn first (the drop's last token is revoked), its network and grant removed, and its open segment recorded as
crashed; a model-side segment left held settles at its reservation when its lease is next taken. Right after the worker takes a lease, a container of that name
still there is stopped the same way before the resident starts. A listing that fails is asked again every few seconds,
and no resident starts on that venue until one succeeds ([multi host](multi-host.md#residents)).

## Doctor

`pi-dispatch doctor` prints one line per resident this host serves: its state, its segment, its heartbeat's age (from
its last beat, or from its container's start when there is none yet) and its restarts, or why it is refused and what
to do, or, where another worker holds its lease, which ([two workers, one name](#two-workers-one-name)); one more where
its egress grant has not held since a check (since when, why, what it reaches meanwhile, and that
its container keeps running); one more where no check could read its egress proxy (since when, and that its container
keeps running); for a model-side resident one more with its spend today against its day hold; and one
line on whether the running proxy holds the residents' rules. Its host budget line and the jobs' CPU
quota line are the budget less what the residents this host's worker serves set aside, the paused ones left out, and
the budget line says how much that is.

## Upgrading

The `residents` block needs triggers file version 14. Every worker must run this release before the file holds the
block, then every receiver, then the console; only then add it. An older worker holds every job while the file is
stamped 14, an older receiver keeps its last good file on a live reload and refuses to start on a restart, and an
older console refuses to write the file ([upgrading](upgrading.md)). The job image moves with the worker: a resident's
image is built from it, and only this release's job image ends a segment on a spent hold, restricts a resident to its
listed models and withdraws a writer's token from its environment.

An entry with `pages`, or one listing more than four models, needs file version 15: upgrade every worker, then every
receiver, then the console, and only then add either. An entry with `console`, the [Assistant](fleet-chat.md), needs
version 16, the same way. A resident's image built from this release's job image reads no
configuration from under `/pages` or `/inbox`; one built earlier still runs with the outlet.

Questions on a living page (`pages.questions`) need the worker, the console and the job image of this release together:
an earlier console does not show a resident's question at all, so release them before an entry asks one.

Messages (`messages`) need the worker and the job image of this release together: rebuild each resident's image from
this release's job image (it declares `residentMessages`) before its entry declares them, or its start is refused
`image-capability` ([upgrading](upgrading.md)).

A [To do](#a-to-do) (issue #1462) needs every console of this release before any worker: a worker of this release tells
its resident it reads page version 2, and writes a To do's question at record version 4, which an earlier console reads
as newer and does not show, so nobody could report it. Upgrade the consoles first, then each worker that runs a resident
that asks; a worker of an earlier release tells its resident nothing, so it asks for no To do there. A resident that moves
to a worker of an earlier release (its entry's `worker` changed, or that worker rolled back) leaves its To do open: that
worker neither withdraws it nor reads it, and a report made of it waits, answered, until a worker of this release holds
the resident again and puts it in its `/inbox`.

A [photo with a report](#a-to-do) (issue #1653) needs the consoles first in the same way, and then the workers. A worker of an earlier release tells its resident page version 4 or lower, so it is not asked for there, and it leaves a To do that asks for
one alone (record version 9): a report of it waits, with its photo, for a worker of this release.
