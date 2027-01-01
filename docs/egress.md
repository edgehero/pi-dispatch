# Egress: what a job container may reach

A job container holds a forge token, and a provider key where no [model relay](model-relay.md) holds it back, and runs code from a repository anyone can
open an issue against. For a year it also had the whole internet in front of it, and `SECURITY.md` said so
plainly.

Not any more. Egress is **denied by default**: every job runs on **its own
`--internal` Docker network** whose only other member is an allowlist proxy, with no route off this host,
and a job whose policy cannot serve it is **refused before it costs anything**.

What you have to do, once, from your deployment folder:

```bash
pi-dispatch up
pi-dispatch doctor
```

`up` shows the proxy's `docker run` and asks before it runs it, and it works in any folder `pi-dispatch init`
made, since init writes the files and folders the proxy mounts. From a clone, or a folder holding `deploy/docker-compose.yml`,
compose starts the same proxy instead:

```bash
docker compose --env-file .env -f deploy/docker-compose.yml --profile egress up -d
```

In a folder `/dispatch setup` laid out, name the folder's project and, when setup wrote it, its Valkey override, so
compose addresses the containers it already runs:
`docker compose -p <folder name> --env-file .env -f deploy/docker-compose.yml -f deploy/docker-compose.valkey.yml --profile egress up -d`
(the project name rule, and its edge cases, are in [podman.md](podman.md), step 7). `pi-dispatch up` prints the
command for its own folder.

**If you are upgrading**, that is the step. Until the proxy is up, every job is refused pre-spend naming it
and naming `pi-dispatch up` as the way to start it: loud, free (no budget slot, no tokens), and reversible in one line with
`PI_EGRESS=0` if you want the old posture back. `pi-dispatch up` offers to start it (on the rootless Podman venue,
as a Quadlet unit that comes back at boot: [`podman.md`](podman.md)), and `doctor` fails
until it is running, so both commands you already run say it before a single job does.

## What the worker host itself reaches for updates

