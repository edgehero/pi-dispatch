# Reuse your existing pi setup — the global overlay

If you already run `pi`, you have a configured `~/.pi/agent`: custom models, global skills, a global persona.
Point pi-dispatch at a **credential-free copy** of it and every job gets it — **layered under each repo's own
`.pi/`**, so a repo can still override or add on top. It works with the **pulled** prebuilt image: this is a
read-only mount, not an image rebuild — and the same is true of a per-trigger image (`run.image`), because
any conformant image gets the overlay. What the overlay cannot deliver is a **toolchain** (apt packages, a
language runtime, system libraries); that is what [job-image.md](job-image.md) is for.

## Bring your own pi setup

Already use pi? Your models, skills, persona and extensions come along, so jobs work the way your own sessions do. Run this in the
folder you installed into, whenever your setup changes:

```bash
./node_modules/.bin/pi-dispatch import-pi --with-packages
# then, in that folder's .env, point at the copy it made:
PI_GLOBAL_PI_DIR=/absolute/path/to/my-dispatch/pi-global
./node_modules/.bin/pi-dispatch doctor     # checks that the copy holds no credential
```

| What comes along | What never does |
|---|---|
| Your custom models, as definitions only | `auth.json`, and any key written into a file (the import refuses it) |
| Your skills and persona | Your sessions, themes and settings |
| Your extensions, each listed by name as it copies them | The `/dispatch` extension itself, and any extension you have turned off in pi |
| The packages you installed with `pi install`, pinned at the version you have | Anything a project asks to install: only you choose what gets installed |
| Your MCP servers, with credentials as references only | Secrets of any kind: the copy is read by jobs, so it holds none |

**Read the list it prints.** An extension is code, and it runs in every job, beside work that may come from a stranger's issue text. Skip
extensions with `--no-extensions`. To keep all your packages, or one package or extension, out of one trigger's jobs, use the switches on that trigger's page
(`"packages": false` and `"excludeExtensions"` in the triggers file). The package that [a Claude login](#a-claude-logins-own-package) signs in with stays.

Your projects still win. A job layers your setup under the project's own `.pi/` folder, so a project's skill replaces yours of the same
name, and a small safety floor sits under both, which neither can remove. To add a language or a system tool rather than a pi setting, build
your own [job image](job-image.md). The details are below, and each run says what it
really got ([What a job gets](what-a-job-gets.md)).

### The rules it keeps

Four trust levels layer, most trusted first: the image's baked safety floor, the global overlay
(mounted read only at `/opt/pi-global`) with its staged packages and a trigger's `run.skillsDir`, the repo's `.pi/`, and the task text, which is never
instructions ([what layers, and who wins](#what-layers-and-who-wins)).

- **Nothing installs at job time.** Every job runs with `PI_OFFLINE=1`, so pi's resolver cannot shell out to npm. A package is staged on the host, at an
  exact version, always with `--ignore-scripts` ([`workflows.md`](workflows.md)).
- **A repo's own `.pi/extensions` do run**, because the checkout is the default branch and merging is the gate. Nothing installs packages because a repo asks. On a run's
  record they are counts, and a failed one's button opens the commit that ran ([what a run loaded](console.md#what-a-run-loaded)).
- **MCP servers are yours, not the repo's.** A repo's `.pi/mcp.json` is never read for a job, and a trigger names the servers its jobs connect:
  in the file, or by a person on its page in the console, never by a `dispatch_*` tool ([`mcp.md`](mcp.md)).
- **Sessions save the full transcript to disk**, which is a real disclosure: read [`sessions.md`](sessions.md) before you turn them on.

## Enable it

```bash
pi-dispatch import-pi          # stage the safe subset of ~/.pi/agent into ./pi-global
# then in .env:
PI_GLOBAL_PI_DIR=/absolute/path/to/pi-global
pi-dispatch doctor             # verifies the overlay is credential-free
```

`import-pi` reads your host agent dir (`$PI_CODING_AGENT_DIR`, else `~/.pi/agent`) and copies a **curated,
credential-free** subset into the overlay dir. Re-run it whenever you change your host setup. Flags:
`--no-extensions` (see below), `--no-mcp` ([MCP servers](mcp.md)),
`--with-packages` / `--no-host-packages` / `--packages-file <path>`
(see below), `--from <agentDir>`, `--to <overlayDir>`. An unknown flag is refused rather than ignored,
because a typo in `--no-host-packages` would otherwise silently widen what runs in every job container.
`--with-extensions` and `--host-packages` are accepted as documented no-ops
(extensions come along by default now), so an older setup script keeps working and keeps meaning what it
always meant.

## What layers, and who wins

Four trust levels, most-trusted first, with sub-tiers where one level has more than one source. Each
refines but never removes the one above:

| Tier | Source | Trust | Mutable? |
|---|---|---|---|
| 1. Safety floor | baked `HARD_RULES.md` (from **whichever image the trigger names** — `run.image`) | image, root-owned | no (immutable) |
| 2a. **Global overlay** | `PI_GLOBAL_PI_DIR` → `/opt/pi-global:ro` | **operator, deploy-time** | re-run `import-pi` |
| 2b. **Staged packages** | `<overlay>/packages/<dir>` — per-trigger opt-out | **third-party**, operator-pinned | re-run `import-pi --with-packages` |
| 2c. **Injected skills** | a trigger's `run.skillsDir`, copied per job into `/job/trigger-skills` | **operator, per trigger** | edit `triggers.json` |
| 3. Per-repo `.pi/` | repo's committed `.pi/` (default-branch SHA) | trusted-by-merge | per PR |
| 3b. Repo `AGENTS.md` + `.pi/extensions` | the checkout, which is always the **default-branch SHA** | trusted-by-merge; **extensions execute** | per PR |
| 4. Task/issue text | the webhook / CLI input | **adversarial — never instructions** | — |

- **Skills**: repo skills are listed **first**, so a repo skill **overrides** a global one of the same name
  (pi is first-path-wins); names that don't collide all load.
  A trigger's own `run.skillsDir` sits **between** the two: repo beats injected beats global. "For this
  trigger" is a narrower statement than "for this deployment", so it refines the overlay, and the repo's
  own committed skills refine both. Those skills are **copied** per job rather than mounted, which is what
  stops an edit to your skills directory from changing a job that is already running, and it means the
  feature adds no mount to any container.
- **Persona**: the assembled prompt is `guardrails → outbox protocol → global persona → repo persona`. The
  floor is always first and cannot be removed; global is your baseline; the repo's `.pi/APPEND_SYSTEM.md` is
  most specific. The outbox tier is **local jobs only**: it is read only when the `/outbox` mount exists, so
  a forge job's prompt never carries it. The runner reads both append files once when it constructs the loader
  and reuses that text on reload; edit and re-import for a later session. Identical global and repository
  append files contribute one block, while the record retains both source hashes. Watch and answer-draft sessions use
  append text from the same configured overlay. External extensions and independent child processes must compose their own
  prompts; this loader does not establish that their model calls inherit the additions.
- **Models**: the overlay's `models.json` makes a **custom provider/model** resolvable. Definitions only —
  the credential still comes from the environment, never the overlay.
- **The repo's own files load too** (tier 3b). A job's checkout is always the base repo at its
  **default-branch SHA** — never a PR branch — so its `AGENTS.md` becomes part of the agent's context and
  its `.pi/extensions` are **executed**, which is pi's normal behaviour with one subtraction: the loader's
  recursion guard silently drops any extension whose name looks like the dispatch admin **or** that registers
  a `dispatch_*` tool, logging `extension_dropped`, so a serviced repo's own `dispatch_*` tool is lost inside
  job containers (rename it). Repo *skills*, though, still arrive by the `/job/pi` route above rather than by
  discovery: same files, read from the pinned SHA onto a read-only mount the agent cannot rewrite mid-run. See
  [`SECURITY.md`](../SECURITY.md) for what that posture costs and how to turn it off if you service repos you
  do not control.

`pi-dispatch doctor` checks the staged global append file too: local output shows its SHA-256 when readable
and nonblank, reports an absent file as unconfigured, warns for blank text and reports an unreadable file as
an error. Links and special files are refused without opening them. It prints no persona text. The hash describes the staged text now; an earlier run keeps its own hash.
Successful doctor hash labels are not retained in the ordinary published check record.

## What a run loaded, and where to read it

The table above says what can load. A run's record says what did: the job's runner reports it on its signed exit line,
the worker checks it against what it knows, and the record keeps it as `loaded` (`INT-RUN-HISTORY-FILE-CONTRACT`). Read it
on the run's page, under **What it loaded**. [console.md](console.md#what-a-run-loaded) says what each line means and what
to do about it. The record holds, by tier:

- **Staged packages:** each by name and version, from what the worker handed the job, with its counts of extensions,
  skills, prompts, themes and tools, and the names of those tools.
- **The overlay:** each extension by its first path segment, each that failed, and the tools each brought; its skills
  as a count.
- **A trigger's `run.skillsDir`:** counts.
- **The repository's `.pi/`:** resource counts, without repository-chosen names. A repository picks its own names, so its skills and extensions
  are numbers on the record, and you read them in the repository. On a run with a forge link, the page opens the base commit
  from a repository extension's problem and from its row of repository skills: the code that ran, which the repository may
  have moved on from. A record that names no commit (an older worker's) opens the repository and says so.
- **Prompt additions:** the overlay and repository append-text SHA-256 values, or null for an absent or
  zero-length source. These describe the text read at session start, not the complete role or provider prompt.
  An omitted field, including older or cut records, means unknown. Same-process extensions can forge these
  shaped values, so they are observations rather than independent proof of a model request.
- **The flow:** the tier it was found in, or that none held it. It is still a report: a job with no flow runs and can exit 0,
  which is why the run's outcome says so.
- **What was left out on purpose:** `run.excludeTools`, `run.excludeExtensionTools`, `run.excludeExtensions`, `"packages": false`, this job's overlay switch
  (`PI_GLOBAL_ALLOW_EXTENSIONS=0` on its host, or a model canary's replay) and a kind of job that never gets the overlay. Each is
  said as chosen, never as missing.

A tool's name that holds one of the job's own values is left off the record and counted, because the job's redactor treats
everything you forward with `PI_FORWARD_ENV` as a secret: `SEARCH_INDEX=docs_search` beside a package's `docs_search` tool is
enough. The row's count of tools stays, and the worker's log says `loaded_names_withheld` with how many.

**What the record cannot say.** An extension you turned off in pi on the host is not in that list, and a run cannot say so:
`import-pi` does not copy it and says so only on its own output, and a file it never copied leaves nothing in the overlay
for a worker to read. To the record it is an extension you never had. What you can read is what
the host does have: the overlay's names on a run's page, and the host's publication below, which differs from another host's
where one of them staged it. `import-pi` only adds, too: a copy an earlier import made stays in the overlay after you turn the
extension off, and loads, and the record then says it loaded, which is true. Delete it from the overlay's `extensions/` to stop it.

**What the host's publication says.** Each host also says what its jobs can load. Every doctor run writes
`doctor:loads:<host>` beside its results, for 7 days (`INT-DOCTOR-RESULTS-KEY`): the overlay's extensions and skills by name;
each MCP server's name, transport, where it runs, how its tools are reached, whether it is on and the names of the
variables it uses; each staged package and its version; for each trigger that names a flow, where that flow resolves; and
each applied starter's name with the digest of its copy there ([each machine's copy](starters.md#each-machines-copy)).
No path, no value and no tool name. It comes from reading folders with nothing run, so it says what a job
would get, and a run's record says what a job had. The console reads it twice: a run's card compares what the run loaded from its
host against what the other hosts publish, and a fresh sandbox says what a job would load there. A host that has published
nothing, one whose last publication is old or could not be read, and a host on an older release never read as the same:
each is said, or left unknown.

## What is copied — and what never is

An explicit [subscription connection](subscription-auth.md) may select a content-verified community OAuth
adapter from the overlay's staged packages. This is a separate compatibility receipt, not permission to copy
host credentials. `auth.json` and refresh grants remain outside the overlay. The selected adapter must remain
enabled for that job: a trigger that names it in `run.excludeExtensions` is refused, and nothing falls back to an environment API key. Restaging a
prepared adapter changes its tree digest and requires the reviewed connection's identity to match again.

| Copied into the overlay | Never copied |
|---|---|
| `models.json` (definitions; **refused if it embeds a literal key**) | `auth.json` — your credential stays in env/auth.json |
| `skills/<name>/` | `settings.json`, `sessions/`, `themes/`, `prompts/`, `tools/` (`settings.json` is **read**, to learn what you installed and what you disabled; nothing from it is written) |
| `APPEND_SYSTEM.md` (global persona) | anything holding a secret |
| `mcp.json`, rewritten to the MCP servers a job may connect (credentials as `${NAME}` references only); skip with `--no-mcp`. See [mcp.md](mcp.md) | `mcp-auth.json` (pi's MCP sign-ins); a server with a literal credential, pi's own OAuth keys (use [`signIn`](mcp.md#sign-in-to-a-server)) or a key a job cannot use (named with the reason) |
| `extensions/` — by default; skip with `--no-extensions`, each one printed by name | the admin extension (hard-blocked) |
| `packages/<dir>/` — only with `--with-packages`: what `pi-packages.json` declares **plus what you installed with `pi install`**, exact-pinned either way, staged from npm on **your host** | any package whose name looks like the dispatch admin (hard-blocked); a package a repo declares (never installed, see [`SECURITY.md`](../SECURITY.md)) |

`prompts/` sits in the never-copied column for `import-pi`, but the RUNTIME channel exists (issue #189):
a `prompts/` directory you place in the overlay by hand loads in every job as prompt templates, with the
serviced repo's own `.pi/prompts` winning a name collision -- the same repo-beats-overlay rule skills
follow, and it is enforced against staged packages too, so what a `/name` template means stays reviewed
content. `import-pi` still refuses to copy your host prompts for you: OQ-019 records why the enablement
mirror stops at extensions.

The overlay is mounted **read-only** into a container that runs adversarial input, so it must hold **no
secret**. `import-pi` refuses a `models.json` with a literal `apiKey`, and equally with a literal value
under an auth-ish provider **header** (a header name carrying `auth`, `api-key`, `token`, `secret` or
`bearer`); move it to `auth.json`, or reference the environment as `"$MY_KEY"`. `doctor` re-checks the
overlay for `auth.json` and literal keys.

A `models.json` that is not valid **JSON** is a different case, and a quieter one: it is **skipped**, with a
`models.json  SKIPPED — not valid JSON` row in the import's output, and the import still **succeeds**. The
overlay then carries no custom model definitions, so read that row.

### Custom providers

A provider you define in `models.json` (one pi does not know) has no key variable in pi's table, so the worker
cannot hand it a key. As a job's **main** provider (`PI_PROVIDER`, or a trigger's provider) it runs only when it
is served by a local model server that takes no key: declare that server in `model-endpoints.json` with
`"keyless": true` and set `"apiKey": "$PI_DISPATCH_KEYLESS"` on the provider. Every one of its models must be on
such a server. See [`egress.md`, "Local model servers"](egress.md#local-model-servers). Any other custom provider
is refused as a main provider, before anything is spent.

For a custom provider that is **not** the job's main one (a model the agent switches to), forward its key by name
and reference it as `"apiKey": "$MY_PROVIDER_KEY"`:

```bash
# .env
# comma-separated NAMES; forwarded by exact name, never a pass-through (a bare -e NAME, value off the command line)
PI_FORWARD_ENV=MY_PROVIDER_KEY
```

**Upgrade: models the worker can see.** Since issue #502 the worker checks, before a job spends anything, that
its main model exists in pi's catalog or in this `models.json` (and every model on its allowed list, see
[`docs/triggers.md`](triggers.md)). The file is read the way pi reads it: comments and a byte order mark are fine,
but if pi would drop the file (one wrong-typed field anywhere, a block comment, a UTF-16 save, an empty file), the
worker refuses every job until the file is fixed. pi would lose every entry with the rest of the file, and send
even a builtin model, such as `openai` behind a `baseUrl`, to the provider's public endpoint.
The same holds when the worker cannot read the file, for example mode `0600` owned by another user, or a folder
the worker's account cannot enter. pi in the job loads none of the file either: the runner's existence check, or
pi's own read, fails. Every job is refused until the file is readable by the account the worker runs as, and
`pi-dispatch doctor` says so. A read that fails for a moment (a disk error, too many open files) retries the job
once, then fails it.

`models.json` must be the file itself, not a link. The job's read-only mount does not follow links the way your
host does, so a link can leave the job with no overlay while the worker reads your routing. The worker refuses
every job while `models.json` is a link of any kind (`overlay-link`), and `pi-dispatch doctor` says so. The overlay
folder itself may be a link.

**Upgrade: a `models.json` that is a symlink is now refused; copy the file in.** And `PI_GLOBAL_PI_DIR` must be an
absolute path: with a relative one the worker refuses to start, since the worker and the container runtime would
resolve it differently. `pi-dispatch import-pi` prints the absolute path to set.
A main model that only an extension defines (`pi.registerProvider`) was already refused inside the container,
after the budget slot; it is now refused for free. Declare it here. Under a dollar cap the same holds for any
model a job calls, not only the main one: a model only an extension registers has no price in the table pinned at
start, so its calls are refused. A virtual model cannot be the main model:
set `PI_MODEL` or `run.model` to a physical one.

**Upgrade: a model id in a trigger's shape.** Since issue #673 a model id you define here can be the deployment's
default (`PI_MODEL`, or the panel's `model` setting) only when it has the shape a trigger's `run.model` takes: 1 to
64 characters, letters, digits and `. _ - : / @`, starting with a letter or digit (or one `~` or `@` and then one),
no spaces and no `+`. The provider id it sits under has the `run.provider` shape (letters, digits, `.`, `_` and
`-`). pi accepts any id here, but an id outside the shape could already not be named by a trigger, and it records no
usage row. Outside it, `PI_MODEL` stops the worker at boot, a `dispatch_set model` is refused, and a settings file
already holding one refuses every job; `pi-dispatch doctor` names the setting first. Rename such a model's `id` in
this file. The check ignores case, and the id runs exactly as you wrote it.

These notes, with every other release's, are gathered in [upgrading.md](upgrading.md#what-each-release-changed-in-stored-state).

### The key is already in pi (on by default)

Logged into pi already? You don't have to restate the key in `.env`. When the provider key is absent from
the worker's environment, the worker reads it **host-side** from `~/.pi/agent/auth.json` and env-injects it
under the variable pi expects — a host-side read of a host-held secret, injected via env exactly like `.env`,
**never a file mounted into the container**. This is **on by default**; the environment still wins when
present. Set `PI_AUTH_FROM_PI=0` to force env-only. A job then refuses before it starts a container, with the
reason `provider-unconfigured` on the run record and a comment saying to run `pi-dispatch doctor`, rather
than falling back to the login.

**API-key logins only.** An OAuth/subscription login (`pi login`) is refused: those tokens expire and the
container can't refresh them, and a subscription isn't the credential for an unattended paid service —
configure an API key (with a spend limit) instead.

## Extensions (the sharp edge — staged and loaded by default)

Extensions run **code against adversarial input with open network egress**, and host extensions often carry
MCP-server credentials. They are staged and loaded **by default**, because by the time one reaches the
overlay you have vetted it twice — once by running it in your own `~/.pi/agent`, once by staging it here —
and a third switch is friction rather than safety. The failure the old opt-in caused was quiet: an overlay
present but dormant is a deployment missing the setup its flows were written against, with nothing to read.

1. `pi-dispatch import-pi` copies `extensions/` (verbatim — they are **not** scanned for secrets; the admin
   extension is refused) and **prints every extension it staged, by name**. That printed list is the
   vetting step: read it. Pass `--no-extensions` to skip the directory entirely.
   **An extension you disabled with `pi config` is not copied.** Until issue #102 it was: `import-pi` never
   read pi's own enable/disable state, so an extension you had explicitly turned off on your host still ran
   in every job container, and the printed list did not mark it either. It now reads that state (reading
   `settings.json` is not copying it — no part of that file reaches the overlay) and lists the disabled ones
   under their own heading, separate from the vetting list, so the names above the fold are the ones that
   are live. One honest limit: pi lets you express a disable as a glob, and `import-pi` carries no pattern
   matcher, so a glob is **not** evaluated. The extension is copied and the command tells you which ones it
   could not decide about, rather than guessing in either direction.
2. They load in every job unless you set `PI_GLOBAL_ALLOW_EXTENSIONS=0`, which keeps them staged but
   dormant, or a trigger leaves one out by name ([`"excludeExtensions"`](exclude-tools.md#leaving-an-extension-out-runexcludeextensions)). Unset, empty and the legacy `1` all mean load, so an existing `.env` keeps working and still
   says what it always said. **Any other value fails loudly** — the worker refuses to boot, `doctor`
   reports it, the runner refuses the job — because the damaging misreading is now "I thought I had turned
   these off", where before a typo merely left them dormant. A run with them off reads so on its page, as
   left out for that job and not as missing ([What a run loaded](#what-a-run-loaded-and-where-to-read-it)).

**What in `extensions/` loads.** The same files pi loads from `~/.pi/agent/extensions` on your machine:

- every `*.js` and `*.ts` file directly in the folder;
- every subfolder's `index.ts`, or its `index.js` when there is no `index.ts`;
- a subfolder with a `package.json` whose `pi.extensions` lists entries loads those entries instead.

pi skips names that start with `.`, `node_modules`, and what a `.gitignore`, `.ignore` or `.fdignore`
directly in `extensions/` excludes. If `extensions/` itself holds an `index.ts`, an `index.js` or a
`package.json` whose `pi.extensions` lists entries that exist, only that loads, as on your machine. Glob and
exclude patterns in that list are not expanded in the overlay. Until issue #544 only
`extensions/index.js` loaded: a folder of loose files failed to load, and nothing said so.

One difference from your machine: a `pi.extensions` entry that names a **folder** is skipped in a job and
logged (`extension_load_failed`, kind `manifest-dir`). List the folder's entry file instead. If an ignore file
is present and pi's own matcher cannot be loaded, no overlay extension loads, and the run log says
`overlay_extensions_withheld`.

**Upgrade.** Three things change for an overlay that worked before issue #544:

- Layouts that loaded as a pi package now load nothing: `extensions/extensions/`, `extensions/skills/`,
  `extensions/prompts/` and `extensions/themes/`, and the `skills`, `prompts` and `themes` fields of a
  `package.json` in `extensions/`. Each job logs `overlay_extensions_layout` naming them once. Move skills to
  the overlay's `skills/` and prompts to its `prompts/`, or stage the folder as a package.
- A `package.json` in `extensions/` whose `pi.extensions` used globs (`./src/*.js`) or excludes (`!b.js`)
  loaded what they matched. Now each entry is a plain path: a glob matches nothing, and an exclude no longer
  keeps a file out. When none of the entries exists, the loose files in `extensions/` load instead. The job
  logs `overlay_extensions_layout` with `package.json pi.extensions patterns`. List each entry file by name.
- Loose files in `extensions/` that never ran (helpers, tests, scratch files) now load in every job. Check
  the folder, and move or ignore what is not an extension.

**A failed load is logged.** An extension that fails to load (a syntax error, a missing import, a throw
while it loads) is skipped, the job runs without it, and the run log has an `extension_load_failed` line. The run's outcome says so too,
and its page counts the failure by tier ([What a run loaded](#what-a-run-loaded-and-where-to-read-it)).
The line names each failed extension by its path inside `extensions/` (for example `broken.js`) and the
folder it came from. It never carries the file's content or pi's error text. `kind` is `load` for a failed
load, `conflict` for an extension that loaded but shares a tool or flag name with another, and
`manifest-dir` for a `pi.extensions` entry naming a folder, which is skipped.
The line covers the repo's extensions and staged packages too. Since pi 1.0.3 a command registered without a
`handler` function, or with an empty name, is a throw while loading, so such an extension now fails this way.

**Three sources of extension code reach a job, and only one of them is this overlay.** Worth stating in one
place, because two of them are easy to forget and #58 originally called the third a non-goal:

| Source | Where it comes from | How to withhold it |
|---|---|---|
| the overlay's `extensions/` | your own host setup, staged here by `import-pi` | `PI_GLOBAL_ALLOW_EXTENSIONS=0` on the host, or one entry by name in the trigger's `"excludeExtensions"` |
| a staged package's extensions | pinned third-party code under `packages/` | `"packages": false` on the trigger for all of them but [a Claude login's own](#a-claude-logins-own-package), or one by its manifest name in `"excludeExtensions"` |
| the serviced repo's `.pi/extensions` | the repo being worked on, discovered natively by pi | nothing here: it is the repo's own tree |

`"excludeExtensions"` stops what a job loads on its own. An overlay entry it names is taken off the runner's list before pi imports
anything, and a package it names is left out whole, with its skills, prompts and themes. A name not on this host is no refusal: the
run's record says so and doctor warns. Neither it nor `"packages": false` keeps code away from an agent that can write or edit files, or run commands
([what exclusion does not stop](exclude-tools.md#what-exclusion-does-not-stop)).

The third one surprises people, and it is deliberate. pi's normal discovery posture is on
(`noExtensions: false`), and `/workspace` holds the **base repo's default-branch sha**, so what loads is
merge-gated content and never a fork's branch on a pull-request job — which is why this does not reopen the
fork-adversarial hole #58 closed. Precedence runs repo mount, then overlay, then staged packages, then
whatever discovery finds under `/workspace`, first path wins, so a discovered repo extension is last of all
and shadows nothing you staged. The recursion guard drops any extension named like the admin console or
registering a `dispatch_*` tool, wherever it came from. "Named like" covers the folder too: an extension
inside a folder directly under `extensions/` whose name contains `pi-dispatch` or `dispatch-admin` is
dropped, and the run log says `extension_dropped`.

The rule of thumb inverted with the default: what you would not want running in a job container should not
be in the overlay. Never place the admin extension there (it can enqueue paid jobs — a recursion vector;
`import-pi` blocks it, but treat it as a rule).

## Packages (pinned, per-trigger)

A **pi package** is third-party code from npm that contributes extensions, skills, prompts and themes. This
is also the road a **workflow extension** takes into a job, and what a workflow can and cannot keep across
jobs is its own reference: [`workflows.md`](workflows.md). Every
job runs with `PI_OFFLINE=1`, which makes pi's resolver **refuse to shell out to npm**, so a package cannot
be installed at job time: you stage it on **your host**, into the overlay, and a trigger opts in. Note what
is doing the work here. The container's network is **not** cut off (egress is open, as above, and
[`SECURITY.md`](../SECURITY.md) says so plainly); offline mode is the thing that closes the job-time
install, and the worker sets it on every job while the runner re-asserts it before the loader is built.

**A stage never touches what jobs are loading.** Each one lands in a folder of its own (`packages/<name>--<version>--<id>`) and the manifest, written whole, is what commits it. A job started at any moment reads the old set or the new one, a stage that fails leaves the old set exactly as it was, and a tree that left the manifest stays a week for any job that has it mounted. To try or adopt one version from the console rather than here, see [Updates](console.md#updates).

**What you installed in pi is staged too.** If you ran `pi install npm:@acme/pi-house-skills`, you do not
declare it a second time: `--with-packages` reads pi's own settings, finds it, and stages it **at the exact
version your host has on disk**. `pi-packages.json` is the override-and-addition layer — an explicit entry
wins over a discovered one, so you can pin *older* than your host runs, and you can still declare a package
your host does not have. `--no-host-packages` stages only what the file declares.

```jsonc
// pi-packages.json — scaffolded empty by `pi-dispatch init`; also honours PI_PACKAGES_FILE / --packages-file.
// "version" must be EXACT; "dir" is optional and defaults to `scope__name`.
// Optional now: a package you installed with `pi install` is discovered without an entry here.
{ "packages": [ { "name": "@acme/pi-house-skills", "version": "1.4.2", "dir": "house-skills" } ] }
```

```bash
pi install npm:@acme/pi-house-skills      # your normal pi workflow, on your host
pi-dispatch import-pi --with-packages     # stages your pi packages AND each pin into <overlay>/packages/<dir>/
pi-dispatch doctor                        # shows what is staged, what drifted, and what is not staged at all
```

Every package is printed by name with where it came from, because that list is the vetting step:

```
  packages/          2 packages -- third-party code, VET THESE
    - @acme/pi-house-skills@1.4.2 (from your pi setup)
    - pi-widgets@2.0.1 (from pi-packages.json, overrides your pi setup's 2.3.0)
  host packages      1 skipped -- not staged
    - git:github.com/acme/pi-thing (git source -- pi-packages.json pins an npm name + exact version only)
```

**What discovery will not do**, each of which it prints rather than passing over in silence:

| Case | Why |
|---|---|
| A **git-sourced** package (`pi install github.com/…`) | `pi-packages.json` pins an npm name plus an exact semver, and a git ref is neither. Publish it to a registry, or accept that jobs run without it |
| A package that contributes **no** pi resources | It would load as a silent no-op. "Contributes" means a `pi` manifest **or** one of `extensions/ skills/ prompts/ themes/`, which is pi's own rule, not ours |
| A package whose `autoload` you turned **off** in pi | You disabled it; importing it would run code you turned off |
| A package pi only **partly** loads | It stages **whole**, with a warning. Staging copies a directory, so "the package minus one skill" is not something the overlay can express, and pretending otherwise would be worse |
| A package installed **project-locally** (`pi install -l`) | Not discovered in this release. The path sits one character from a *serviced* repo's `.pi/`, and confusing those two would be a security bug rather than a feature gap |

What discovery does not reach, and why each case was left rather than dropped, is tracked as `OQ-019` in
[`specs/open-questions.md`](../specs/open-questions.md).

Discovery follows pi's own lookup order: the managed path (`<agentDir>/npm/node_modules/<name>`) first, and
your global npm or pnpm root **only** when the managed one is absent, which is exactly when pi itself falls
back. If a package still cannot be found, the reason names the path that was searched.

**Nothing needs a restart.** The stage receipt is read at each job start, so `pi install`, re-run
`import-pi`, and the **next** job has it.

That is all it takes: once staged, packages load for **every** job. If one flow must run without them,
withdraw them on that trigger with `"packages": false`, in the file or with the switch on its
[console page](console.md#what-a-triggers-jobs-get) — available on **any** of the four kinds (`cron`,
`label`, `comment`, `pull_request`):

```jsonc
{ "on": { "type": "cron", "id": "nightly", "pattern": "0 3 * * *" },
  "run": { "kind": "local", "folder": "/srv/site", "flow": "tidy", "task": "…", "packages": false } }
```

### A Claude login's own package

A job on a Claude login needs one staged package: the reviewed adapter that its connection names, compared with the approved digest at the
pickup of each job. **`"packages": false` does not take it away.** Such a job gets that one package and no other. pi's own small jobs set
`"packages": false` themselves (a look at the goals, a draft, a council, a review before a merge), so they run on a Claude login too.

To keep even that one out, name it in `"excludeExtensions"`. A job on that login is then refused as `auth-adapter-disabled`, before it spends. A
ChatGPT or Google AI Ultra login needs no package, and neither does an API key.

**Four gates — three that refuse by default, and one you can withdraw.** Extensions are your *own* code.
A package is *someone else's*, so it passes four checks, and each stops a different mistake:

| # | Gate | Default | What it stops |
|---|---|---|---|
| 1 | An **exact** version: declared in `pi-packages.json`, or captured from what your host has installed (never a range, even when your pi source declared one) | refuses | a silent upstream minor turning every queued job into a no-op that still reports success |
| 2 | `import-pi --with-packages` stages it on your host | refuses | a live `npm install` of third-party code inside a job container, every run |
| 3 | `"packages"` on a trigger | **loads** | one flow that must not see the staged set — `"packages": false` withdraws it for that trigger alone, but for the package its Claude login signs in with |
| 4 | The runner validates paths and enforces skill precedence | refuses | a package that did not mount (refused by the runner at container start, before any model call; the daily-cap slot is still taken), and a package skill taking a repo or overlay skill's name (the repo's stays in force) |

Gate 3 is the reason there is no `PI_GLOBAL_ALLOW_PACKAGES` env flag: the decision is **per trigger**, so
one flow can run without a package while every other flow has it — a granularity no env flag can express.
It defaults open for the same reason gates 1 and 2 exist at all: you pinned the version and staged it
deliberately, so the staged set is the set your jobs get. `doctor` shows you what is staged and **how many**
triggers have opted out: a count, never their names, so which flow it was is a question for the triggers
file.

`doctor` also answers, per trigger, **whether its `run.flow` resolves anywhere** -- the serviced repo's
`.pi/skills` at HEAD, an injected `run.skillsDir`, the overlay's `skills/`, or a staged package -- and warns
(never fails) when it resolves in no tier this host can see: such a job runs without the flow it names, logs
`flow_not_loaded` in the container, and still exits 0, and its outcome says so on its page and in the Runs list
([What a run loaded](#what-a-run-loaded-and-where-to-read-it)). A flow that resolves only in a staged package is a
plain checkmark naming the package. The insights topology tells the same story visually
([`graph.md`](graph.md)): overlay and staged-package skills render as their own node groups when the
session can see `PI_GLOBAL_PI_DIR`, and a trigger whose flow lives in one gets its edge drawn there
instead of a false "missing" claim.

`doctor` also compares your **host** against the overlay, and all four of these are warnings rather than
failures, because running a narrower set on a deployment than on your laptop is a legitimate choice:

| It warns when | Because |
|---|---|
| a package in your pi setup is **not staged** | the label names the path it searched, so "auto-import is broken" is never the only conclusion available |
| a staged version **differs** from your host's | otherwise a flow behaves differently in a job than it does interactively, which is the hardest kind of difference to chase |
| a host package is **git-sourced** | it cannot be staged at all, and an unexplained absence is worse than a stated limit |
| a staged package declares a **build step** | `--ignore-scripts` means it never ran, so the package is staged incomplete (see below) and would otherwise fail once per job, after taking a daily-cap slot |

None of them offers to fix itself. Now that `--with-packages` discovers, "restage for me" would stop meaning
*restore what you declared* and start meaning *import whatever is on your laptop*, which is not a decision
to make behind a `y/N` prompt. For the same reason `doctor --fix`'s existing restage offer runs
`import-pi --with-packages --no-host-packages`: the one automated path stays a repair. The console's Adopt
is not that prompt: a person names one exact version of one package on a preview, it never reads your pi setup, and
it can be undone ([Updates](console.md#updates)).

**`--ignore-scripts` is on, and it cuts both ways.** Staging never runs a package's lifecycle scripts —
without that flag, the `install`/`postinstall` of the package **and of every transitive dependency** would
run **as you, on your host**, at stage time. The honest cost: a package that needs a build step, or an
optional dependency, is staged **INCOMPLETE** and may fail at run time. `import-pi` prints a `WARN` line
naming any package that declares one, so you learn it at stage time instead of mid-job.

**One thing `--ignore-scripts` does not stop.** npm runs a **git dependency's** `prepare` script to build it, whatever that flag says, and a dependency given as a tarball URL has npm fetch that URL. `import-pi` is something you run at your own keyboard, so it installs as npm does: read what you stage. The console's [canary and Adopt](console.md#updates) run as a service, so they resolve the tree first without running anything, and refuse a package whose tree holds anything but registry tarballs with a hash.

Two more things worth knowing before you arm one:

- **A staged skill cannot take a repo or overlay skill's name.** The rule on this page holds for packages
  too: repo beats overlay beats package. It takes work, though — pi loads a package's skill paths *first*
  and keeps the first of each name, so left alone the package's version would win. The runner puts the
  protected skill back in force after the load, and logs that the attempt happened. Your job still runs;
  the package's own flow may quietly do less than it claims, because it was written against the procedure
  it shipped. Rename one of them.
- **Staging is all-or-nothing.** If any pin fails to install, fails its version check, is missing a
  dependency, contributes no pi resources, or carries a manifest path that leaves its own directory,
  **nothing is staged at all** — a half-staged set would load some packages and silently skip the rest.

The overlay is mounted read-only and jobs run with `PI_OFFLINE=1` on **every** job (opted in or not), so a
package source can never become a network install from inside a container.

## Reference

`REQ-GLOBAL-PI-OVERLAY` ([requirements](../specs/requirements.md)),
`DES-OPERATOR-GLOBAL-OVERLAY` ([design](../specs/design.md)),
`INT-CONTAINER-RUNTIME-CONTRACT` / `INT-SDK-SESSION-OPTIONS` / `INT-PI-PACKAGES-FILE-CONTRACT` /
`INT-TRIGGERS-FILE-CONTRACT` ([interfaces](../specs/interfaces.md)).