`PI_UPDATES_LOOK=1` (off by default) has each worker host read `registry.npmjs.org` and `api.github.com` once a day, from the host and never from a job. This policy governs jobs, so it does not cover those requests: `PI_UPDATES_PROXY` is what sends them through a proxy, with no direct fallback. Each is bounded to five seconds and 1 MiB and follows no redirect. See [Updates](console.md#updates).

A trial of [another agent](agents.md#try-another-agent) fetches that agent once, while its image is built, from `storage.googleapis.com`. A person starts it, or the first job that was set to that agent. The trial itself has no network.

A job that runs with **Antigravity** reaches three addresses beside your list: `oauth2.googleapis.com`, `www.googleapis.com` and `daily-cloudcode-pa.googleapis.com`. They are open for that job alone, and `egress-blocklist.conf` still wins: a job that needs one you block is refused before it starts ([`agent-address-blocked`](reasons.md#agent-address-blocked)). The commands of the job can reach the three too, and `www.googleapis.com` serves more of Google than the sign-in. So think of that one before you set a job with private data to it. What Antigravity reports about itself, to `play.googleapis.com`, is refused and not listed as a refusal.

Before and after such a job a small container asks Antigravity how full its limits are. It holds the sign-in and nothing of a job, and it does **not** go through the egress proxy. Only Google's own program runs in it, and its reports to `play.googleapis.com` are closed there as well.

## Inspect connections in the console

`/settings/connections` shows the deployment's egress posture and first allowlisted hosts, per-host doctor proxy
state/time/age, and model endpoints with live fleet slot usage. It reads these sources only for this page;
missing or unreadable data stays explicit. A host's failing endpoints-file check describes that host's own copy.
Per-host endpoint slot counts are not published. Provider credentials appear by variable name/source, never value.
The page keeps posture, allowlist and host state concise; the network rules and their limits are explained below.
An absent proxy check and an unread doctor result remain distinct, with a shared explanation below the table.
The page changes no file or network policy. A viewer reads fixes as sentences; writable operators can copy commands.
See [Connections](console.md#connections). Bundle endpoints do not widen egress, and HTTP MCP hosts still need
an allowlist entry.

## The hosts, and they are yours

`pi-dispatch init` writes `egress-allowlist.conf` next to your `.env` and never overwrites it. One bare
hostname per line; a leading dot matches subdomains. Beside it init writes `deploy/egress-proxy.conf`, the
proxy's rules, copied from the installed package and also never overwritten: the Docker proxy mounts both
from the deployment folder, so a folder made without a clone gets them too. You edit the allowlist, never
the rules.

**An upgrade does not rewrite the rules.** Never overwritten means a newer version's rules stay in the
package until you take them, so `doctor` compares this folder's `deploy/egress-proxy.conf` with the installed
package's copy and warns (⚠, not ✗: a differing copy still enforces the allowlist, and the difference may be
an edit of yours) naming both files, so `diff` shows which it is. `pi-dispatch up` offers the refresh: it
shows how the two differ, asks (`--yes` does not answer this one, since only you know whether the difference
is yours), keeps your copy as `deploy/egress-proxy.conf.bak-<timestamp>`, and writes the package's copy
beside it before renaming it into place; it refuses a `deploy/egress-proxy.conf` or a `deploy/` that is a
symlink. squid reads its rules only at start, and a running or paused container still holds the file it
started with, so `up` then offers `docker restart pi-dispatch-egress-proxy` for a proxy already running, and
`docker unpause` followed by that restart for a paused one (asked, not taken by `--yes`, while jobs are
attached to it); a stopped proxy it starts, or one it creates or replaces, in the same pass reads the new
file anyway. **Rules that include `model-endpoints.conf` (issue #503) go in only together with a proxy that
mounts it**: a proxy made before #503 mounts two files, and a restart on the new rules would exit on the
missing include. So for such a proxy `up` asks once for both, the refresh and the proxy's replacement. If you
decline, or the replace cannot happen, the rules are not written; if the new proxy fails to start, the old
rules are put back. On the Podman venue the rules live in an account-owned
copy instead, which `doctor` compares the same way and `pi-dispatch service install --force` refreshes
([`podman.md`](podman.md)).

```
api.anthropic.com          # the provider: every turn of every job
.github.com                # your forge: the push and the pull request
registry.npmjs.org         # only when a job installs the serviced repo's own dependencies
```

Nothing is special about the provider. It is an ordinary entry, reached through the proxy by name, like
everything else. Earlier versions of this document said otherwise; the correction is below.

Two things that look like they belong on that list and do not. **Staged pi packages need no network at
all**: `import-pi` installs them on the host and mounts them read-only, and `PI_OFFLINE=1` is set on every
job, so pi's resolver cannot shell out to `npm` even if a path were missed. A person's Adopt and canary install on the worker host too, never in a job, with `npm` under the host's own network and with none of the worker's tokens in its environment. **Playwright downloads
nothing**: Chromium is baked into the image at build time.

And one that does, which nobody can list for you: **whatever your flows reach**. A job that browses, or
calls an API you added, or installs from a private registry, reaches hosts that are not in that file.
`doctor` names what it can. The rest you have to know, and a browsing flow will drive an allowlist wider
than everything else combined.

MCP servers a job connects ([`docs/mcp.md`](mcp.md)) go through the same proxy: a streamable HTTP server is
reachable when its host is here (on 443, over https) or is declared in `model-endpoints.json` with its exact
host and port, and a job naming one that is neither is refused before it starts. A package runner (`npx`,
`uvx`) needs its registry here too.

## Allow and block a host

There are three levels of lists (issue #1416). A job may reach what any of its lists allows, less what any of them blocks:
**a block always wins**.

| Whose jobs | Where it is kept | Allow | Block |
|---|---|---|---|
| Everyone's | `egress-allowlist.conf` and `egress-blocklist.conf`, in each host's deployment folder | yes | yes |
| A project's | `egress: { "allow": [...], "block": [...] }` on the project in [projects.json](projects.md), version 5 | up to 32 | up to 32 |
| An automation's | `run.egress: { "allow": [...] }` on the trigger in [triggers.json](triggers.md), version 24 | up to 32 | no: block on its project |

A name is one host (`api.example.com`) or, with a leading dot, a domain and every name under it (`.example.com`). No address,
port, path, scheme or `*`. A list opens port 443, and port 80 for plain HTTP, and nothing else. Every other host a job
names is refused, as before, and a job with none of the new lists reaches exactly what it reached before.

**Change them in the console.** Allow, Block and Remove (`egress-allow`, `egress-block`, `egress-remove`) each show a preview
first. They are a person's: no agent token, tool, chat card or kept page can use one. A change of a project's or an
automation's lists reaches its running jobs within 30 seconds, and nobody else's. Everyone's lists are asked of every live
host, and the preview names each host that cannot take the change. pi-dispatch may propose a host, and never adds one.
Fleet's [Network](console.md#network) has every list with what was refused, a project's Settings and an automation's Edit tab
have their own, and pi may ask for a host itself ([hosts it asks to reach](questions.md#hosts-it-asks-to-reach)).

**A To do can open one too** (`todo-site`, issue #1745). Where pi asks a person for work after a site was closed to it, the To do names the site, and one press
allows it on the list you pick and lets pi go on ([when you don't agree](questions.md#when-you-dont-agree)). The site is the first answer only where its name comes
from somebody who may start a job or write to the repository. A stranger can write a name in an issue, and pi would try it. For an
[always-on automation](residents.md#a-to-do) the site goes on the list of the automation that works on the issue, and not on the resident's own `egress`, which only its entry has.

**A connection that is already open stays open until it ends.** The proxy decides when a connection opens, so a block stops
the next one. To end what is open now, end the job.

**A block is by name.** The proxy reads the host a job asks for and not what is inside the encrypted connection, so a blocked host
that is served from the same servers as an allowed one can still answer through the allowed name. Block what you can by not
allowing it, and keep everyone's allowlist short.

**Everyone's lists need a reload** of the proxy, which the console does once for one Confirm. A few new connections may fail for
a moment (2 to 3 % of those opened under a steady 200 a second, measured); open ones are kept.

### Any site, for one project

**Every public site opens to one project's jobs, apart from what you block** (issue #1876). Turn it on in the project's Settings, beside an Allow on Network, or in the
preview of a To do that waits for a site. It is **Any site**, `project-any-site`, and off for every project until a person turns it on. A
preview says first what it lets out: the forge access and the secrets its jobs hold, by name, and whether anyone may write an issue there. Off applies at once and has an
Undo. No agent token, tool, chat card or kept page can turn it on.

It is for research: a job that compares products, or reads sites nobody can list beforehand. pi then never asks that project's people for a site, and
Network proposes none.

**What opens**: every name on the public internet, on port 443, and port 80 for plain HTTP.

**What stays shut**, for these jobs as for every other:

- every site that everyone's or the project's blocklist names;
- your own network, this machine and every address that is not public, whatever name leads there. The proxy looks at the address that a name has, and at it again when it
  connects, so a public name that points at `192.168.1.1` or `169.254.169.254` opens nothing. A name with one such address among its answers is refused;
- a plain IP address in any spelling. A block is by name, and an address would walk around it;
- every other port.

**A host on one of your lists keeps working as before**, also where it is on your own network: a person wrote that name. A private or model endpoint does too.

**What its runs reached is kept for 7 days**, as what is refused is: the sites that no list names, by host, with the job's secrets taken out, for an operator alone. It is on Network, with a Block on
each line. A viewer's page says that the switch is on, since when and by whom, and names no site. An agent's token and `/api/state` are told none of it.

**Turning it off binds the next connection**, within 30 seconds also in a job that runs. A connection that is open lives until it ends.

**Three things it does not do:**

- **It does not stop your machine's own public address.** A service of yours that answers on the internet answers such a job too, where your router lets it. Block its name, or put a login on it.
- **It can't know every name of a site.** A site you block may answer under another name, or through a service that fetches pages for others. With any site open, a job can use those.
- **The lookup of a name leaves your network.** For every other project the proxy asks no name server about a name that is on no list. For these jobs it does, so a name itself can carry something out.

A machine says for itself whether it can hold such a job. **Where its proxy is from before this**, the job keeps to the lists there, and Network and doctor say so; `pi-dispatch up`
brings the proxy up to date. On `openshell` and `openshell-bind` the lists hold and the switch does nothing: OpenShell can't keep a job off your own network by address. With `PI_EGRESS=0`
every job has the whole network anyway.

**An always-on automation keeps to the hosts in its own entry**, also where it works for this project. The jobs that it starts for the project's repositories do have any site.

In the file it is `"anySite": {}` on the project in [projects.json](projects.md), version 10, with who turned it on and when.

### Editing everyone's files by hand

Write in place, then check and reload:

```bash
docker exec pi-dispatch-egress-proxy squid -k parse 2>&1 | grep -E "FATAL|ERROR"
docker exec pi-dispatch-egress-proxy squid -k reconfigure
```

**Run the check first, and reload only if it prints nothing.** squid ENDS at a reload when one file holds a name and a wider
one that covers it: `api.example.com` before `.example.com`, or `example.com` beside `.example.com` in any order. The console
leaves such a name out and checks before it reloads; a hand edit has no such guard.

**Reload after every edit of `egress-blocklist.conf`.** Until then the proxy blocks what the file said before, and pi-dispatch
knows: it compares the file's own time with the proxy's last reload. **An edit of `egress-allowlist.conf` that was not reloaded
goes unnoticed**: nothing here and nothing in doctor tells you, and a host you took out stays open until the reload. A job that has a list of its own, and every job while the
file names a host, is refused on that host (`egress-lists-unenforced`), and doctor gives the command. Two things it cannot
judge: a copy that keeps an old time (`cp -p`) is not noticed, and an edit in the same second as the reload counts as not
read, so reload again.

**If the file cannot be read, jobs run.** Docker makes a folder where a mounted file is missing, and a folder blocks nothing. A
job with no list of its own runs as if the file were empty, and doctor and the console's Overview say that everyone's blocked
hosts cannot be read. A job whose project or automation has a list does not start there.

### A proxy from before these lists

It has no blocklist and no log, so nothing new holds there. `pi-dispatch up` offers its new rules and recreates it once (a
Quadlet install: `pi-dispatch service install --force`, which does not ask). `up` asks first, because a recreate cuts what running jobs have open.
Until then:

- doctor and the console say that refusals are not recorded and that the lists do not hold on that host;
- a job that has a list of its own is refused before it spends (`egress-lists-unenforced`), and so is every job once
  `egress-blocklist.conf` names a host. Every other job runs as it did.

**The new rules need the new helper.** The proxy asks `egress-private/endpoint-grant` about every request now, and the program from
before these lists answers no to all of it, so nothing passes. `pi-dispatch up` and `service install --force` replace it with the
rules. If you copy files or run compose yourself, copy the helper too ([upgrading](upgrading.md)). A worker that finds the two
apart refuses every job before it spends (`egress-helper-outdated`), and doctor says it.

### What the proxy refused

Each host's worker reads what its proxies refused every ten seconds while jobs run, and counts it by host, project and
automation for seven days. One job is counted once a minute for one host. A day lists 500 hosts and one run 100; the rest
are counted and not listed.

**A host is kept only when it is certain which job asked.** Docker and Podman give an address out again as soon as a job's network
is gone, so a request is a job's only when it began a second or more after the worker saw the proxy on that job's network, and
before the job ended. Every other one is counted without its host: what a job asked for before the worker restarted, a
shell, an always-on automation, the first second and the last moment of a job, the first read of a new proxy's log, and what was
asked while a clock was set or the machine slept. One limit is left: if the proxy itself stalls for more than a second just as a
job ends, that job's last request can be counted for the next job at the address, with the secrets of both taken out.

**A refused host can carry a secret**, since a job can put one in a name. The worker takes every secret of the job out of
the name before it stores or logs it (`[redacted].evil.example`), however it was spelled: in any case, with dots in it, in
hexadecimal, base64 or base32, each of these backwards too, and any eight letters or digits of it in a row. What it cannot see is a value cut into pieces
shorter than eight characters, or changed in a way of the job's own. So only an operator reads the hosts; a viewer, an agent
and `/api/state` get counts.

| Reason | What it says | Allow? |
|---|---|---|
| `unlisted` | no list allows it | yes |
| `blocked-everyone`, `blocked-project` | that list blocks it | no: remove the block |
| `model-relay` | the job's model calls go through this machine's model relay, so the provider's own address is closed to it | no: put the host on the project's or the automation's list, for a tool with a key of its own |
| `port` | the host is allowed, the port is not | no: no list opens a port |
| `not-public` | the job's project reaches [any site](#any-site-for-one-project), and this is a plain address or leads to one that is not public | no: a machine on your own network is a [private endpoint](#private-endpoints) |
| `proxy` | the proxy refused it for another reason, a name that is this machine say | no |

A host that three runs of one automation were refused at becomes a suggestion, with the same Allow.

A refusal stays with its automation when you move or delete others in `triggers.json`. Give an automation another name or another event and
its earlier refusals say that it is no longer there. Where two automations fit a run, the row says that which automation it was is not known; you can
still allow the host for its project or for everyone.

**Not recorded:** on `openshell` and `openshell-bind`, with `PI_EGRESS=0`, and beside a proxy from before these lists. The log
lives in the proxy's memory (8 MiB), so a proxy that is recreated loses what was not read yet. A read that was cut short is read
again. Two workers on one host that share a proxy take each other's lines, or both count them, and each counts the other's as
nobody's; a worker that restarts may count its last seconds a second time, as nobody's.

### The way to the model relay

On a machine with [the model relay](model-relay.md), the proxy lets jobs reach its port on this machine and no other. In `enforce` it also
closes the provider's own address to a job whose key goes through the relay (`model-relay` above).

## Local model servers

A job can reach a model server on your own machine or LAN (Ollama, vLLM, llama.cpp, LM Studio) through the
proxy, one host and one port at a time. Each one you declare becomes a `CONNECT` tunnel to exactly that host and
port, and nothing else: no other port of that host, and no plain forward request to it.

A job can use a local model as its main model. A model server that takes no key is declared `"keyless": true`, and
then its provider needs no key at all ("A provider with no key" below).

### Declare, render, reload

1. **Declare it** in `model-endpoints.json` in the deployment folder. `pi-dispatch init` writes it empty.

   ```json
   { "version": 1, "endpoints": [ { "id": "mac-ollama", "host": "host.docker.internal", "port": 11434, "slots": 2, "keyless": true } ] }
   ```

   `id` names the endpoint in every line about it. `host` is the name or address the proxy dials: never
   `localhost` or `127.0.0.1`, which inside the proxy is the proxy itself. `slots` is how many requests the server
   runs at once. `keyless` says the server takes no key (default `false`). The file's full rules are in
   `INT-MODEL-ENDPOINTS-FILE-CONTRACT` (specs/interfaces.md).

2. **Render** the proxy's rules for it, from the deployment folder:

   ```sh
   pi-dispatch egress render
   ```

   It writes `model-endpoints.conf` in the deployment folder (also when `PI_MODEL_ENDPOINTS_FILE` names a JSON
   file elsewhere), in place, and prints the reload. The file is the proxy's include. It must exist even with
   nothing declared, because squid will not start without it. `init` writes it. Do not edit it by hand, and do
   not replace it with another file (an editor that saves by rename does that): the running proxy keeps reading
   the old one.

3. **Reload** the proxy with the command it printed:

   ```sh
   docker exec pi-dispatch-egress-proxy squid -k reconfigure   # Docker
   podman exec pi-dispatch-egress-proxy squid -k reconfigure   # the rootless podman venue
   ```

   A reload keeps running jobs and their tunnels. Do not restart the proxy for this: a restart cuts every running
   job off.

4. **Check it** with `pi-dispatch doctor` (on the rootless podman venue, `pi-dispatch doctor --live`). The lines
   are below.

Then point the model at it in the overlay `models.json`, with the same host and port as the declaration:

```json
{"providers":{"local-ollama":{"api":"openai-completions","baseUrl":"http://host.docker.internal:11434/v1","apiKey":"$PI_DISPATCH_KEYLESS","compat":{"maxTokensField":"max_tokens"},"models":[{"id":"qwen2.5:0.5b","contextWindow":32768,"maxTokens":2048}]}}}
```

A model uses an endpoint when its `baseUrl` (its own, else its provider's) has the endpoint's host and port. Host
alone does not match.

Keep the `compat` line. pi sends a model's output cap as `max_completion_tokens` unless `maxTokensField` says
`max_tokens`, and Ollama ignores `max_completion_tokens`: it answers as long as it likes. Ollama, vLLM, llama.cpp
and LM Studio all read `max_tokens`. A free model (no `cost`, or all zeros) does not need it. A priced one does, if a
job runs under a dollar cap (`PI_MAX_COST_USD` or a trigger's `run.maxCostUsd`): the cap can only hold when the
server stops at the output cap. So on any server that is not one of pi's own hosted providers (or `api.openai.com`,
which reads `max_completion_tokens`), the cost guard counts a call unboundable unless its cap travels as
`max_tokens`, and refuses it under a dollar cap (`DES-DOLLAR-RESERVE-AND-SETTLE`). It refuses a call that asks for a
cap of 0 or less there too: pi then sends no cap, or a negative one, which Ollama reads as no limit.

Set the field yourself even where pi would pick `max_tokens` on its own (a provider named `deepseek` or `together`
behind a proxy, a `chutes.ai` address): the cost guard reads only what `models.json` says, so it refuses such a
model under a cap until the field is set. A server that ignores `max_tokens` as well can still answer past the cap;
the run then counts `boundExceeded`.

`doctor` names every priced model a capped job may use that misses the field, and warns about any other priced
model on a declared endpoint:

```
⚠ Overlay models.json sends the output cap of "local-ollama"/"qwen2.5:0.5b" as max_completion_tokens to a declared model endpoint, which a local server may ignore (Ollama does), so under a dollar cap every call to it is refused as unboundable
```

### A provider with no key

pi needs some key for a provider, even when the server ignores it. So the worker sets one fixed variable,
`PI_DISPATCH_KEYLESS=keyless`, in a job whose provider qualifies, and the provider names it as
`"apiKey": "$PI_DISPATCH_KEYLESS"`, as in the `models.json` above. A provider qualifies when all of these hold:

- pi does not know it (it is your own name, like `local-ollama`, not `openai` or `anthropic`);
- the overlay `models.json` defines it, with at least one model;
- every one of its models is served by a declared endpoint marked `"keyless": true`. One model elsewhere, or on an
  endpoint without the flag, and the provider needs a key like any other;
- its `apiKey` is exactly `"$PI_DISPATCH_KEYLESS"`. A literal key, another variable or a `!command` is refused;
- it carries no other credential of any kind: no `headers` (on the provider, on a model, or in `modelOverrides`,
  `imageModelOverrides` or `classifierModelOverrides`), no `oauth`, and no `user:password@` in a `baseUrl`. Keyless
  means no credentials at all;
- every model entry has a non-empty string `id`. pi refuses the whole file over one bad entry.

The worker reads `models.json` the way pi does: comments, a byte order mark and trailing commas are fine. A file pi
would refuse (one wrong-typed field anywhere is enough, because pi then drops the whole file) is refused here too, and
no provider in it is keyless.

If the worker cannot read the file for a moment (a disk error, too many open files), the job is retried once, then
failed, and `doctor` warns `could not read models.json (EIO)` with the error code. If it cannot read it for any other
reason (no permission on it or its folder), the job cannot either and loads none of the file, so every job is refused
until the file is readable by the worker's account, and `doctor` says so.

Then `--provider local-ollama` runs with no key in `.env` and none in pi's `auth.json`. A provider that does not
qualify is refused before anything is spent, and the refusal names both ways in: a key, or a keyless endpoint.
`doctor` says which, with the same rules:

```
✓ Provider key: none needed (local-ollama is keyless: served by declared endpoint mac-ollama)
```

A provider pi knows (`openai`, say) still needs its key, even with its `baseUrl` pointed at your server.

With `PI_EGRESS=0` the job is on the default network and dials the server directly, by the same `baseUrl`. The worker
adds nothing to the job for it, so the name must resolve inside the container (`host.docker.internal` does on Docker
Desktop; on Docker Engine use an address the job can reach).

### How the proxy reaches your own machine

- **Docker Desktop**: `host.docker.internal` just works, and it reaches the Mac's loopback too, so a server bound
  to `127.0.0.1` answers (measured).
- **Docker Engine (Linux)**: the proxy is started with `host.docker.internal:host-gateway`, which is the bridge
  gateway, so the server must listen on that address (`172.17.0.1`, for Ollama `OLLAMA_HOST=172.17.0.1:11434`) or
  on `0.0.0.0`. A server bound to `127.0.0.1` cannot be reached.
- **Rootless Podman**: use `host.containers.internal`, with the server bound to the host's LAN address or to
  `0.0.0.0`. A server bound to `127.0.0.1` cannot be reached.
- **Another machine on your LAN**: declare its name or address. That is an ordinary route out through the proxy.

The measured routes, per runtime and version, with what each needs, are in
[`backends.md`, "Reaching a model server on the host"](backends.md#reaching-a-model-server-on-the-host). `doctor`
reads the same table.

### Slots: how many jobs use a server at once

Connections shows fleet leases first and each host's own slots in use, capacity and last heartbeat.
Per-machine aliases and unnamed workers have no fleet bound but still report host occupancy. A lowered
capacity can temporarily show more slots held than declared. Different shared bounds for an id are flagged
with "one server, one id"; independent per-machine capacities may differ. Missing publications, unreadable
records, newer formats and observations from a previous worker process stay unknown, never zero. The heartbeat
carries no server address or credential,
and deleting it changes no slot enforcement. Reload Connections for a later observation.


`slots` is how many requests the server runs at once (Ollama's `OLLAMA_NUM_PARALLEL`, llama.cpp's
`--parallel`, vLLM's `--max-num-seqs`, LM Studio's default of 4). A job whose model is served by the endpoint takes
one slot when it is picked up and keeps it until it ends. When every slot is taken, the next such job waits and is
tried again every 7 seconds. The log says `endpoint_busy_deferred` with the endpoint id once, when the wait starts,
and `endpoint_busy_ended` once, when the job has its slot, with how many times it was put back (`deferrals`) and
`waitedMs`, the sum of those 7 second delays. A job that then waits for another endpoint says the first line again.
It is never refused and never fails for this, and it spends nothing while it waits. Local and forge jobs both take a
slot.

The worker rereads the file when you edit it, so a new `slots` applies to the next job; a broken edit is logged as
`model_endpoints_reload_invalid` and the last good file stays in force. It watches the file only when
`PI_MODEL_ENDPOINTS_FILE` names it or it existed when the worker started. If you create `model-endpoints.json`
later, restart the worker: until then `pi-dispatch egress render` has already opened the route, but no job takes a
slot.

**One server, one id.** A server on a LAN machine that several workers use (with `PI_WORKER_NAME` set on each) must
be declared with the same `id` and `slots` in every worker's file. The slots are counted under the id, so two ids
for one server, or different `slots` values, give it separate or uneven bounds. The two names
`host.docker.internal` and `host.containers.internal` are different: each one is a server on that worker's own
machine, so its slots are counted on that machine only, whatever the id. Every address, `169.254.x.x` included, is
counted across workers: a link-local address can be one neighbour that several machines share. If other workers
reach a server by its address, declare it on its own machine by that same address and id too: under the name its
slots would be counted twice, once on that machine and once across the others. Use the name only for a server no
other worker uses.

What the slots do not cover:

- **One slot per job, for the whole run.** A job that sends several requests at once (sub-agents, parallel tool
  calls) can go over `slots`. The server then queues them, or refuses past its own limit (Ollama answers 503 past
  `OLLAMA_MAX_QUEUE`).
- **Only the models a job names count.** A job takes a slot for its main model and for every model on its
  allowed list (`run.models` or `PI_ALLOWED_MODELS`, [`docs/triggers.md`](triggers.md)). A job with no list takes
  one for its main model only, so a model it switches to during the run takes no slot.
- **Across machines only with a worker name.** With `PI_WORKER_NAME` set, the slots are shared by every worker on
  the same Valkey. Without it, each worker counts only its own jobs, so two machines can each fill the server.
- If Valkey does not answer, a job takes the slot anyway (`endpoint_lease_degraded` in the log), and the count on
  this machine still holds.
- If the overlay `models.json` cannot be parsed, jobs run without taking a slot, and the log says
  `endpoint_models_unreadable`.
- Lowering `slots` while jobs run: a new job can take a lower slot while an older job still holds a higher one, so
  for a short while more jobs run than the new value. It settles as those jobs end.
- Removing or renaming an endpoint while a job holds its slot: that slot is not released by name any more and
  expires on its own, at most 35 minutes after it was taken.

### Dollar windows

With dollar windows set (`PI_DAILY_COST_USD` and its siblings, `docs/triggers.md`), a job holds nothing in
them when every model it may call runs on a declared server and costs nothing: no cost table in `models.json`,
or one that is all zeros. "Every model" is the main model AND every model on the trigger's `models` list (or
`PI_ALLOWED_MODELS`) when there is one, else the main model alone. Such a job runs under a per-job cap of 0, so a call that could cost anything is
stopped before it is sent. Its run record says `dollars.basis: "unreserved"`. Such a job holds nothing in a
repo, folder or model window of `scoped-limits.json` either ([scoped limits](scoped-limits.md)). Any other job
holds its cap as usual.

### What `doctor` says about them

With nothing declared, `doctor` says nothing about model endpoints and starts no extra container. With
`mac-ollama` above declared, on Docker Desktop:

```
✓ Model endpoint mac-ollama (host.docker.internal:11434): host.docker.internal works from the proxy (measured 2026-09-30, ...). Nothing to add. ...
✓ Model endpoints: the include inside the running proxy matches model-endpoints.json (mac-ollama)
✓ Model endpoint mac-ollama answers through the proxy (GET http://host.docker.internal:11434/v1/models through a CONNECT tunnel: 200)
✓ Model endpoint mac-ollama's rule is port-exact (a CONNECT to host.docker.internal:11435, a port nobody declared, got the proxy's 403)
✓ Model endpoint mac-ollama admits no plain forward request (GET http://host.docker.internal:11434/v1/models without a tunnel got the proxy's 403 ERR_ACCESS_DENIED)
```

What each line means:

| Line | What it checks | When it fails |
|---|---|---|
| the route | whether the proxy can reach that host on this runtime, from the measured table. On rootless Podman the table is per network helper, which Podman 5 names in `podman info`; when this Podman names none, the line says so | ✗ when the table says it cannot (for example `host.containers.internal` on Docker Engine, where that name does not exist). A route nobody measured on your runtime version is said, not warned: the probes are the proof. Another machine on your LAN is said as the ordinary route out it is |
| the include | the include file as the running proxy sees it. It is compared with the file the proxy mounts (from the proxy's own inspect), and then byte for byte with what your declaration renders | ✗ when the mounted file differs from the proxy's copy: the file was replaced (a rename, an editor's save) instead of written in place, and the proxy still reads the old one, so recreate the proxy. ✗ when the proxy's copy differs from the render: run `pi-dispatch egress render`, then the reload |
| answers | a `GET /v1/models` sent the way a job sends it, through a tunnel. Ollama, llama-server, vLLM and LM Studio all serve that path | ⚠ with the proxy's status. **503** means the proxy let the tunnel through and nothing answered: the server is down, or listens where the proxy cannot reach it. **403** from the proxy means its rules do not allow it: render and reload. A **401 or 403 from the server** means the route works and the server wants a key. **No answer within 15 s** means the server took the connection and is stuck or busy. An endpoint that only an enabled streamable HTTP server in the overlay's `mcp.json` uses, and no overlay model's `baseUrl`, is named `MCP server endpoint` on its lines and passes once anything answers through the tunnel: such a server does not serve `/v1/models`. An `https://` server there closes the probe's plain request, as a TLS server does, and that passes too; a timeout or the proxy's 403 or 503 still fails. One that a model also uses is judged as a model server |
| port-exact | a tunnel to the same host on the nearest port above yours that you did not declare for that host (never 80 or 443, which the allowlist opens for a listed host) | ⚠ when the proxy lets it through (a 503 there means it tried to connect): the rules allow more than you declared |
| plain request | a plain forward `GET` to the declared port, as a tool that does not tunnel would send it | ⚠ when anything but squid's own refusal comes back: the rules allow more than a tunnel |

A job never sees the proxy's status. Both a refused tunnel (403) and a server that is down (503) reach it as
`Connection error`, which is why `doctor` shows the number.

Two more warnings, whatever you declared:

- **An overlay model whose `baseUrl` is `localhost` or a loopback address.** Inside a job that address is the
  job's own container, with egress on or off, so no job ever reaches that server. Serve it where the proxy reaches
  it, declare it, and point the `baseUrl` there.
- **`host.docker.internal` or `host.containers.internal` in `egress-allowlist.conf`**, or an entry such as
  `.internal` that covers it. That opens the host's port 443 and port 80 to every job, and no model server port.
  Remove it and declare the server instead.

On the rootless podman venue a plain `doctor` reads the route and the include, and `doctor --live` runs the three
probes, beside the egress canary and on its network. The probe containers are named
`pi-dispatch-egress-probe-endpoint-<probe>-<id>-<pid>` and are removed with the canary's own; a run that was
killed leaves them to the next run's sweep, like the canary's.

### Walkthrough: Ollama on a Mac with Docker Desktop

Zero spend.

1. On the Mac: `ollama pull qwen2.5:0.5b`.
2. Put the overlay `models.json` above in your overlay folder (`PI_GLOBAL_PI_DIR`).
3. Declare `mac-ollama` as in step 1 of "Declare, render, reload", with `"slots": 1`.
4. `pi-dispatch egress render`, then the reload it prints.
5. `pi-dispatch doctor`. Expect the five lines above: the route, the include, a 200, a 403 for the CONNECT to port
   11435, and a 403 for the plain `GET` to port 11434, and the provider line `keyless: served by declared endpoint
   mac-ollama` when `PI_PROVIDER=local-ollama`.
6. Run a job on it with `--provider local-ollama --model qwen2.5:0.5b`. It needs no key. Its record shows cost `$0`.
   A worker you start by hand reads your shell's environment, not `.env` (`doctor` says so): export the `.env`
   first, or run the installed service.
7. Start two such jobs at once. They share the one slot: the second logs `endpoint_busy_deferred` once and waits
   until the first ends, then logs `endpoint_busy_ended` and runs.

### Upgrading a deployment from before #503

An existing deployment needs the new file, the new rules and the new mount: run `pi-dispatch init` (it only adds
what is missing), then `pi-dispatch up`, which offers the rules refresh and the proxy's replacement as one step.
On the rootless podman venue `pi-dispatch service install --force` refreshes the account's rules and the unit
together. With compose, use the new compose file (see "Right after an upgrade" below), then
`docker compose ... --profile egress up -d` recreates the proxy. Until the rules include the file, `up`, `doctor`
and `egress render` all say the endpoints stay unreachable until the rules are refreshed, and `doctor` says
nothing more about them.

## Private endpoints

You declare private endpoints, render their rules and name them on a trigger; the worker grants them to that
trigger's jobs on the `local` and `podman` venues, doctor checks the binding through the running proxy, and the console
shows them (Connections, a trigger's page and a run's page). A job on an OpenShell venue that names one is refused
before it spends anything in this release.

A private endpoint is one host and one TCP port on your own network, a test device's SSH on port 22 say, that only
the jobs of the triggers naming it may reach. Like a model server, it is a `CONNECT` tunnel through the proxy to
exactly that host and port and nothing else: no other port of that host, and no plain forward request. Unlike a model
server, every other job gets the proxy's refusal for it. Until a trigger names it, no job reaches it at all.

### Declare, render, reload

1. **Declare it** in `private-endpoints.json` in the deployment folder (`PI_PRIVATE_ENDPOINTS_FILE` names another
   file). `pi-dispatch init` writes it empty.

   ```json
   { "version": 1, "endpoints": [ { "id": "dev-board", "host": "10.0.5.20", "port": 22, "slots": 1 } ] }
   ```

   `id`, `host` and `port` follow the model endpoints' rules above. `slots` is optional: how many jobs may hold the
   endpoint at once (a device usually takes one), and without it there is no bound. Two things are refused that a
   model endpoint allows. **Ports 80 and 443**: the allowlist opens those ports of a listed host to every job, and the
   proxy matches the host as it is written, so a listed name that resolves to the device would reach it without the
   grant. And **anything also declared in `model-endpoints.json`**, by id or by host and port: a model endpoint is
   open to every job, so the device would not be private. The file's full rules are in
   `INT-PRIVATE-ENDPOINTS-FILE-CONTRACT` (specs/interfaces.md).

2. **Render** the proxy's rules for it, `pi-dispatch egress render`, the same command as for model endpoints. It writes
   `egress-private/private-endpoints.conf` too, and prints the same reload. Before it writes a private endpoint, it
   checks that the running proxy can carry one: its rules include the file, it mounts the folders below, and the
   grant helper answers inside it as squid's own user. If not, it writes nothing and names the step that fixes it.

3. **Reload** the proxy with the command it printed. A reload keeps running jobs and their tunnels.

### Name it on a trigger

```json
{ "on": { "type": "label", "any": ["hil"] },
  "run": { "kind": "github", "flow": "test-on-device", "privateEndpoints": ["dev-board"] } }
```

`run.privateEndpoints` lists 1 to 8 ids from `private-endpoints.json`, on a forge trigger (label, comment, pull
request, issue), a cron trigger or a local event trigger; a watch trigger takes none. It needs triggers file version 7
([the file's version](triggers.md#the-files-version)). You write it by hand: the console's trigger tools never write it, and a
tool call that carries it, or a near miss of its name, is refused. A near miss in the file (`endpoints`,
`privateEndpoint`, `private_endpoints`) is refused when the file loads rather than dropped.

Before every attempt, a recovered one included, the worker reads the triggers file again, and grants a job only the
endpoints its trigger still names: take an id out of a trigger and every queued job of it loses that endpoint, and is
refused (`private-endpoint-withdrawn`) rather than run without it. An id this host does not declare is refused
(`private-endpoint-unknown`); on a fleet's shared queue the job is handed back for a host that declares it instead.
Both cost nothing: they come before the token, the clone and the budget ([reasons.md](reasons.md)).

The job's environment holds each granted endpoint's host and port, under the id upper-cased with `-` as `_`:

```text
PI_DISPATCH_ENDPOINT_DEV_BOARD_HOST=10.0.5.20
PI_DISPATCH_ENDPOINT_DEV_BOARD_PORT=22
```

They are not secrets, so a transcript shows them. No secret, forwarded variable or bundle can set a name that starts
with `PI_DISPATCH_ENDPOINT_`, and a job granted nothing has none.

### Reach it over SSH

A job reaches the device the one way the proxy allows: a `CONNECT` tunnel through the proxy, whose address is in
`HTTPS_PROXY`. With OpenSSH and the OpenBSD netcat:

```sh
ssh -o ProxyCommand="nc -X connect -x ${HTTPS_PROXY#http://} %h %p" \
  -p "$PI_DISPATCH_ENDPOINT_DEV_BOARD_PORT" tester@"$PI_DISPATCH_ENDPOINT_DEV_BOARD_HOST" uname -a
```

The shipped job image has neither `ssh` nor `nc`. Add them, and the device's host key, in a derived image
([job-image.md](job-image.md)):

```dockerfile
FROM ghcr.io/edgehero/pi-job:5.9.1
USER root
RUN apt-get update && apt-get install -y --no-install-recommends openssh-client netcat-openbsd \
    && rm -rf /var/lib/apt/lists/*
COPY bench_known_hosts /etc/ssh/ssh_known_hosts
USER pi
```

The private key is a secret ([secrets.md](secrets.md)). A secret arrives as a variable, and ssh reads a key from a
file, so until a secret can arrive as a file (issue #919) the flow writes it with `umask 077` before the first `ssh`.

### Slots

`slots` bounds how many jobs hold the device at once, on this host and, when the workers share Valkey, across the
fleet, as a model server's `slots` do. A job that finds every slot taken waits, and the console's waiting list says
which endpoint it waits for (`private-endpoint`); it is never refused for it. The worker's log says
`private_endpoint_busy_deferred` when the wait starts (and again if the job then waits for another device) and
`private_endpoint_busy_ended` when the job has its slot, as for a model server. Without `slots` there is no bound. A
slot takes turns and resets nothing: what one job leaves on the device, the next one finds.

### Venues, and the egress policy off

| Where the job runs | A job its trigger grants an endpoint |
|---|---|
| `local` (Docker) and `podman` | reaches it through the proxy, which enforces the grant; the run record says `privateEndpoints.basis: "proxy"` |
| `openshell` and `openshell-bind` | is refused before it spends (`private-endpoint-venue-unsupported`) in this release: OpenShell's own policy has not been measured carrying such a rule yet |
| a proxy started before #918, without the two folder mounts | is refused before it spends (`private-endpoint-proxy-outdated`): `pi-dispatch up` replaces the proxy |
| any venue with `PI_EGRESS=0` | dials the device directly, as every job can, since no proxy stands in between; its environment is set as above, and the record says `basis: "unenforced"` |

The run record names the endpoints a job was granted by id (never a host or a port), with that basis
(`INT-RUN-HISTORY-FILE-CONTRACT`).

### What doctor says

`pi-dispatch doctor` reads the file and the triggers as the service does, and says, per endpoint:

- which triggers are granted it, or that none is (⚠: no job reaches it);
- a trigger this host serves naming an id this host does not declare: ✗, since its jobs are refused here; for a forge
  trigger on a fleet it is ⚠, since its jobs wait on the shared queue for a host that declares it (a cron or local
  trigger's jobs are queued on this host's own queue, and refused);
- a trigger whose jobs run on a venue that cannot carry a grant (✗);
- a forge or local event trigger granted one (⚠): an issue or a comment starts its jobs, so the agent there reads text
  anyone who can post on that forge wrote, and can do on the device whatever its account allows;
- the egress policy off (⚠): every job can reach every declared device;
- a model endpoint whose name resolves to a private endpoint's address on the same port (⚠): one server, open to
  every job through the model endpoint's rule.

On the Docker venue, under rules that include the private file, it also reads the include the running proxy mounts
against what the file renders, and asks the grant helper there, as squid's own user, a line no grant can match. Then its
egress canary grants itself every declared endpoint, by the worker's own write and read back, and probes each one
through the proxy (on the `podman` venue the canary runs under `doctor --live`):

| Probe | Must get |
|---|---|
| a `CONNECT` to the declared host and port | 200; a 503 is ⚠, the proxy let it through and nothing answered |
| a `CONNECT` to the next port nobody declared | the proxy's 403 |
| a plain request to the declared port | the proxy's 403 `ERR_ACCESS_DENIED` |
| the first `CONNECT` again, once the canary's grant is removed | the proxy's 403 |

Under `doctor --live` the job-to-job isolation probe also tries the proxy at its address on the other job's network: a
job that reached it could use that job's grant.

### What it does not cover

- Removing a grant does not cut a tunnel that is already open; the next connection is refused.
- Processes on the worker host can reach the proxy's address on a job's network, so while that job runs they can use
  its grant.
- The device is within reach of every job of every trigger that names it, and keeps its state between them.
- An MCP server on a private endpoint is not reachable: the MCP preflight admits the allowlist and the model servers
  only.

### How the proxy tells one job from another

Every job already has its own network whose only other member is the proxy (["The shape"](#the-shape)), so the
address the proxy has on that network belongs to one job. The worker writes a **grant** named after that address,
listing the endpoints the job may reach, after the proxy joins the job's network and before the job starts, and
deletes it before the proxy leaves. For a request to a private endpoint, squid asks the shipped helper whether a grant
at the address the request came in on names it. Nothing else is asked, and squid's rules never change per job.

Two folders in the deployment folder carry this, both mounted read-only into the proxy and both written by `init`:

| Folder | What it holds | Who writes it |
|---|---|---|
| `egress-private/` | `private-endpoints.conf`, the rendered rules, and `endpoint-grant`, the grant helper (a bash script, mode 0755, the package's own copy) | `egress render` and `init` |
| `egress-grants/local/`, `egress-grants/podman/` | one grant per running job, per container runtime | the worker |

A helper squid cannot run is refused for every request, and squid then starts it again in a loop that fills its log
until it can run (measured). So the helper must be the package's own copy, mode 0755: `up` puts the package's copy
back when this folder's differs (keeping the old one beside it), `up` and `service install` start no proxy while it is
not runnable or either folder cannot be entered, doctor fails on either, and `egress render` runs the helper inside the
running proxy, as squid's own user, before it writes a rule that would. On Windows the modes are not judged (Node
reports none); the render's run inside the proxy is what answers there. A link inside `egress-private/` is refused
too: the proxy mounts the folder, so the link would be followed inside the proxy, where its target is not. Keep both
folders where no job can write: the
worker refuses to start while `egress-private/` or a grant folder lies inside a cron trigger's `run.folder`, a
`PI_DISPATCH_RUN_ROOTS` root, a `run.skillsDir` or `PI_GLOBAL_PI_DIR`, or is a symlink, since a job there could grant
itself any endpoint, or change the helper the proxy runs. Doctor says the same.

The binding follows the host as you declared it, which is how the proxy matches it. Another name or address of the
same device is another rule: declared in `model-endpoints.json` on the same port, every job would reach it. Declare a
device once, here.

The measurements, and the designs that were set aside, are in `DES-PRIVATE-ENDPOINT-GRANTS` (specs/design.md).

## Residents

A [resident](residents.md) is held to less than a job. From its own network the proxy admits a CONNECT to port 443 of
a host its entry's `egress` lists, the private endpoints its entry names, and the [model endpoints](#local-model-servers)
its listed models dial through the overlay, and nothing else: no plain HTTP, no other port, and no other host, even one
the allowlist holds for jobs. A job's reach is not changed by this: measured with the
pinned proxy image on Docker 27.5, a job's network still reached an allowlisted host on 443 and on port 80 beside a
narrowed resident. What does change for every deployment, once its include is rendered again, is that the grant helper
is asked on every request a job makes (below).

A resident on a local model server (Ollama on `host.docker.internal:11434`, say) reaches it the way a job does: declare
the server in `model-endpoints.json`, point the provider's `baseUrl` at it in the overlay's `models.json`, list the
model in the resident's `models`, then run `pi-dispatch egress render` and the reload it prints. The render writes a
line for each model endpoint into the private include, before the residents' lines, that admits a CONNECT only from a
network whose grant lists that endpoint's id, and the worker lists the ids of the endpoints a resident's models dial in
its grant. A resident whose model dials a port other than 443 that no endpoint covers is refused before it starts
(`model-endpoint-undeclared`), and one whose proxy still mounts an include rendered before that line is refused too
(`egress-not-ready`, logged `resident_model_endpoint_not_rendered`) until the render and the reload. A resident takes no
`slots` lease on the endpoint: its turns run one at a time, and a job's lease does not count it.

How: the rendered private include ends with a few static lines, the same in every deployment. They define a second
external ACL over the grant helper, `pi_resident` (`%>la %DST`), and deny, from a resident's network, a request that is
not a CONNECT, one not to 443, and one to a host the resident does not list. A resident's grant file carries a
`resident <name>` line and one `host <name>` line per listed host, beside its endpoint ids, so a changed host list
rewrites only that file and needs no reload. A job's grant carries no such line, so for a job both questions answer no
and the lines never match. The allowlist still applies below them: a listed host that is not on the allowlist is
refused there.

A resident is refused before it starts (`egress-not-ready`) until the running proxy's rules include the private
include, that include ends with these lines, and the helper inside the proxy answers a resident's question. After an
upgrade: `pi-dispatch up` (it puts the package's helper back), then `pi-dispatch egress render` and the reload it
prints. A deployment that declares no resident needs neither step: nothing renders the include on its own, and a
render with no private endpoint declared refuses nothing (a helper that does not answer leaves the include as it is,
and says so). Under `PI_EGRESS=0` every resident is refused (`egress-off`). Every 30 seconds the worker checks that the
proxy is still on each running resident's network and that the grant at each of its addresses there is the resident's
own, and joins it again or writes the grant again when the proxy was recreated or the grant is not, which the audit
file records as `egress-reattached`. A grant that cannot be written again is removed and the proxy taken off that
network through the detach gate, the one every detach asks, so the resident reaches nothing until a later check writes
it. Where the gate refuses (a rootless Podman 4.x whose network keeper does not hold) or the disconnect fails, the
proxy stays there without the grant and the resident has a job's reach meanwhile. Its status, doctor, `pi-dispatch
resident list` and the console say which, and the audit file records `egress-lost`
([residents](residents.md#running-restarting-and-stopping)).

The worker checks the include file the proxy mounts, not what squid has loaded: between `pi-dispatch egress render` and
squid's reload the file already holds the residents' lines while squid still runs the old include, and a resident
started in that gap has a job's reach (the allowlist's hosts on 443 and on port 80) until the reload. Reload right after
the render, before you add a resident. A helper that errors or does not answer in time reads as "not a resident", so a
request then falls to the allowlist a job gets: it fails open to that allowlist, and no further.

Measured (pinned proxy image, Docker 27.5): `squid -k parse` passes on the include with nothing declared and with
endpoints declared; from a resident's network only a CONNECT to 443 of its own hosts passes; a recreated proxy was
joined again in 28 seconds, and none of 2,650 port 80 requests across it passed. Not measured yet: the helper's load
now that it answers a question on every job's request too (a file read with no fork per request), and the re-attach
after a Quadlet proxy restart on rootless Podman.

## The shape

| | |
|---|---|
| One `--internal` network **per job** | `pi-job-<id>-net`, created at job start and removed at job end. Holds exactly two endpoints: the container and the proxy. If the worker dies before it can remove one, the next boot removes it, detaching whatever is still on it first, and says so in the log if it cannot. |
| One long-lived proxy | `pi-dispatch-egress-proxy`, squid, filtering by hostname. Exactly two shapes pass, both to a listed host: a `CONNECT` tunnel to port 443, or a plain (untunnelled) request to port 80. Nothing else passes (issue #508), except a model server you declare, which is a `CONNECT` tunnel to its one host and port ("Local model servers" above, issue #503). "A plain request to port 80" also covers squid's own gateways for other schemes, but only to port 80 (`ftp://host:80/`, `https://host:80/`); every other scheme and port is refused. A plain forward request for an `https://` URL on 443, where the proxy would open the TLS itself, is refused too. A listed name that resolves to one of this host's fixed loopback or link-local addresses (or slirp4netns's `10.0.2.2`) is refused (issue #428). The allowlist is matched as written (`dstdomain -n`): an IP-literal request is refused unless that literal is itself listed, and the proxy makes no reverse lookup of it. A host mapped to another address (pasta's `--map-host-loopback <address>` or `--map-gw`, slirp4netns's `cidr=`) is not covered here; on the `podman` venue the worker refuses the containers.conf that would do that, and the account's running rootless network while it still does after the key is gone (issue #450). Publishes no port. |
| One upstream network | `pi-dispatch-egress-out`. Only the proxy is on it. |

**Per job, not one shared network**, and that is the part worth understanding. A shared network is a shared
L2 segment: at `DES-CONCURRENCY-3` that is three mutually-untrusting issue authors who can reach each
other. `enable_icc=false` looks like the fix and is not, because ICC governs *every* container pair on the
bridge and the proxy is a container, so it blocks the very path this design depends on (measured). One
network per job makes job-to-job traffic **structurally impossible** instead. Two job containers on
docker's default bridge can reach each other by IP today, so this removes an adjacency rather than adding
one. It costs about 190 ms to build and 260 ms to tear down, against a container run of minutes.
`pi-dispatch doctor --live` reads this back on your own daemon: a peer on its own job network must reach the
proxy and none of the names and addresses of a second peer on another, while that second peer answers itself
before and after the attempt (`jobToJobIsolation`, one direction, one pair).

**A proxy recreated while a job runs is put back.** The job's network is built once, when its container starts. A
compose recreate, a Podman Quadlet restart, or a `docker rm -f` and `up` brings the proxy back on none of the job
networks, and one connected again by hand may hold another address than the job's grant names. So every 30 seconds
the worker checks each running job's network, as it checks a resident's: the proxy is connected again where it
left, and a job granted private endpoints gets its grant written and read back at the address the proxy now holds
(a job granted none has any grant left at that address removed). When that grant does not hold, it is removed and the
proxy is taken off the network again through the detach gate, so the job never reaches more than it was given, and the
next check tries again. Where the gate refuses (a rootless Podman 4.x whose network keeper does not hold) or the
disconnect fails, the proxy stays on the network without the job's grant: the job keeps the allowlist's reach without
its private endpoints. One case is worse, and the run page says so: a grant another network left at the proxy's new
address that could not be removed stays beside it, and the job may reach what that grant names. The log says `job_egress_reattached`, `job_egress_lost` with `why`, `job_egress_detach_blocked`, or
`job_egress_unread` for a check that could not read the proxy at all. The run record keeps `egressProxy`: how many
times the proxy was put back or granted again, when it left and could not be put back and why, and from when no check
could read it. The run page shows it as **Egress proxy**, each part only as far as the check knew it, so the network
errors after a proxy that left are not read as the agent's own. The `openshell`
venues have no job network and no proxy (below), so nothing is checked there.

**TLS is never terminated.** The proxy sees the name a client asks for and no byte inside the tunnel, so it
cannot read a credential and cannot count a token. A proxy that decrypts provider traffic is `OQ-011`'s
mechanism, a materially larger change, and it is not this.

**Nothing is published.** The hand-written recipe this replaces ran squid with `--network host` and had to
warn, in bold, to bind it to the bridge gateway, because an unbound `http_port` in the host's namespace is
an open forward proxy on your LAN. On a docker network with no ports published, that whole class is gone.

## On the `openshell` venue

The `openshell` venue ([`docs/backends.md`](backends.md), blessable since issue #684) has no job network and no
squid: an NVIDIA OpenShell sandbox's agent has networking off and reaches only its own supervisor, which decides every
connection against a policy. The worker writes that policy per job from **the same sources** the proxy reads, this
folder's `egress-allowlist.conf` (none admits nothing) and the model endpoints, and reads it back before the job
starts; a policy that reads back differently never runs. So a host a job reaches on `local` is the host it reaches
there. The translation:

- an allowlist name is that host on 443; a leading-dot entry is the name and its `*.` wildcard (a one-label wildcard
  such as `.com` is refused, since OpenShell needs three labels and widening is not guessed); a line squid matches
  nothing for is skipped and logged (`openshell_policy_skipped`);
- a model endpoint is exactly its host and port;
- every endpoint enforces and reads each request, so a WebSocket or another protocol on 443, which squid tunnelled
  without reading, is refused;
- on a GitHub job, `github.com` carries the git transport with a push admitted to the job's **own repository only**;
  a push anywhere else is refused by the layer, which squid could not express. The other forges serve their API from
  the git host, so they keep full access, as on squid.

**A project's and an automation's lists hold here too** (issue #1416): an allowed host is one more endpoint, and a blocked one is
left out, whichever list or endpoint named it. OpenShell has no deny rule, so a block inside a wildcard that is allowed
(`ads.example.com` under `.example.com`) cannot be written there and refuses the job like the entries below. A change holds
from the next run, not in one that runs. A sandbox you reopen has everyone's lists only. What the layer refused is not
recorded by this release. [Any site](#any-site-for-one-project) does nothing here: such a project's jobs keep to the lists.

An entry the policy cannot express without widening refuses every job there before it spends
(`openshell-egress-untranslatable`, the entry in the log). The layer also holds the job's credentials: every endpoint
of the policy is bound to the job's provider, so a placeholder in the agent's environment becomes the real value
only in a request to a host the policy admits. Unlike squid, it terminates TLS to do that (`SECURITY.md`).

**`PI_EGRESS=0` refuses the boot** while `PI_BACKENDS` names `openshell`. That policy is the venue's egress control
and the only path its credentials resolve through, so "egress off" has no meaning there: honouring it would mean a
policy admitting everything, which hands the real credential to any host the agent names. Arm `PI_EGRESS`, or remove
`openshell` from `PI_BACKENDS`.

**Bind mode (`openshell-bind`) has the same policy.** Its network rules, credential provider and placeholders are
built by the same code from the same sources, read back the same way, and `PI_EGRESS=0` refuses it the same way. The
only difference in its policy document is the filesystem section, which also lists the job's bind targets; nothing it
reaches on the network changes.

## What it costs when it is wrong, and why you are refused instead

A job that cannot reach its provider **starts the container, spends its budget slot, and produces nothing**:
three provider attempts, `Request timed out.`, exit `1`, about 40 seconds, zero tokens. Exit `1` is the
retryable class, the queue is configured for two attempts, and a slot is refunded only when the container
never started, and this one started. So a misconfigured allowlist spends **two job-count slots per job**,
buys nothing with either, and can do it faster than anyone reads the first failure.

That is why the worker checks the policy **before** it spends. If the proxy is absent or stopped, the job
is refused pre-spend with `egress-proxy-missing` or `egress-proxy-stopped`, no budget slot is consumed,
nothing is retried, and the operator is told which component is down. It costs one `docker inspect` when
the policy is on and nothing at all when it is off.

What that check proves is the structure, not the contents: the proxy is up. It cannot know whether your
allowlist has the right hosts on it, and it deliberately does not try. Proving reachability credential-free
means an unauthenticated request to a third party, and that is not a thing to do before every job on every
deployment. `doctor` does it once, when you ask.

## What `doctor` tells you

```
✓ Egress proxy running (pi-dispatch-egress-proxy)
✓ Egress proxy health: healthy
✓ Egress policy reaches the provider (api.anthropic.com answered, so the whole path works and no key was spent)
✓ Egress policy denies an unlisted host (the deny direction is the half an allowlist can silently lose)
✓ Egress policy refuses plain HTTP to a listed host off port 80 (api.anthropic.com:443 without a tunnel; only a CONNECT reaches 443)
```

### On the native `podman` venue

A deployment whose `PI_BACKENDS` lists `podman` gets the same canary for that venue, run by
`pi-dispatch doctor --live` under the worker account's own rootless Podman (issue #431), because that is where
the proxy its jobs use lives and where their containers start. Its probe containers are built the way a podman
job is (your uid as `--user`, `--userns=keep-id`, the venue's pinned flags, a job's proxy variables and HOME, no
mount), so a pass is about what a job gets. Its lines carry the section's prefix and come before the read-back's:

```
✓ podman: Egress policy reaches the provider (api.anthropic.com answered, so the whole path works and no key was spent)
✓ podman: Egress policy denies an unlisted host (the deny direction is the half an allowlist can silently lose)
✓ podman: Egress policy refuses plain HTTP to a listed host off port 80 (api.anthropic.com:443 without a tunnel; only a CONNECT reaches 443)
✓ read back on podman: egress holds (the provider was reached, an unlisted host was not, and plain HTTP off port 80 was refused)
```

A plain `pi-dispatch doctor` does not run it there: the first keep-id start of an image copies its layers, which
takes half a minute, and `--live` is where this venue already starts job-shaped containers. It says so in one ⚠
line pointing at `--live`. The leftover lines below apply on that venue too, with `podman` in place of `docker` and
the same prefix, and a canary network a killed `--live` left behind is removed by the next `--live`. Two differences
there (issue #452). Podman 4.9's `network inspect` shows no containers, so what is on a network is read with
`podman ps -a --filter network=<net>`, and the "could not be read" line names that command instead of the inspect.
And Podman will not remove a network while any container is on it, stopped ones included, so the sweep also removes
a probe that has stopped and detaches anything else that has, where docker would have removed the network around
them.

### Lines about leftovers

You may also see a line about a leftover. Those are the canary's own objects, `pi-dispatch-egress-doctor-<pid>`
and its three probe containers, plus three more per declared model endpoint. The probes carry the label
`pi.dispatch.helper=egress-probe`, so `docker ps -a` says what they are. The rule is simple enough to rely on: **every one of them is removed at the end
of the run that made it, or reported in that same run** -- so what a later run finds is what a run that was
KILLED left behind, and doctor does not have to guess which. The worker's own doctor run is one such: it is killed
after two minutes, which a slow daemon right after a restart can reach, and the worker then runs doctor again 15
minutes later (twice as long after each run in a row that is killed too, never longer than
`PI_DOCTOR_INTERVAL_HOURS`), so what it left does not wait a day. What doctor knows is that the process in the name is
no longer alive. The next run sweeps whatever belongs to a process that is no longer alive **on this host**, and only
when your docker CLI resolves a daemon on this host: a leftover on a shared or remote daemon belongs to the doctor
that made it, and a pid that is dead here may well be alive there, so there (with the policy armed) doctor lists the
networks and the probe containers it finds and names them, and removes nothing. It finds the probe containers by name,
in every state, before it touches a network: one that never started (a slow daemon leaves them `created`) or has
stopped is removed with a plain `docker rm`, a running one with `docker rm -f`, whether or not its network is still
there. The sweep runs with `PI_EGRESS=0` too, on a daemon this host owns, so turning the policy off after a killed run
does not strand what that run left; with the policy off it prints a line only when it removed something or found
something it could not remove, so a host with nothing left reads exactly as it did.
Doctor's in-image `gh` check clears its own container, `pi-dispatch-gh-probe-<pid>`
(labelled `pi.dispatch.helper=gh-probe`), the same way, right before it runs, whether the policy is on or off, and on
every doctor run where the check itself could run (docker answering on this host and the job image present, or the
podman equivalent), even when it then does not (`GITHUB_AUTH_SOURCE=app`, or no token), so a leftover from before you
changed the source still goes; its lines start `in-image gh auth:`. If the name this run's check needs is still held
by one that would not go, the check is skipped with a warning naming the `docker rm -f` to run. One thing neither can
see: a container the daemon creates only after its run gave up on it and removed the name, which the next doctor
removes.

Every warning names a command, in the line itself or in the fix line under it. The first column of this
table is the wording of doctor's own line table (`CANARY_LINES`), and a test rebuilds it from that table
and requires this page to match -- so a shape doctor can print and this page describes differently is a
failure rather than a page nobody re-read. The rows are maintained by hand and checked, not written by a
generator.

<!-- CANARY-LINES -->

| Line | What it means | What to do |
|---|---|---|
| `⚠ Egress canary: leftovers from an EARLIER doctor run could not be listed: docker network ls --filter name=pi-dispatch-egress-doctor-` | the listing itself failed, so doctor does not know whether there are any leftovers. The only line here that names no network, because none was ever read | run the command yourself; a daemon that cannot list is usually the real problem |
| `⚠ Egress canary: <net>, <probes> may be left over from an EARLIER doctor run, and are not swept because this shell's docker CLI <what it resolved>, so a pid that is dead here may be alive there` | there IS a leftover on a daemon this shell cannot show is on this host: a canary network, and the probe containers listed under the same pid. It is not swept, because the pid in the name is this host's process table and that is not the one that matters there. The rest of the line says whether your CLI resolved somewhere else or answered nothing at all. Either half may be absent: a network with no probe left reads `<net> may be left over ...`, and probes whose network is gone get a line of their own | check on the host that daemon belongs to, then `docker rm -f <probe>` and `docker network rm <net>` there |
| `⚠ Egress canary: the network <net> could not be read: docker network inspect <net>` | the network is still there and `docker network inspect` would not say what is on it | run the inspect yourself. Do not skip to `network rm`: what is attached is exactly what is unknown |
| `⚠ Egress canary: <net> is kept, because the probe <probe> on it could not be removed: docker rm -f <probe>` | a probe container on the network would not go, so the network is kept with it: removing it would only fail beside the probe, and detaching the probe first would leave it running on nothing. The next doctor finds the probe by its name, with or without the network | `docker rm -f <probe>`, then re-run doctor, which removes the network |
| `✓ Egress canary: removed <net> (after removing <probes> and detaching <endpoints>), left by an EARLIER doctor run` | the ordinary sweep. The probes named were removed, anything else attached was detached and named, and the network is gone | nothing |
| `✓ Egress canary: removed <probes> and detached <endpoints> on <net>, left by an EARLIER doctor run; the network itself is gone` | what the pass did land, on a network the daemon then said was not there. Either half of the list may be absent; if the pass did nothing at all, there is no line, because a network the daemon says is not there is not news | nothing, unless one of the detached names is yours. `<net>` is doctor's OWN canary network and is not worth recreating: reattach your container to the network it belongs to instead |
| `⚠ Egress canary: the network <net> could not be removed: docker network rm <net>` | the removal failed. Two places produce this line. From the **sweep** it means everything on the network was dealt with first. From doctor's own **teardown** at the end of a run it does not: that path force-removes its probes without reading the result, so a probe the daemon is still wedged on is still attached, and "has active endpoints" is the likeliest reason the removal failed | run the command. If it says the network has active endpoints, `docker network inspect <net>` first and remove what is on it, as in the row above |
| `⚠ Egress canary: <net> is kept with what is running on it, because <why>` | the daemon behind your `docker` CLI is a rootless Podman 4.x (reached through `podman-docker`, or its Docker API) or could not be identified, and the rootless network keeper does not hold, so nothing was detached: detaching the running egress proxy there cuts its route out for every job until it restarts (issue #458) | start the keeper as docs/podman.md step 6 shows, then re-run doctor, which removes the network once the keeper holds |
| `⚠ Egress canary: probe containers from an EARLIER doctor run could not be listed: docker ps -a --filter name=pi-dispatch-egress-probe-` | the listing of probe containers by name failed, so doctor does not know whether a killed run left any. The network pass still ran | run the command yourself; a daemon that cannot list is usually the real problem |
| `✓ Egress canary: removed <probes>, left by an EARLIER doctor run` | probe containers of a run that is no longer alive, removed by name, that no network line above names: their network was already gone (a probe that never started, on a slow daemon, is left this way), or could not be read or removed | nothing |
| `⚠ Egress canary: <probe>, left by an EARLIER doctor run, could not be removed: docker rm -f <probe>` | such a probe would not go. One listed as never started or stopped is removed with a plain `docker rm`, which refuses one that started meanwhile rather than kill it | run the command once the daemon answers; the next doctor tries again |

<!-- /CANARY-LINES -->

The provider and unlisted-host lines each run a throwaway container on a throwaway network, using **your job image's own node and
its runner's own module** (pi loaded, then the runner's proxy restore, issue #427), so they prove the route your jobs'
provider calls take once the runner has called that module; that it does, before its first request, is checked in CI. (Before #427 they used a plain `fetch`, which never loads pi and stayed green while every job
failed.) They cost nothing: `api.anthropic.com` answers `401` to an
unauthenticated request, so reaching the provider and being refused for the key proves the whole path
without spending a token. The deny probe asks for `example.com`, a host that resolves and answers, so a proxy
that lets everything out is caught; it is only contacted if your proxy lets the request out, which is the
finding. A probe container that does not run at all is reported as not run, never as a deny.

The third line (issue #508) runs a third container the same way, but not the runner's route: that route tunnels
every request, so it would only ever send a `CONNECT`. This one sends a plain forward request with raw `node:http`,
`GET http://api.anthropic.com:443/`, the way a tool that forwards plain HTTP would (npm undici's `EnvHttpProxyAgent`
without `proxyTunnel`, a package manager, or a `curl -x` a job brings). It asks for port
443 because that host certainly listens there, so a proxy that lets the request through gets an answer (a `400` for
clear text on a TLS port) instead of a timeout, and nothing extra has to be listed. It counts as refused only when
squid itself refuses it: a `403` with an `X-Squid-Error` header starting `ERR_ACCESS_DENIED`. Any other answer means
the proxy let it through. A proxy that cannot be reached or never answers is no reading. The check is best effort:
an upstream on port 443 that answered clear text with a `403` and a forged `X-Squid-Error` header would read as
refused, which needs control of the provider's own answer.

**Right after an upgrade this line can fail.** squid reads its rules only at start, so until the proxy restarts on
the refreshed `egress-proxy.conf` it still runs the old rules: the line reads `Egress policy lets plain HTTP through
to api.anthropic.com on port 443, ...` and `--live`'s egress verdict fails. `pi-dispatch up` refreshes the file and
restarts the proxy (or replaces it, when it lacks a mount the new rules need); on the `podman` venue `pi-dispatch service
install --force` does. A proxy you started by hand must be RECREATED, never just restarted, when the new rules
include a file it does not mount (`model-endpoints.conf`, or since #918 `egress-private/`): remove it (`docker rm -f -v
pi-dispatch-egress-proxy`, or `podman rm -f -v`) and start it again with every mount (`pi-dispatch up` does
this, or the recipe in [podman.md](podman.md)). With compose, the compose file must be the new one too: in a
folder `/dispatch setup` laid out, `deploy/docker-compose.yml` is a create-only copy no upgrade refreshes, so copy
it again from the installed package (or pull the clone), or use `pi-dispatch up` instead. The same copy names the
Valkey image: since issue #761 the package's file pins `valkey/valkey:8.1`, and `pi-dispatch doctor` names a copy whose
`valkey` service still says `valkey/valkey:8` in a `state.older` line ([upgrading.md](upgrading.md#valkey-and-bullmq)).

**With the policy on, a forge must be served over `https://` on port 443.** A job gets the proxy variables in
uppercase only, and git ignores `HTTP_PROXY` for an `http://` remote, so it never sends one through the proxy: from
behind the job's `--internal` network an `http://` forge fails on any port, 80 included (measured in the job image,
git 2.39.5; this was so before issue #508 too). An `https://` remote is a `CONNECT`, which the proxy refuses to any
port but 443. The clone runs on the host before the container exists, so with an `http://` forge it is a job's
git push and fetch that fail; on a port other than 80 its API calls fail too (glab and tea do use `HTTP_PROXY`, and
port 80 is allowed). `pi-dispatch doctor` warns when `GITLAB_URL` or `FORGEJO_URL` is anything but `https://` on 443. The ways
out are `https://` on 443, or `PI_EGRESS=0`.

An absent proxy is a **hard failure** in doctor, because every job is refused while it is down. Everything
that needs the network to answer is a **warning**, because a custom provider base URL or a transient blip
would each make a red there a false alarm. So is any leftover the canary could not clear: a network nobody is
using costs nothing but disk, and a doctor that failed over one would be crying wolf. Each of those warnings
names a command, and where something FAILED it is the command that failed rather than a suggestion: `docker
network ls` when the listing did not answer, `docker ps -a` when the probe listing did not, `docker network inspect`
when the membership could not be read, and `docker rm -f` on the probe when a container would not go. When the
canary could not start at all, its fix line names both listings, `docker network ls --filter
name=pi-dispatch-egress-doctor-` for a leftover network and `docker ps -a --filter name=pi-dispatch-egress-probe-`
for a leftover probe. The exception is the foreign-leftover warning,
where nothing failed at all and the `docker network rm` in its fix line is advice for the other host. This
page said `network rm` for every one of them, and following that on the unreadable and stuck-probe lines is
the one thing you should not do.

## The trap that was not one

Earlier versions of this document recorded, in bold, that the runner's provider call does not follow
`HTTPS_PROXY` even with `NODE_USE_ENV_PROXY=1`, and concluded that pi's provider client could not be
steered by any environment variable, so the provider had to be permitted at the network layer by address.

**That was wrong, and the measurement that refuted it is worth keeping.** The observation was real. The
cause was not pi. In the pinned image (Node 22.23.1):

| | |
|---|---|
| plain `fetch`, `HTTPS_PROXY` only | `ENOTFOUND` — straight to DNS |
| plain `fetch`, `HTTPS_PROXY` + `NODE_USE_ENV_PROXY=1` | `ECONNREFUSED` to the dead proxy |
| the Anthropic SDK, built exactly as pi builds it, with the flag | `ECONNREFUSED` to the dead proxy |

The SDK resolves `globalThis.fetch` at construction and pi passes it no dispatcher, so the provider call
follows whatever the process's global dispatcher is, and `NODE_USE_ENV_PROXY=1` installs a proxy-aware one.

What actually happened is two paragraphs above the trap the old text recorded: **the container environment
is a closed allowlist**, and the recipe's own line was
`PI_FORWARD_ENV=HTTPS_PROXY,HTTP_PROXY,NO_PROXY`. `NODE_USE_ENV_PROXY` is not in that list. The flag was
set on the host and never reached the runner.

The worker now sets all four itself, in the closed map, so arming the policy cannot half-work. While
the policy is armed, `PI_FORWARD_ENV` refuses those four names at boot: a forwarded value would point every job
at a proxy of your own and would read exactly like the control working.

**And then loading pi took the proxy away (issue #427).** Every measurement above was of `fetch` and the SDK
on their own, never after pi was loaded, which is the runner's case. The pinned pi (0.80.7 at the time) depended on npm
`undici` 8.5.0 (0.99.1 carried 8.10.2 and did the same, issue #509; so does 1.0.3, the pin now), and loading it replaces the global dispatcher the flag installs with one that ignores the proxy
variables. In the job image, on an internal network with the proxy attached:

| | |
|---|---|
| plain `fetch`, all four variables | `401` from the provider, through the proxy |
| the same `fetch` after `import("@earendil-works/pi-coding-agent")` | `ENOTFOUND`, straight to DNS |

So with egress armed every job went direct and died at its first turn with `Connection error.`. pi's own CLI
repairs this when it starts, and the runner does not start pi through its CLI. The runner now installs an
env-proxy dispatcher itself, from pi's own `undici`, right after pi is loaded, and only when
`NODE_USE_ENV_PROXY=1`. `pi-dispatch doctor`'s canary now loads pi and uses the runner's module the same way.
Before, it was a plain `fetch` and stayed green through all of this. On a job image built before the fix, the
canary says the image cannot find that module, rather than reporting a policy result. That the runner's entrypoint
calls the module, before its first request, is checked in CI, where the job image's contract job runs the real
entrypoint against a stub proxy. pi and the runner always tunnel (`proxyTunnel: true`, as pi's own CLI does
since undici 8.7 stopped tunnelling `http://`). So a provider configured with an `http://` URL is a CONNECT to
that URL's port, and the shipped policy refuses it unless the port is 443. A tool that forwards plain HTTP
instead, such as npm undici's `EnvHttpProxyAgent` without `proxyTunnel` or a package manager, gets port 80 of a
listed host and nothing else (issue #508).

## What this does not buy you

An allowlist bounds **where** an induced agent can send your environment. It does not prevent it. Your
forge is on the list, because a job that cannot push has nothing to do, and a repository is a perfectly
good place to write a secret to. `SECURITY.md`'s disclosure stands whether or not you turn this on, and the
credential's scope and expiry remain what actually bound the damage. For a project with [any site](#any-site-for-one-project) on, it bounds only your own network and what you block.

It also accounts for nothing. A proxy that does not decrypt cannot count tokens, and the provider host is on
the allowlist by necessity. The runner counts a `pi` child process another way, with a meter inside the child
([costs](costs.md#pi-child-processes)). A client that is not `pi`, or a direct API call, is counted by neither
(`OQ-011`).

Plain HTTP to port 80 of a listed host is allowed, because some package mirrors and redirects still use it
(issue #508). Whatever a job sends that way crosses the network in clear text.

And it does not hide **this host** from the job. `--internal` stops the network routing anywhere beyond
itself, but its gateway is still the host, so a service listening on `0.0.0.0` there answers a job container
that dials the gateway address. Measured on Docker 27.5.1 and on rootful Podman 5.8.2 alike: a listener on
`0.0.0.0:9999` answered from inside a job, while one bound to `127.0.0.1` gave `ECONNREFUSED`, as did a port
with nothing behind it. That loopback binding, not `--internal`, is what keeps a job out of your queue, as long
as nothing maps the host's loopback into a container's network; on the native `podman` venue an account's
containers.conf can, and the worker refuses the venue while it does (issue #428, docs/podman.md step 4). That is
why `deploy/docker-compose.yml` publishes Valkey on `127.0.0.1:6379` and never on `0.0.0.0`. Bind your own
host services the same way, or put the firewall layer in the appendix below them.

## How this was verified

All of it was run. The method costs nothing and is worth repeating on your own host.

- **The lists and the refusal log** (issue #1416), measured on 2026-12-22 and 23 with the pinned squid (6.13) on Docker on a Mac
  and on rootless Podman 6.2.1 inside it. At 200 requests a second the median and 99th percentile were 0.9 and 8.7 ms on
  Docker (0.9 and 8.8 before) and 3.0 and 21.0 ms on Podman (2.4 and 16.9 before). A burst of 200 requests was refused in part
  on the rules before, allowed hosts too (51 to 63 of 100); on these, none were, up to 1,000 at once. Not measured: a real Linux
  host, SELinux, amd64, Podman 4.9 and 5.8; CI's `podman-conformance` checks the order of the lists and the log there.
- **The whole path, end to end**, with the shipped compose profile and a real per-job network: the provider
  answered `401` in 228 ms, an unlisted host was denied in 18 ms, and `api.github.com` answered in 205 ms
  through the `.github.com` rule.
- **The port rule for plain HTTP** (issue #508), measured on 2026-09-30 with the pinned squid (6.13) on Docker
  29.1.3, rootless Podman 4.9.3 and rootless Podman 5.8.1 (SELinux enforcing), all three alike. Before the rule, a
  plain `GET` to a listed host on port 8080 answered `200`; after it, `403`. Port 80 answered `200` before and after.
  A `CONNECT` to port 8080 was `403` both times. A plain `GET http://api.anthropic.com:443/`, the canary's third
  probe, got Cloudflare's `400` before and squid's `403` with `X-Squid-Error: ERR_ACCESS_DENIED` after. A plain
  forward `GET https://api.anthropic.com/` made squid open the TLS itself before (`503`), and is `403` after. An
  unlisted name was never resolved, before or after. npm undici 8.10.0's `EnvHttpProxyAgent` without
  `proxyTunnel` went from `200` to `403` on port 8080 and stayed `200` on 80. Node 22's built-in `fetch` with
  `NODE_USE_ENV_PROXY=1` sends a `CONNECT` even for `http://`, so it was already refused off port 443.
- **The pre-spend refusal**, in both directions: with the proxy stopped the preflight returns
  `proxyStopped`, with it removed `proxyMissing`, and with `PI_EGRESS` unset it returns admit **without
  spawning docker at all**.
- **`enable_icc=false` blocks job-to-job traffic and also job-to-proxy traffic** — the reason this design is
  per-job networks rather than one shared one. Verified against a control network with ICC left at its
  default, where the same connection succeeds.
- **The gateway is reachable from an `--internal` network, on both runtimes**, and a `0.0.0.0` host service with
  it. See "What this does not buy you" above: measured with a listener on `0.0.0.0:9999` (answered) and one on
  `127.0.0.1:9997` (`ECONNREFUSED`), on Docker 27.5.1 and rootful Podman 5.8.2.
- **On rootful Podman 5.8.2** (netavark and aardvark-dns, issue #345) the same shape holds through its Docker API:
  the compose profile starts the proxy unchanged, the proxy resolves by name from a job network, an external name
  fails at once with `ENOTFOUND` where Docker gives `EAI_AGAIN` (aardvark answers NXDOMAIN for a source on an
  internal network; both refusals were immediate in the lab, so this is a different error, not a faster one), and a
  peer on another job network is unreachable by name and by address. See `docs/podman.md`.
- **A denied host fails in about 20 ms, not on a DNS timeout**, because the client hands the name to the
  proxy in a `CONNECT` and never resolves it locally. An external name resolved *directly* from an internal
  network fails without ever reaching the proxy, and how fast depends on the resolver **inside** the
  container rather than on anything this design does. Measured on Docker Desktop 27.4.0 (macOS), an
  `--internal` network, and docker's embedded resolver at `127.0.0.11`, whose upstream on that host is the
  Desktop VM's own resolver and is not reachable from a network with no route off it. So the forward fails
  rather than hanging, and what each client does with that failure is the whole of the difference: the job
  image, which is Debian and glibc, gives up in about 10 ms (six runs, 6 to 23 ms, all `EAI_AGAIN`), taking
  the embedded resolver's answer as final, while a musl image on the same network waits out musl's own 5 s
  resolver timeout instead (five runs, 5013 to 5025 ms). The number that describes a job here is therefore
  milliseconds, since the job image is glibc. The ten-second figure this replaces did not reproduce on this
  host in any client, and what it was measured against is not known, so it is replaced rather than accounted
  for. Either way it is the path a client that bypassed the proxy would take.

## Appendix: a host-firewall layer below docker's rules

The control above is applied by docker, by the worker, and is visible to `doctor`. If you want a second
layer *underneath* it, on the host itself, this is the shape that works on a Linux host. It is not an
alternative to the above and nothing in pi-dispatch reads it.

```bash
PROVIDER_IP=$(getent ahostsv4 api.anthropic.com | awk '{print $1}' | head -1)

iptables -F DOCKER-USER
iptables -A DOCKER-USER -i docker0 -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A DOCKER-USER -i docker0 -p udp --dport 53 -j RETURN
iptables -A DOCKER-USER -i docker0 -d "$PROVIDER_IP" -j RETURN
iptables -A DOCKER-USER -i docker0 ! -d 172.17.0.0/16 -j DROP
iptables -A DOCKER-USER -j RETURN
```

Its honest limits, which are why it is an appendix rather than the control: it names an **address**, so
whatever answers on that address is permitted and a provider that moves means a dead deployment until you
re-resolve; it asserts your bridge subnet; it flushes a chain you may share with other workloads; and
**nothing in this tool can see it**, so the worker cannot report it, `doctor` cannot check it, and a Docker
upgrade that rewrites the chain removes it with no signal at all.
