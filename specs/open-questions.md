# Open Questions

A **register**, not a work queue. A row records the question *and*, once answered, the answer — which
is the durable half. GitHub issues are for scheduling work; an issue closes and takes its answer with
it into a place nobody greps. Rows may link to an issue; the issue may close; the row does not.

Status values: `OPEN` (unanswered) · `WATCH` (not a question — a known-incoming change to monitor) ·
`ACCEPTED RISK` (decided, shipping anyway) · `CLOSED` (answered; the answer stays here).

---

## OQ-001 — Do concurrent `createAgentSession` instances safely coexist in one Node process?

- **Status**: **CLOSED — MOOT BY DESIGN**
- **Answer**: Unreachable. `CONST-ISOLATION-CONTAINER-PER-JOB` means one agent per container per job, so
  two sessions never share a process. The source design doc said this outright: container-per-job
  *"sidesteps an open question from the research… We never find out the hard way."*
- **What would reopen it**: abandoning container-per-job. Nothing else. If that is ever proposed, this
  question comes back with it, and it is unanswered — pi's SDK documentation contains no concurrency,
  thread-safety, or parallel-session guidance, and no upstream issue addresses it. Note also that pi's
  `[Unreleased]` `modelRuntime` refactor touches shared auth/catalog state, so in-process concurrency
  should not be assumed even if it happens to work on a given day.

## OQ-002 — What is the real RAM footprint per job?

- **Status**: **OPEN**
- **Question**: Actual resident memory of pi + a dev server + headless Chromium, under a representative
  frontend job.
- **Why it matters**: `DES-CONCURRENCY-3` currently rests on a ~1.5–2.5 GB/job estimate that **nobody
  measured** — the source design doc says "measure!" and notes no published figures exist. Until this is
  answered, the concurrency default is a guess wearing a number's clothing. Note the answer may not even
  bind: the provider's rate limits likely throttle concurrent streams before Docker exhausts memory, in
  which case RAM is the wrong axis entirely and that itself is the finding.
- **Blocks**: `DES-CONCURRENCY-3` being evidenced rather than assumed. Blocks nothing from shipping.
- **How to answer**: run a representative frontend job; measure peak RSS of the container.
- **May also get an issue**: yes — this is schedulable work. The row stays regardless.
- **Update (2026-08-01, issue #53)**: the row's *cost* twin — the `$0.5–$5/job` figure recorded beside
  the RAM estimate in requirements.md's Notes — is now load-bearing in exactly one place: the cost
  what-if's **seeding fallback of last resort**, offered only for a flow with zero ledgered history,
  always as a band, always labeled `unmeasured (OQ-002)` (`REQ-COST-ANALYTICS`). Every flow that has run
  since the per-model ledger landed seeds from its own **measured median** instead, so the band's reach
  shrinks as history accrues. Once a full retention cycle of ledgered runs exists, replace the band with
  measured per-flow distributions and narrow this row to the RAM question alone.
- **Update (2026-10-06, issue #596)**: the RAM half is now MEASURED on every run, not estimated. The runner
  reads its container's own cgroup just before its exit line and the run record carries it as `resources`
  (`INT-RUN-HISTORY-FILE-CONTRACT`): `memPeak` (`memory.peak`, the high-water mark in bytes, page cache
  included), `swapPeak` (`memory.swap.peak`, which `memPeak` does not count), `oomKills`, the memory pressure
  totals, CPU time and throttling, and `pidsPeak`. Present and
  readable by the job's non-root user on all five venues measured (Docker Desktop, rootful Docker 29, rootless
  Podman 4.9, rootful and rootless Podman 5.8); a 300 MB allocation read back as a ~600 MB peak on each (the
  shell copies its buffer), and an offline job of the shipped image peaked at about 118 MB. A job killed for
  memory is recorded `oom-killed` and is no longer retried. What stays open: the answer itself. The row is
  answered once a representative set of real frontend runs has recorded peaks; the per-job size of #596's
  later phases is to be chosen from those numbers, not from the 1.5 to 2.5 GB estimate above.

## OQ-003 — Does the assembled system prompt survive compaction and session reload byte-identically?

- **Status**: **OPEN**
- **Question**: When pi compacts context or reloads a session, is the cached prefix reproduced
  byte-for-byte?
- **Why it matters**: `CONST-PERSONA-IN-CACHED-PREFIX`'s economics assume the prefix is stable — a
  ~10× cost difference between a cache hit and a re-send. If compaction perturbs the prefix by even one
  byte, the cache misses and the assumed saving quietly evaporates. It would not break correctness, so
  nothing would alert us; it would just cost more than the design says.
- **Honest note**: no verification pass has tested this. It is listed as unknown rather than assumed
  safe.
- **Mitigating factor**: ~~jobs are short-lived and single-purpose, so compaction may never trigger in
  practice~~ — **STRUCK 2026-07-31 by `run.resume` (issue #48)**. A resumed session is by construction
  long-lived and multi-purpose, so the one thing that made this question theoretical is gone. `pi`'s own
  docs give the threshold: auto-compaction fires at `contextTokens > contextWindow - reserveTokens`
  (default reserve 16384) and keeps `keepRecentTokens` (default 20k), appending a `CompactionEntry`. Both
  are settable in `<project-dir>/.pi/settings.json`, which is **discovered** since
  `CONST-NO-CONTEXT-FILES-MANDATORY` was reversed, so a serviced repo can move them.
- **The question this row was never asked, and now must be**: past that threshold what a resumed job
  replays is not the transcript but a **model-generated summary of it**, written while that model was
  reading attacker-authored text. That makes this a safety row as well as an economics one (`OQ-014` (d)).
- **What ships against it, 2026-08-26 (issue #186), and what it does NOT answer**: `PI_SESSION_MAX_CONTEXT_PCT`
  refuses to resume a session whose stored context is already at or above a share of the model's window,
  so a lineage can be stopped BEFORE it reaches pi's compaction threshold rather than after. This does not
  resolve this row and does not shorten it. The question here is whether the prefix survives compaction
  byte-identically, and nothing above measures that; the bound only reduces how often a resumed job is
  past the point where it would matter. Two things about it belong on the record. It is deliberately a
  SEPARATE line from pi's own threshold and reads none of pi's settings: pi's is settable in a serviced
  repo's `.pi/settings.json`, so it is a line the repository can move, and a host bound that derived
  itself from a repo-movable number would inherit that. And the measurement is **container-reported**
  (pi's `getContextUsage()` on the exit line), which puts it at the same trust level as `turns` and
  `tokens` — an agent able to forge an exit line could under-report occupancy and keep its own lineage
  resumable. That is not closable from the host: the only other candidate numerator is the transcript,
  which the agent writes, and a bytes-derived estimate has no calibration here and over-reads precisely
  past the compaction point this bound exists for. The bound raises the cost of a long lineage; it does
  not make the measurement trustworthy, and this row is where that is written down.
  Two corrections to that residual, both measured rather than reasoned about. **Forging it needs no race.**
  Every exit-line parser scans backwards for the last PARSEABLE line and skips what does not parse, so one
  byte with no trailing newline immediately before the runner's genuine line glues the two together and a
  forged line placed earlier wins uncontested. **And it was never scoped to occupancy.** The same line
  carries `turns`, `tokens`, `usage` and `session`, so the same trick under-reports the daily token counter
  and the turn count, neither of which this bound introduced. The accidental half is worth as much as the
  adversarial one: an un-newlined write from anything sharing the container's stdout loses all five values
  at once, silently. What issue #186 changed is that it does not rest on that line for the bound an
  operator would lean on hardest -- the resume chain counts the HOST's own deliveries, precisely because
  everything the container says about a session is influenceable by what runs inside it.
  **What ships against the corrections, 2026-08-28 (issue #224): the accidental half is CLOSED, on both
  edges, and the adversarial half is not.** Both runner writers now newline-DELIMIT (a leading `\n`
  closes whatever un-newlined write another process left dangling), and every exit-line parser repairs a
  glued line before skipping it, re-anchoring on `{"event":"` -- collision-free because `event` is the
  first key both writers serialise and JSON.stringify escapes every quote inside a string value, so
  those raw bytes cannot occur inside a runner line, only where one starts. Either edge alone suffices;
  both ship because the writer fix reaches only deployments that pull a new image while the reader fix
  reaches logs the old image already wrote. The no-race forgery above is closed with it: the glued
  genuine line now parses, so the backward scan finds it before any earlier forged line. What stays OPEN
  is the adversarial residual proper, and one candidate fix is REJECTED on the record rather than left
  looking untried: a reader that accepted only the FINAL line ("stop scanning backwards") would not
  close it -- the worker runs the container under `--init`, so the runner is not PID 1, and an agent
  subprocess can emit a forged line and then kill the runner before the genuine line exists, leaving the
  forged line final and alone -- and it would convert trailing teardown noise the backward scan
  deliberately tolerates into lost telemetry. On a channel the agent shares, no reader policy can
  distinguish the runner's bytes from an imitation of them; only an accounting channel the agent cannot
  write (a descriptor or file outside the container user's reach, a materially larger change) closes
  this half, and this row is where that stays written down. **What ships against the adversarial half,
  2026-10-03 (issue #545)**: not a channel the agent cannot write, but a line it cannot SIGN. On an image
  declaring `exitAuth` the worker hands the runner a per-run key on stdin, the runner (under an exec-only node
  whose memory and `/proc` entries the job's uid cannot read, measured on four venues) MACs its exit line with
  it, and the worker reads only lines that verify (`INT-RUNNER-EXIT-CODE-PROTOCOL`). That closes the forgery for
  `context`, `turns`, `tokens`, `usage` and `session` alike on such an image; a runner the agent kills before its
  line now yields no verified line rather than the forged one, which reads as unknown. It stays open on an image
  that does not declare `exitAuth`, and for code running inside the runner process. One boundary condition on the accidental
  half, recorded so the close is not read as unconditional: the leading newline closes a dangling write
  only because the runner emits its own line in a single `write()` that lands atomically. That no longer holds
  for every success line (CORRECTED 2026-11-03, issue #800): a line may now take 7,648 bytes
  (`EXIT_LINE_MAX_BYTES`), and a write over `PIPE_BUF` (4 KiB) can interleave with another writer on the same
  pipe. Such a line fails its MAC, reads as no verified line and settles at the floor, which fails closed; the
  catch-path line was already in that position. **The same residual covers what is on the line:** code inside the runner
  process can put any string there and the runner signs it (a repository extension patching
  `RegExp.prototype.test`, measured for #800), so a verified line's content is checked by the worker where
  it can be (`rebuildLoaded`, `INT-RUN-HISTORY-FILE-CONTRACT`).

## OQ-004 — Egress from the job container is unrestricted in v1

- **Status**: **CLOSED 2026-08-25 — graduated to `CONST-EGRESS-POLICY-IN-THE-ARGV`.** The close condition
  this row set is met: an allowlist proxy on a dedicated Docker network, applied by the worker's own argv,
  **on by default**, with the constraint written. What follows is the row's history, kept because the
  answer is the durable half and because two of its findings were corrected rather than confirmed.
- **Answer**: Egress from a job container is bounded by default. Every job runs on its own `--internal`
  network whose only other member is a hostname allowlist proxy, and a job whose policy cannot serve it is
  refused **before it spends** (`REQ-EGRESS-ALLOWLIST`, `INT-EGRESS-POLICY-CONTRACT`,
  `DES-EGRESS-DENY-ON-A-DEDICATED-NETWORK`). An operator may still open it with `PI_EGRESS=0`, and that
  posture is what `OQ-026` now carries. **Closing this row does not retire the disclosure**: an allowlist
  bounds *where* an induced agent can send the environment and does not prevent it, because the forge is on
  the list by necessity and a repository is a perfectly good place to write a secret to.
  `CONST-TOKEN-SCOPED-PER-JOB` remains what actually bounds the damage.
- **Superseded status**: **ACCEPTED RISK — RATIFIED 2026-08-25, and SCOPED.** Accepted as the **default**
  posture,
  on the condition the row was really waiting on: that the policy `SECURITY.md` tells an operator to apply
  is written down rather than left to be derived. That condition is now met (issue #199) — `docs/sandbox.md`
  carries a recipe that has been **run**, in both directions, with the failure costs measured. The verdict
  is scoped to a deployment whose operator has set the provider-side spend limit `SECURITY.md` already
  requires; a deployment servicing repositories whose issue-opening population the operator does not
  control should apply the recipe rather than rely on the credential bound alone.
- **Position**: v1 ships without an allowlist proxy. A job container can reach the internet. The bound
  on exfiltration is `CONST-TOKEN-SCOPED-PER-JOB`'s short-lived, minimally-permissioned credential, not network policy.
- **Why it is a risk row and not a constraint**: the source design doc listed egress allowlisting as
  security "layer 4" while also saying v1 ships without it. **A constraint that ships unenforced is worse
  than an honest open risk** — it teaches readers that the constitution is aspirational, which corrodes
  every other entry in it. So it lives here, and `SECURITY.md` states it plainly under "what is NOT
  defended".
- **Why the verdict is scoped rather than blanket, which is the substance of the ratification**: the
  argument above justifies *not lying in the constitution*; it never justified leaving the operator with an
  instruction and no recipe, which is the state this row was actually in for a year. Ratifying the risk and
  shipping the recipe are the same decision, and either alone is the dishonest half: a documented control
  nobody enabled is still an accepted risk, and an accepted risk nobody can act on is a disclosure with a
  dead end at the end of it.
- **Corroboration, external**: independent review of v1.0.0 asked for "some secrets injecting egress proxy
  added to the setup" unprompted, from the README alone, arriving at this row's close condition in almost
  its own words. Note where it points: a *secrets-injecting* proxy is `OQ-011`'s TLS-terminating mechanism,
  not this row's allowlist, and the two must not be conflated when the graduation is designed.
- **What the recipe changes, and what it deliberately does not**: it is an operator control, applied around
  the container on the host. The job argv is untouched, so `INT-CONTAINER-RUNTIME-CONTRACT`'s pinned flag
  list is **UNCHANGED, checked**. Two findings from running it belong on this row because they change the
  shape of any future default: the runner's **provider call does not follow `HTTPS_PROXY`** (verified
  against the pinned pi in the shipped image, with `NODE_USE_ENV_PROXY=1` set and the proxy dead), so a
  proxy-only design cannot carry provider traffic and the provider needs a network-layer rule; and a
  **too-tight allowlist spends two job-count slots per job and refunds neither** (exit `1` is retryable,
  `attempts: 2`, and `releaseBudget` covers only `container-never-started`), which is why a shipped default
  must refuse pre-spend rather than fail mid-run.
- **Update (2026-08-25, issue #202) -- the first of those two findings is REFUTED, and the correction
  matters more than the finding did.** The observation was real: with `HTTPS_PROXY` at a dead port and
  `NODE_USE_ENV_PROXY=1` "set", a job reached the provider and returned its `401`. The **cause was not pi's
  client**. `@anthropic-ai/sdk` resolves `globalThis.fetch` at construction and pi-ai passes it no
  dispatcher, so the provider call follows whatever the process's global dispatcher is -- and the pinned
  image's Node 22.23.1 installs a proxy-aware one when that flag is set. Measured in that image: the same
  SDK client, built exactly as pi-ai builds it, follows a dead proxy to `ECONNREFUSED` **with** the flag and
  goes straight to DNS **without** it. What actually happened is two paragraphs above the trap
  `docs/sandbox.md` recorded: **the container env is a closed allowlist**, and the recipe's own line is
  `PI_FORWARD_ENV=HTTPS_PROXY,HTTP_PROXY,NO_PROXY` -- three names, not four. `NODE_USE_ENV_PROXY` was set on
  the host and never reached the runner. So a proxy **can** carry provider traffic, the provider needs no
  network-layer rule, and the shipped control is a pure hostname allowlist: the mechanism this row's close
  condition actually names. The second finding stands unchanged and is the reason the shipped control
  refuses pre-spend. **Update (2026-09-25, issue #427):** the refutation measured the SDK and `fetch` on their
  own, never after pi was loaded, and in the runner pi IS loaded: the pinned pi's npm `undici` 8.5.0 replaces the
  flag's dispatcher on load, so the provider call went direct after all (measured in the job image: `401`
  through the proxy before the import, `ENOTFOUND` after it). The original observation was therefore right
  about the outcome, and its cause was a third one, which neither this row nor #202 named. Whether the pin of
  that day already did this was not re-measured. The design conclusion stands (a proxy carries the provider
  call), because the runner now restores the proxy itself. `docs/sandbox.md`'s egress section is replaced by `docs/egress.md`, which carries the
  correction and the measurements.
- **What would close it**: an allowlist proxy (`api.anthropic.com`, `github.com`,
  `registry.npmjs.org`) on a dedicated Docker network. At that point it graduates to a `CONST-`. Owned by
  **issue #202**, whose mechanism has landed (`REQ-EGRESS-ALLOWLIST`, `INT-EGRESS-POLICY-CONTRACT`,
  `DES-EGRESS-DENY-ON-A-DEDICATED-NETWORK`) and is **off by default**; the row closes with the release that
  makes it the default, not with the one that builds it.
- **What would REOPEN it**: a documented exfiltration that the recipe would have stopped and the credential
  bound did not; the recipe going stale against the image (a new client in the container, or a provider that
  stops resolving to a stable address); or the graduation landing, at which point this row closes rather
  than reopens.

## OQ-005 — pi's `modelRuntime` migration: NOT in the pin; lands when we bump

- **Re-checked at pi 1.12.0 (2026-12-25, #1363)**: reviewed 1.12.0 and its published artifacts. The SDK's options, model
  wiring, eight built-in tool names and exclusion grammar are UNCHANGED, checked. No catalog host was added or removed
  (`pi-derived.mjs`), and no provider key candidate changed. The catalog drops 23 models, twelve of them Bedrock names without
  a region, and adds others; a removed one is refused before spend wherever it is named (`docs/upgrading.md`). Of the sign-in
  files on the owner host the Google AI Ultra protocol alone changed: a pasted address is read by its callback file.

- **Re-checked at pi 1.11.0 (2026-12-22, #1563)**: reviewed 1.11.0 and its published artifacts. The SDK's options (one
  doc comment moved), model wiring, eight built-in tool names and exclusion grammar are UNCHANGED, checked. No catalog
  host was added or removed (`pi-derived.mjs`), and no provider key candidate changed. The catalog drops 63 models and
  adds others; a removed one is refused before spend wherever it is named (`docs/upgrading.md`). The renderer changes
  only a memo's size. The overlay `models.json` gains typed image and decision entries and their override maps, which
  the worker's mirror reads as pi does (`REQ-MODEL-POLICY`); pi's file tools take a path as written, which the write
  guard and the skills note follow.

- **Re-checked at pi 1.10.0 (2026-12-12, #1403)**: reviewed both 1.9.1 and 1.10.0 and their published artifacts.
  The SDK's model/runtime wiring, eight built-in tool names and exclusion grammar are UNCHANGED, checked. No catalog
  host or provider key candidate changed. Astra uses the existing OpenAI Responses and ChatGPT paths, whose output
  limits and tiered prices the cost guard already bounds. The terminal width logic retains its cluster widths and
  cuts while sharing faster segmentation, verified by the exhaustive renderer sweeps. MCP's pending namespaces and
  extracted process-group exit hook are covered under `DES-MCP-TARGETED-LIFECYCLE`. The Radius startup intro is
  disabled in this artifact and pinned disabled by a contract test.

- **Status**: **CLOSED (landed at 0.99.1, issue #509)**
- **Closed (2026-09-30)**: The migration shipped between 0.80.7 and 0.99.1 (AuthStorage left the exports
  at 0.80.8; ModelRuntime.create replaces ModelRegistry.create). The runner migrated in issue #509;
  image/runner/test/pinned-api.test.mjs now pins the ModelRuntime shape instead of the absence. The Action
  on bump below was carried out against the 0.99.1 tarball: `model` is still a `Model`, obtained from
  `modelRuntime.getModel`; `authStorage` and `modelRegistry` are gone from the option set, not deprecated;
  `excludeTools` survives as `string[]`, `allToolNames` is now EIGHT (`powershell` joined, and
  `EXCLUDABLE_TOOL_NAMES` restates the eight), and pi still ignores an unknown exclusion name silently. The
  rest of this row is kept as the record of the question while it was open.
- **Re-checked at the pi 1.0.3 bump (2026-10-05, issue #587)**: the Action on bump below was carried out against the
  1.0.3 tarball. The option set is unchanged, `excludeTools` is still `string[]`, `allToolNames` is still the eight,
  and an unknown exclusion name is still ignored silently. A resumed transcript now restores its tool loadout as
  PENDING tools, filtered by the same allow and exclude check, so an excluded tool stays excluded on a resume
  (`loader.test.mjs` pins it on a real session). The checklist grew with this bump, because pi 1.0.1 dropped the
  shrinkwrap that used to lock its own sibling packages:
  - every pi package is held to the runner's pin in the root `overrides` and in `package-lock.json`
    (`.github/scripts/pi-pin-check.mjs`);
  - no path names pi's copy of a package by its place in the tree: `piOwnPackageDir` follows pi-coding-agent's
    own lookup;
  - the copies that only a version literal used to force a review of are pinned by the content hash of the pi file
    each came from (models.json's schema and composer, pi-ai's `models.js`, pi-tui's `utils.js`), so an unchanged
    file stays green and a changed one goes red with its name;
  - a new model field that feeds the request's sampling parameters, or a new caller of the Azure deployment
    resolver, fails `pinned-api.test.mjs` by name.
- **Re-checked at the pi 1.0.4 bump (2026-10-06, issue #587, pull request #594)**: the Action on bump below was
  carried out against the 1.0.4 tarball. The option set is unchanged, `excludeTools` is still `string[]` and
  `allToolNames` is still the eight. What moved is how pi reads the list: each entry is now an exact name or a `*`
  pattern (`createToolNameMatcher`). An exact name matches as before, and an unknown one still matches nothing,
  silently, so the validation still stands. A pattern is not a built-in name, so the loader and the runner refuse
  it like a misspelling. `tools` (which the runner never passes) now keeps MCP tools unless an entry starts with
  `mcp__`; a job loads no built-in extension, so it has no MCP tools either way.
- **Re-checked at the pi 1.1.0 bump (2026-10-08, pull request #604)**: the Action on bump below was carried out
  against the 1.1.0 tarball. `excludeTools` is still `string[]` and `allToolNames` is still the eight. What moved is
  `tools`: a list made only of `+name` and `-name` entries now changes the default selection instead of replacing
  it. The runner never passes `tools`, and a trigger's `excludeTools` entry still has to be one of the eight names,
  so neither form reaches a job.
- **Re-checked at the pi 1.2.0 bump (2026-10-13, pull request #633)**: the Action on bump below was carried out
  against the 1.2.0 tarball. `sdk.d.ts`, `allToolNames` and the exclusion matcher are byte-identical to 1.1.0's, so
  nothing moved.
- **From the automated bump on (issue #587)**: the Action on bump below is the review checklist in the body of every
  pull request `.github/workflows/pi-bump.yml` opens, so it is read at the moment it applies rather than remembered.
- **Not a question — a scheduled landmine.** pi's changelog carries the breaking change under
  `[Unreleased]`: `authStorage` and `modelRegistry` *replaced* by an async `modelRuntime`.
  `createAgentSession`'s option set changes with it. **It has not shipped.** At `0.80.7` the wiring is
  `AuthStorage.create(authPath)` + `ModelRegistry.create(authStorage, modelsPath)`, both synchronous,
  and `modelRegistry.find(provider, modelId)` is the lookup. The runner is written against **that**.
- **Retracted (2026-07-16)**: an earlier revision of this row asserted `modelRuntime` was "already
  present at the pin" and concluded **"the changelog is not a reliable signal"**. Both were wrong, and
  the second was wrong in a way worth keeping on the record. The claim came from reading
  `sdk.ts` at `5e336cf` — which is **HEAD, not the 0.80.7 release**. `ModelRuntime` does not exist in
  the published `0.80.7` at all: there is no `model-runtime` module in its `dist/`, and `dist/index.js`
  does not export the symbol. **The changelog said `[Unreleased]` and meant it.** The runner was then
  written against `modelRuntime`, the image built cleanly, and every job would have died on a missing
  export — caught only when CI actually ran a container.
  The lesson is not about this row; it is the evidence convention itself, now amended in
  `constitution.md`: **a sha is not a version, and verifying a moving branch does not verify a pinned
  artifact.** Reading source remains right. Reading the *wrong* source carefully is still wrong.
- **Why it cannot be a test**: `REQ-UPSTREAM-CONTRACT-TESTS` gates *our* assumptions against a *pinned*
  version and will fire the moment the pin moves — `pinned-api.test.mjs` asserts `ModelRuntime` is
  **absent**, so the migration shipping is a test failure with a message rather than a discovery. But
  you cannot test for a change that has not shipped. This row is what a human reads before a bump.
- **Action on bump**: re-verify `dist/core/sdk.d.ts` **in the new tarball** — not on `main` — before
  moving the pin. Specifically: whether `model` is still a `Model<any>`, how it is now obtained, and
  whether `authStorage`/`modelRegistry` are gone or merely deprecated. Since issue #291 the option set
  carries a second load-bearing surface: `excludeTools` is passed by the runner and validated against
  the built-in tool set in three places, so also re-verify in the new tarball that the option survives
  with its `string[]` type, that `core/tools`' `allToolNames` is still the seven the hand-written
  `EXCLUDABLE_TOOL_NAMES` restates, and that pi still IGNORES unknown exclusion names silently (that
  fact is why the validation exists; if a bump makes pi throw on them, the belt-and-braces split is
  re-argued, not merely re-pinned). The bolts that fire: `image/runner/test/pinned-api.test.mjs`'s
  sdk.d.ts pins and `worker/test/exclude-tools.pinned.test.mjs`.
- **Evidence (pinned artifact — authoritative)**: `npm @earendil-works/pi-coding-agent@0.80.7 →
  dist/core/sdk.d.ts` — `authStorage?: AuthStorage`, `modelRegistry?: ModelRegistry`, **no
  `modelRuntime`**; no `dist/**/model-runtime*` exists; `dist/index.js` exports `AuthStorage` and
  `ModelRegistry` as values and not `ModelRuntime`
- **Evidence (HEAD — the incoming change, not the current one)**:
  `earendil-works/pi @ 5e336cf → CHANGELOG.md:5-10` (`[Unreleased]`) · `→ sdk.ts:33-80`
  (`modelRuntime?: ModelRuntime` present **on main only**) · `→ sdk.ts:171` (async `ModelRuntime.create`)

## OQ-006 — Which GitHub auth mechanism is the default, and when is an App required?

- **Status**: **CLOSED — default `gh` / fine-grained PAT for single-owner; App for multi-tenant**
- **Answer**: The default `GITHUB_AUTH_SOURCE` is `gh` (or a repo-scoped, short-expiry fine-grained PAT)
  for a single-owner deployment. The GitHub App path is optional, strictly stronger on the token axis
  (true per-repo scoping, shorter expiry), and **mandatory for multi-tenant** deployments — a
  fine-grained PAT is per-account and cannot isolate mutually-distrusting owners. A broad or long-lived
  classic PAT is non-conformant either way. This is the property set `CONST-TOKEN-SCOPED-PER-JOB`
  enumerates; the App is no longer a hard prerequisite for running GitHub jobs.
- **Why it was an open question**: the original design assumed a GitHub App was mandatory. Research
  found no GitHub requirement forcing an App for a single-owner tool, and `@octokit/auth-app` shipped
  declared-but-unused — so the mechanism was undecided in practice while the docs implied App-only.
- **What closed it**: this plan (the pluggable `makeGitHubAuth(pat|gh|app)` resolver) plus the E1
  amendment of `CONST-TOKEN-SCOPED-PER-JOB` from App-mandatory/one-hour to mechanism-neutral required
  properties. Recorded here so the decision is durable and greppable rather than buried in a closed PR.
- **Related risk**: `OQ-004` (unrestricted egress) is the reason the credential mechanism matters — the
  token's short expiry, not network policy, is the exfiltration bound, so the mechanism must keep that
  expiry short and the scope narrow. `OQ-004` remains **ACCEPTED RISK** (unchanged by this entry).

## OQ-007 — Run-history, sandbox and session retention: RESOLVED (a daily sweep; `PI_SWEEP_INTERVAL_HOURS=0` restores boot-only)

**Issue #924 follow-up:** retention deletion now yields through asynchronous recursive removal of committed
tombstones, and consumers have supervised terminal failure plus independent health observations. The original
59-second sweep does not establish a 59-second uninterrupted stall; a controlled minute-long pause recovered
on the pinned queue libraries. Synchronous metadata I/O can still block on a failing filesystem, and the exact
incident cause remains unproven. See `DES-CONSUMER-LIVENESS` and its recorded experiment.

- **Status**: **RESOLVED 2026-09-07 — a timer-driven sweep, and WIDENED from one store to three.**
  Warranted, at a default cadence of 24 hours, for the supported deployment shape: a service unit that
  restarts only on failure (`deploy/worker.service`).
- **Why the answer is widened rather than answered as asked, which is the substance of this closure**:
  the row was scoped to `logs/<jobId>.{json,log}` because that was the only sweep that existed when it
  was written. Two more shipped afterwards — the retained sandbox directories
  (`REQ-RESURRECTABLE-SANDBOX`) and the session store (`REQ-RESUMABLE-SESSION`) — and **each was given a
  boot sweep on this row's own reasoning without this row being updated**. Answering only the logs half
  would have left two stores holding the identical unanswered question with no register entry naming
  them. The three are one question because they have one cause: a process that sweeps at boot and never
  restarts.
- **Question**: should the host-side retention stores be pruned by a periodic, timer-driven sweep, and
  if so at what cadence?
- **Why it mattered**: retention was a **boot-time** age sweep only, three times over — `makeLogReaper`
  (`PI_LOG_RETENTION_DAYS`, `0` = keep forever), `makeSandboxReaper` (`PI_SANDBOX_RETENTION_HOURS`, `0` =
  OFF) and `sessionStore.reapSessions` (`PI_SESSIONS_TTL_DAYS`, `0` = keep forever). The supported
  deployment restarts only on failure, so the HEALTHY worker was exactly the one that never swept.
  Thirty days of uptime held thirty days of growth, and the three windows an operator configured
  described nothing.
- **Resolution**: one daily `.unref()`'d interval, armed at the end of boot, running the three reaper
  closures boot already built. `PI_SWEEP_INTERVAL_HOURS` (default 24, refused above 168) sets the
  cadence. **`0` restores boot-only and is byte-identical to every version before this one: the sweep
  object is not CONSTRUCTED at all, so no timer, no closer and no second call to any reaper is
  reachable** — proven by a test asserting zero constructions, not by counting effects. The tick reuses
  the closures rather than rebuilding them, so one configuration read serves boot and every sweep after
  it and the two cannot drift. Each store is swept in its own `try`, reusing the existing
  `log_reaper_skipped` / `sandbox_reaper_skipped` / `session_reaper_skipped` names so one grep covers
  boot and every tick, and a fault is one log line rather than a crash. (Both amendments below narrow
  those three to FAULTS and give each sweep's per-entry verdicts their own names.) The timer is registered in
  `extraClosers` beside the queues, the registry and the three watches, because
  `DES-WATCHERS-CLOSE-WITH-THE-WORKER` established that **unref'd is not cleaned up** and this handle
  owns deletion work (recursive removal is asynchronous since #924).
- **AMENDED (issue #337, 2026-09-21), and it is the one-grep property above that constrained the naming.**
  The sandbox reaper now sweeps a second kind of object, the session network of a run whose retained
  directory is gone, and the obvious name for its per-network outcome would have been a
  `*_reaper_skipped`. It is not: a per-network verdict is `reaped_sandbox_network` or
  `sandbox_network_not_reaped`, and only the sweep's own FAULT keeps `sandbox_reaper_skipped`. The
  distinction is exactly what this row's grep needs. `sandbox_reaper_skipped` means something this pass could
  not establish, which is the line an operator greps for across boot and every tick; it is the name the
  per-entry catch already wears, so it has never meant the whole pass failed. A network that stayed behind
  is not that: it is a verdict from a look that succeeded, and letting it wear the fault's name would put an
  everyday outcome into the grep an operator reads as trouble. The sweep is also the last thing
  `reapSandboxes` does, inside its own `try`, so it can never abort the directory pass.
- **AMENDED (issue #375, 2026-09-22), the same distinction on the session store.** The session reaper now
  `lstat`s each entry before it judges anything, so an entry that is not a real directory is left where it
  stands rather than resolved through, and its per-entry outcome is `session_not_reaped {key, reason}` on the
  `sandbox_network_not_reaped` pattern. `session_reaper_skipped` keeps only the fault. Worth stating because
  a shape MOVED between the two: a stray file in the store used to reach the per-entry catch as an ENOTDIR
  and appear in the fault grep on every single pass, which is the everyday outcome wearing the fault's name
  that this row exists to prevent. The one-grep property is unaffected: boot and every tick still share these
  names, and the fault name is still the one to grep for trouble.
- **AMENDED (issue #446, 2026-09-27), the property kept through a new mechanism.** The sandbox sweep now
  deletes through a tombstone (`INT-SANDBOX-CONTRACT`), which added new outcomes, and each was placed by this
  row's rule rather than by convenience. A rename that fails holds the run: `sandbox_reaper_skipped` with the token
  `rename-failed`, because the pass could not establish the removal. A tombstone whose delete fails:
  `sandbox_reaper_skipped` with `tombstone-stuck`, for the same reason, said when first seen and then once a day
  per tombstone, since every pass retries it and a line per tick would be the everyday noise this row keeps out of
  the fault grep. A leftover tombstone that IS removed is a verdict, `reaped_sandbox` with reason `tombstone`. A
  pin seen through the tombstone keeps the existing `manifest-changed`. Gate round 1 added four holds, each a
  `sandbox_reaper_skipped` for the same reason as the first two: `tombstone-pinned` (a tombstone holding a live pin,
  never deleted; said once a day while it cannot be restored), `tombstone-foreign` (a young tombstone of another live
  process, left for it, said once a day), `opened-during-pass` and `runtime-unanswered` (the run's runtime, asked again right before
  the rename, reports its sandbox open or does not answer). Boot and every tick share all of them, because the
  leftover sweep runs at the start of the same closure.
- **AMENDED (issue #978, 2026-11-21), the naming rule applied to a sweep that is NOT a fourth store.** The worker
  now removes the CPU-reserve helper containers an older worker left in `created` (`DES-HOST-BUDGET`), after a read
  that holds and again after each later one until a pass finishes. Its outcome is `cpu_reserve_leftovers_removed
  { venue, removed, failed, complete }`, a verdict said once when a pass finishes having matched something; a
  container the plain `rm` refused is a count in that verdict (`failed`), not a fault line, by the same distinction as
  `sandbox_network_not_reaped`. A pass cut short (a listing that failed, a step that timed out, an inspect that printed
  no row) is said on the same line, at most once per process, with `complete: false` and a `reason` token
  (`<list, inspect, image or rm>-<failure>`), because it is not the reserve's fault: the quota held, and only the
  leftovers wait. The reserve's own fault keeps its name, `cpu_reserve_fail_open`, with one new token,
  `cleanup-timeout` (the `rm -f` of the helper's fixed name timed out, so no helper ran). It takes no seat on this
  row's timer, checked against the reopen clause rather than assumed: it removes runtime objects, not a host-side
  store; it runs after a read that holds until one pass finishes, then never again in that process, not on a cadence;
  and nothing new can pile up behind it, because a fixed name bounds the helpers a slow daemon leaves at one per
  name.
- **AMENDED (issue #1021, 2026-11-22), the same verdict, said for what a pass left too.** A pass that finished used
  to end the removal for that process even when it had left fingerprints younger than ten minutes or ones its `rm`
  refused, and it said nothing when it removed nothing. Now the removal stops only after a complete pass with nothing
  young and nothing refused, and the verdict is `cpu_reserve_leftovers_removed { venue, listed, removed, failed,
  young, kept, complete }`, every count that pass's (`removed` was the process's total), with `reason` on a pass cut
  short. It is said for every pass that removed something, and once per process for each of a pass cut short, a pass
  whose `rm` was refused and a pass that left something young or that is no fingerprint (`kept`, the sign of a
  fingerprint that misses on a venue nobody measured, CORRECTED by issue #1040 below: only once the image it is
  judged against was read), because each of those can recur on every re-check and a line
  per re-check is the everyday noise this row keeps out of the grep. A refusal stays a count in the verdict, not a
  fault line, by the same distinction as before. Checked again against the reopen clause: it still removes runtime
  objects, not a host-side store, and still has no timer of its own; it rides the reserve's own re-check (ten minutes)
  only while something young or refused is left (CORRECTED by issue #1040: or a pass was cut short, which always kept
  it going), and on a host where an older worker still runs beside this one that
  is one bounded listing per re-check, accepted rather than given a seat on this row's timer.
- **AMENDED (issue #1040, 2026-11-22), the same verdict, for an image whose labels could not be read.** An image
  inspect that failed without a timeout, or answered no label map, counted every leftover on that image as `kept`,
  which does not keep the passes going, so one such answer ended the removal for the life of the process with the
  leftovers in place and one line that read as a fingerprint that misses. Such an image now cuts the pass short, said
  on the same line once per process as before, with `complete: false` and a `reason` of `image-<failure>` or the new
  token `image-unreadable` (which also covers a row with no image id, never put on an argv); the rows on it are in no
  count, so `kept` is only ever judged against labels that were read. Checked again against the reopen clause: still
  runtime objects, still no timer of its own; a pass cut short rides the reserve's re-check until a pass reads the
  image, which on a daemon whose image inspect keeps failing is one bounded listing per re-check, accepted for the
  same reason as a young leftover.
- **AMENDED (issue #1113, 2026-11-28), the same verdict, from a pass that never stops.** A doctor can leave its
  helper `created` at any time (on a daemon that takes minutes per `rm`, the create it was killed in lands after every
  rm it ran), and a worker whose passes had ended left such a helper until it restarted. The pass now runs after every
  read that holds, at the reserve's ten-minute re-check, for the life of the process. The verdict, its fields and its
  said-once rule are unchanged, so a quiet re-check says nothing. Checked again against the reopen clause: still
  runtime objects, not a host-side store, and still no timer of its own: it rides the reserve's re-check, now always,
  at one bounded listing per re-check where nothing looks like a helper, plus one container inspect and one image
  inspect per re-check while a `created` look-alike that is no fingerprint stays, the cost already accepted beside an
  older worker.
- **AMENDED (issue #978, 2026-11-21), a summary line placed by the same rule.** The sandbox sweep now runs in
  bounded passes, one lap of the listing per sweep (`INT-SANDBOX-CONTRACT`, `DES-RETENTION-SWEEPS-ON-A-TIMER`),
  and each pass that did anything says one `sandbox_reaper_pass { reaped, held, more, ms, restedMs, slowestCheckMs }`
  (since issue #1023 with `waitedForStartsMs` on a pass that waited for a starting job container, `askedAgain` on
  one that asked a run's runtime again after such a wait, and `busy: true` on one that met a job starting or
  running: three more readings on the same line, no new name).
  It is neither a fault nor a per-entry verdict: it is the pass's own evidence, so it wears neither
  `sandbox_reaper_skipped` (the fault grep, which it must not fill on every pass of a drain) nor a verdict's name,
  and `retention_sweep` is its sibling for the whole tick. A quiet pass says nothing. Every per-entry line is
  unchanged and still shared by boot, every tick and the follow-up passes, so the one grep still covers them all; a
  follow-up's own fault (a reap that throws) is that same `sandbox_reaper_skipped`, and its close giving up on a pass
  in flight is `sandbox_followup_drain_timeout`, the sibling of `retention_sweep_drain_timeout`. The cadence answer is
  unchanged: at `PI_SWEEP_INTERVAL_HOURS=0` the follow-ups still run, because they finish the BOOT sweep, and the
  periodic sweep is still never constructed.
- **What the cadence costs, stated rather than glossed**: the window becomes a **floor**, not a ceiling.
  A file is deleted on the first sweep AFTER its window closes, so the effective ceiling is
  `window + PI_SWEEP_INTERVAL_HOURS` — up to 48 hours for a sandbox at both defaults. That is a bound
  where there was none, and an operator who needs tighter sets the knob to `1`. **The sandbox sweep can
  also skip a tick entirely**: it asks docker which sandboxes are live before it sweeps and refuses to
  sweep blind (`INT-SANDBOX-CONTRACT`), so a docker outage costs one interval of overshoot. It is not a
  latch — the lookup is re-issued every tick and the reaper holds no state between calls.
- **What this does NOT cover**, and the boundary is deliberate: `logs/` and the sandbox root are still
  **not quota'd**. This bounds them by AGE, which is the only thing a window can bound. A byte ceiling
  is a different mechanism with a different failure mode (what do you delete when you are over?) and is
  not what this row asked.
- **Secondary note, carried forward unresolved**: `sanitizeJobId` collapses filesystem-illegal characters
  (the colons in a `repeat:<sched>:<millis>` scheduler id) to `_`, so two distinct job ids could in
  principle map to one filename. Considered vanishingly unlikely given the `gh-` / `local-` / `repeat:`
  id grammars; revisit with a hash suffix only if it is ever observed. Unchanged by this resolution.
- **What would REOPEN it**: a report of a store growing without bound on a worker with the sweep armed,
  which would mean a reaper's own filter is wrong rather than its cadence; a FOURTH host-side store
  shipping with a boot sweep and no seat on this timer, which is the failure this widening exists to
  prevent and which nothing mechanical catches; or a deployment shape where 24 hours of overshoot is
  unacceptable and `1` is not acceptable either, which would mean age is the wrong bound and the quota
  question is the one actually being asked.
- **Related**: `OQ-014` is **amended by this change**. Its "the age gate runs at OPEN as well as at
  boot" clause was load-bearing precisely because the boot half could never fire on a long-lived worker,
  and the open gate no longer carries `PI_SESSIONS_TTL_DAYS` alone. The residual it records is
  untouched: a sweep bounds how long a transcript survives, never who can name one.

## OQ-008 — Runtime trigger editing: RESOLVED (the file is the write target, applied live)

- **Status**: **RESOLVED**: the admin extension edits `triggers.json`, and both services reload it live, the
  receiver's poller included since issue #947 (see the correction below).
- **Question**: Should the admin extension edit triggers — add / edit-flow / delete a cron, label, comment,
  or pull_request trigger — and via what mechanism that survives a worker or receiver restart?
- **Why it mattered**: A Redis-side scheduler toggle is overwritten by the worker's boot reconcile
  (`REQ-CRON-SCHEDULED-JOBS`: startup removes schedulers absent from the triggers file), so a runtime edit
  that silently reverts at the next boot is worse than no edit at all. Two sources of truth — a live toggle
  and a file the boot reconcile trusts — is the failure mode.
- **Resolution**: **The file is the single write target, and the file is what reloads.** The extension's
  operator-typed CRUD dialogs (`ctx.ui` `select`/`input`/`confirm`) write `triggers.json` through
  `writeTriggers` — validated by the SHARED `parseTriggers` (fail-closed: an off-diagonal or malformed edit
  is never written) and atomic (tmp+rename, so a watcher never sees a half-written file). Both services then
  **live-reload the same file**: the worker watches it and re-`reconcile`s the cron schedulers (idempotent —
  add installs, delete prunes, edit re-upserts); the receiver watches it and hot-swaps `cfg.triggers`. A bad
  edit **keeps the running config** and logs a kept-old notice — a live service is never taken down by a
  malformed trigger file. Because the file is the one source and the reload re-reads it, the boot reconcile
  and the live edit can never diverge. Writes stay **operator-typed** — no LLM tool reaches `writeTriggers` —
  so `CONST-TRIGGER-AUTHOR-GATE` holds.
- **Amended 2026-08-28 (issue #231), not reversed.** Two sentences above have aged and one is now
  deliberately widened. *"The file is the single write target"* **holds and is strengthened**: the
  one-shot disarm writes the same file — no second store, no Redis flag the boot reconcile would fight,
  which is exactly the failure mode this entry exists to refuse. *"No LLM tool reaches `writeTriggers`"*
  was already superseded when the `dispatch_trigger_*` tools landed behind `confirmedWrite`'s dialog (the
  human keypress is the approval, so the principle held). *"Writes stay operator-typed"* is now
  **amended**: the WORKER is a second author, and its write authority is **monotonically disarming** — it
  may only add `on.disarmed` to an entry the operator armed `once: true`, verified against the item
  number the job actually matched; it can never create, delete, or reorder entries, and never touch
  `run`. So the property `CONST-TRIGGER-AUTHOR-GATE` actually needs — a human decision behind every
  ARMING — survives intact: no machine path can arm anything, and the machine's one verb makes a trigger
  fire less, never more. Both authors serialize through the one shared, locked writer
  (`DES-ONE-SHOT-DISARM-IN-THE-FILE`), moved into the worker package for the purpose.
- **Corrected 2026-11-21 (issue #947).** "Both services reload it live" was false for a deployment that takes GitHub
  by polling: `pi-dispatch-receiver poll` loaded the file once at start, so an edit reached the worker and not the
  poller. A label trigger added afterwards had its events dropped, an edited trigger was queued from the old copy and
  refused at pickup, and only a restart applied the file, which on an invalid edit exited 2 and left polling down
  (#970). That is the failure this entry exists to refuse, two sources of truth, with a process's memory as the second
  one. The poller now reads the file again at the top of each cycle and before it judges each event, swaps its rules
  in place when the text changed, and keeps the running rules on a bad edit with one `triggers_reload_invalid` line
  (`DES-GH-POLLING-TRANSPORT`), so the resolution holds for every reader of the file. It follows by reading, not by a
  watch, so what this entry says of the watches (a tmp+rename is never seen half written) is the writers' guarantee
  here; a write made in place and read half done is refused once and taken at the next read, and an event judged in
  between is judged on the last good copy, so a label event whose rule only the new text holds is dropped as
  `no-allowlisted-label` and not judged again.
- **Holds, 2026-12-09 (issue #1293), unchanged.** Managing the whole deployment from the browser
  (`DES-BROWSER-MANAGED-DEPLOYMENT`) moves no setting into Valkey. A host's `.env` and `settings.json` stay files that
  host's worker writes (`updateEnvFile`), as the triggers file stays the console's write target, and a change to them
  reaches a running service by the same reads and restarts as a change made on the host. The `pi-host-requests@<host>`
  queue carries only requests that expire in 2 minutes and that no boot reconcile reads, so each setting still has one
  source of truth, its file, and the failure this entry refuses (a live toggle and a file that disagree) has no new
  place to happen.
- **Holds, 2026-12-10 (issue #1293, PR 4), as built.** A host's `.env` and its settings.json are now also written on
  other hosts, each by that host's own worker when a person asks (`INT-HOST-REQUESTS` `env-set`, `env-unset`,
  `overlay-set`, `overlay-unset`), through the same writers a person on the host uses (`updateEnvFile`, `writeOverlay`),
  each re-checked against the file the plan read. The request expires in 2 minutes and carries one key's change, never a
  copy of the settings; no host publishes its values to Valkey. Each setting keeps one source of truth, its file.
- **Holds, 2026-12-10 (issue #1394), and why a named lock's line is allowed.** A trigger's locks are declared in the
  file (`run.locks`) and carried on the job, never toggled in Valkey, so this entry's file rule is untouched. What Valkey
  holds for a lock is a claim and a line (`INT-NAMED-LOCK-KEYS`). The claim is a container's, as a scope claim is, and
  the boot reaper owns it the same way (`DES-CONCURRENCY-3`, AMENDED). The line is NOT the Redis-held count this entry's
  amendment of 2026-08-30 refuses: it counts no container and grants no room. It orders the jobs that wait, by when each
  was made, which a count cannot say; a waiter not seen for a minute leaves it, so a stale entry costs one job's turn
  for at most a minute, and a lost line rebuilds itself as the jobs that wait ask again, each by its own age. Nothing
  reads it to decide whether a container runs except the head-of-line rule beside the claim, in the same Lua step.
- **Blocks**: Nothing. Shipped.

## OQ-009 — Chaining from a GitHub-job parent (and cross-folder chaining) is deferred

- **Status**: **OPEN**
- **Question**: Should a GitHub-job parent ever chain follow-up flows, and by what mechanism — given its
  task text is adversarial issue content (`CONST-ISSUE-TEXT-IS-DATA`)? And, as a related future slice,
  should an outbox request ever target a **different** folder than the parent's (cross-folder chaining),
  which would need its own guard stack (realpath + a containment allowlist)?
- **Why it matters**: This slice ships chaining as **same-folder-only, local-parent-only**:
  `DES-JOB-OUTBOX-CHAINING` creates no `/outbox` mount for a `kind:github` job, and the outbox `folder`
  field is forced to the parent's own folder. Both are deliberate deferrals already decided there and
  merely recorded here — this row is the register pointer, not a reconsideration of whether to drop them
  now. A GitHub parent that could nominate host folders would cross the webhook→local trust boundary — the
  same boundary the receiver's author-gate and the container hold — so it needs its own threat analysis and
  author-gate semantics for machine-initiated follow-ups before it can ship. Cross-folder chaining has the
  same shape: it reopens the arbitrary-host-path mount that forcing the child folder to the parent's own
  closes, and so wants the realpath + containment-allowlist guard stack in its own right.
- **How to answer**: Design the threat model and author-gate semantics for a machine-initiated
  GitHub-parent follow-up (who authorizes it, and how the adversarial task text stays DATA), plus the
  realpath + containment-allowlist guard for a cross-folder target; or ratify GitHub-parent and
  cross-folder chaining as permanently out of scope.
- **Blocks**: Nothing this slice — same-folder, local-parent-only chaining ships now.

## OQ-010 — Does pinned pi (0.80.7) emit per-turn token usage on the subscribe stream?

- **Status**: **CLOSED — YES: per-turn token usage rides `event.message.usage` on the `subscribe()` bus**
- **Answer**: Yes. `session.subscribe()` delivers the full `AgentEvent` union, and `turn_end` (plus
  `message_start`/`message_update`/`message_end` and `agent_end`) carries `message: AgentMessage`. An
  assistant message's `usage: Usage` field is **required** (non-optional) and holds `input`, `output`,
  `cacheRead`, `cacheWrite`, `cacheWrite1h?`, `reasoning?`, `totalTokens`, and a `cost` breakdown. Read it
  as `event.message.usage` when `event.type === "turn_end"` and `event.message.role === "assistant"`. The
  one caveat: usage is **nested inside the message payload, not a top-level event field** — the bare
  `turn_start` on this bus still carries nothing (that is why `REQ-RUNNER-TURN-BUDGET` counts turns
  itself). The cumulative, as-billed session total is separately available via `session.getSessionStats()`.
- **Scope correction (2026-07-28)**: the answer above is **true and root-session-scoped**, and the second
  half was never said. `session.subscribe()` delivers the events of **that session instance and no other**:
  `_eventListeners` is an array on the instance, `Agent.listeners` a `Set` on the instance,
  `CreateAgentSessionOptions` carries no parent/shared-bus option, and **no event carries a `sessionId`**.
  So "pi emits per-turn token usage on the subscribe stream" answers *"can we meter a session?"* and not
  *"can we meter a job?"* — a subagent session an extension spawns through `createAgentSession` emits
  nothing on the parent's bus, and a 16-wide fanout registers there as roughly **one** turn. Everything
  built on this row is unaffected in shape and was understating spend precisely on the most expensive jobs.
  Issue #58 moves the accounting to pi-ai's module-level api-provider registry — the one choke point every
  in-process session shares — (moved again at the 0.99.1 pin, issue #509, to ModelRuntime.prototype: the
  registry is no longer on a session's path) and keeps this bus sum as the fallback
  (`REQ-TOKEN-ACCOUNTING-AND-CAPS`, `DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY`). The row is corrected in
  place rather than deleted, because the *question it asked* was answered correctly and the gap was in the
  question's reach, not in its answer — and a register that quietly widens a past answer teaches the next
  reader to trust its scope more than it deserves. The same correction bounds `REQ-RUNNER-TURN-BUDGET`,
  whose counter reads the same per-instance bus and is now explicitly scoped to root-session turns.
- **Why it mattered**: this gated the entire hypothetical token-cap chain (usage capture → per-job token
  budget → daily token counter → per-job token totals in run history). No usage on the stream = no token
  cap at all. pi-dispatch bounds **jobs** (`CONST-BUDGET-BEFORE-TOKENS`) and **turns**
  (`REQ-RUNNER-TURN-BUDGET`) but never tokens; the only $ ceiling today is provider-side
  (`CONST-TOKEN-SCOPED-PER-JOB`, the broad-key exception). This answer removes the blocker.
  **No longer only provider-side (issue #501, final wording 2026-10-03).** The provider's own limit is one of four
  dollar ceilings, all in place. First, a per-job cost cap (`maxCostUsd`, `PI_MAX_COST_MICROS`, narrowed per
  trigger by `run.maxCostUsd`), enforced by the runner BEFORE each provider call against a worst-case bound of that
  call, so it is not a lagging control (`REQ-TOKEN-ACCOUNTING-AND-CAPS` (d)); the bound includes a generic
  long-context tier above 200,000 input tokens on the `anthropic-messages` and `bedrock-converse-stream` apis for
  a rate table that has none, and a call priced at it is counted (`longContext`) and settles at the floor. Second,
  deployment dollar windows (`dailyCostUsd`, `weeklyCostUsd`, `monthlyCostUsd`) that reserve that cap before the
  container and settle after it, to the metered cost when it is fully known and at the floor when it is not
  (`REQ-SPEND-CAPS-MULTI-WINDOW`, `DES-DOLLAR-RESERVE-AND-SETTLE`). Third, the same windows per repo or folder and
  per model (`scoped-limits.json` version 2, `REQ-SCOPED-LIMITS`), in the same reservation. Fourth, the provider's
  own limit. The operator sees them in the panel and the tools (`REQ-ADMIN-VIA-PI-EXTENSION`), with each window's
  counter beside what the run records say settled, and `docs/costs.md` states their limits. What makes a dollar
  ceiling proactive where a token cap could not be is the bound: the per-job cap is checked against what the next
  call could cost, not what earlier calls did, so the reservation bounds what the runner meters (the gaps are
  named in `DES-DOLLAR-RESERVE-AND-SETTLE`) and the windows can be check-before like the job count. Spend the runner's meter cannot see stays outside every one of them (`OQ-011`, issue #500).
  The lagging constraint below still describes the TOKEN caps, which are unchanged.
- **Design constraint (recorded)**: a token cap is structurally a **lagging** control — a job's token
  cost is known only *after* a turn runs, unlike a job *count*, which is knowable *before* and is exactly
  what makes `CONST-BUDGET-BEFORE-TOKENS` a proactive check. So even with usage data: a **daily** token
  cap can only stop the *next* job, and a **per-job** token budget can abort mid-run but only once earlier
  turns' tokens are already spent. `maxTurns` (`REQ-RUNNER-TURN-BUDGET`) therefore remains the one
  **proactive** per-job token lever; usage-exists does not by itself yield a before-the-spend token cap.
- **What closed it**: spike #21, verified against the pinned npm artifact (per the evidence convention in
  `constitution.md` — a sha is not a version; cf. `OQ-005`). Recorded here so the answer is durable and
  greppable rather than dying with the closed issue.
- **Unblocks**: the follow-up (#25), now **landed** as `REQ-TOKEN-ACCOUNTING-AND-CAPS` — per-job token/cost
  accounting in the run record + admin views, an optional in-run per-job token budget, and an optional daily
  token counter (check-after). The capture hook this OQ pointed at (`captureTerminal`,
  `image/runner/src/outcome.mjs`, reading `event.message` on `turn_end`) is now joined by a synchronous
  `attachTokenBudget` meter that sums `event.message.usage`; the lagging-control constraint recorded above is
  what shapes that REQ's check-after daily cap.
- **Evidence (pinned artifact — authoritative)**: `npm @earendil-works/pi-coding-agent@0.80.7 →
  dist/core/agent-session.d.ts:255` (`subscribe(listener)`), `:84` (`AgentSessionEventListener`), `:40-82`
  (`AgentSessionEvent` is the `AgentEvent` union plus session-only events) · `npm
  @earendil-works/pi-agent-core@0.80.7 → dist/types.d.ts:362-400` (`AgentEvent`; `turn_end` at `:370-372`
  carries `message: AgentMessage`) · `npm @earendil-works/pi-ai@0.80.7 → dist/types.d.ts:288` (`usage:
  Usage` required on `AssistantMessage`), `:251-272` (`Usage` shape) · runtime-confirmed `npm
  @earendil-works/pi-agent-core@0.80.7 → dist/agent-loop.js:108,130` (emits `turn_end` with the finalized
  message untouched). All three packages resolve to `0.80.7` under the lockfile.

## OQ-011 — A package that spawns a `pi` SUBPROCESS is unmetered

- **Status**: **RESOLVED 2026-10-03 (issue #500)** for the cooperative path: a `pi` child process is metered. What
  is left is narrower, named below, and stays an accepted risk that *wants explicit ratification*. The heading
  keeps its old wording so links to it still work; it is no longer true of a pi child that keeps the job's
  environment.
- **Decision (issue #500, parts A to F)**: subprocess metering through the child's own pi, not through the
  network. Each piece is in `DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY`:
  - **a preload.** The runner puts `--import=<child-preload.mjs>` in `NODE_OPTIONS` and a job-local ledger
    directory in `PI_DISPATCH_CHILD_LEDGER`, so every Node child inherits both. In a pi CLI child the preload puts
    `-e <child meter>` first in its arguments; in a child that runs pi as a library a resolve hook wraps pi's
    `ModelRuntime` module;
  - **a child meter.** Inside the child it installs the runner's own meter on the child's own `ModelRuntime`, with
    the job's model list and cost cap, and writes a ledger file before every call and after it;
  - **ledgers.** One file per child, written whole by rename, folded by rules that make a deleted, shrunk, forged or
    unreadable file count as unmetered;
  - **the parent's fold.** Every second and at teardown the runner folds the ledgers into its own totals (the exit
    line's `childTotal`, `childProcesses`, `unmeteredChildren`, and the per-model rows), writes `SPENT` and `STOP`,
    and stops the job on parent plus children past a token cap, a cost cap or the model list;
  - **the detector.** On Linux it scans `/proc` for pi processes that report through no ledger. Such a child is
    counted in `unmeteredChildren`: under a dollar cap it stops the job `cost-cap`, else under a token cap
    `token_budget`, else under a list `model-not-allowed`; an uncapped job records a floor only;
  - **the nested runner.** pi's stock subagent example spawns the runner itself (M1 below). That child now runs as
    the pi CLI it was spawned to be, metered, and never runs the job again;
  - **the worker and the panel** (part F). The worker keeps the three keys in the run record, and a non-zero or
    absent `unmeteredChildren` settles a dollar window at the floor (`DES-DOLLAR-RESERVE-AND-SETTLE`). The cost
    views show such a run as a floor (`REQ-COST-ANALYTICS`).
- **What stays an accepted risk** (each named in `DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY`): the ledger is
  cooperative accounting, not a boundary. The agent holds the provider key and shares the runner's uid. These are
  not counted: a pi CLI child whose spawner scrubs the environment and also leaves no marker in its command line
  (pi started through `node -e` or a copy of the package, with its title kept from changing); a child that runs pi
  as a LIBRARY whose spawner clears `NODE_OPTIONS` (its command line never names pi, so clearing the environment
  alone hides it); a renamed copy of pi; a meterless child that ends before either `starting` grace (under 3 s of
  CPU and 60 s) and before teardown; a client that is not pi; a direct API call; and a forged small ledger kept
  rewritten. Children may
  overshoot a cap by up to a tick of headroom each, charged in full. The detector reads `/proc`, so off Linux there
  is none. Children do not see the overlay `models.json` (#503).
- **AMENDED 2026-12-26 (#1311, `DES-MODEL-RELAY`): narrower where a job's key goes through the host's model relay.** Such a job holds no provider key, so
  each case above has to call through the relay to spend, and is counted there: calls and their cost, and those that pi did not make. In `enforce` the relay
  also refuses a call that could pass the job's cost cap, and a model outside its list in either mode. A forged ledger changes the meter's count and not the relay's, and the record shows both.
  What stays as it was: a job on a subscription, on a provider the relay does not serve, on the project's or the machine's opt-out, or on a host without a relay.
- **Why this row was a risk and not a constraint** (kept, and narrowed): no hook in the runner's own process can
  meter a child. That stays true. The correction below is that a hook in the CHILD can, because the child is the
  same pinned pi in the same container and inherits an environment the runner controls.
- **What detection ships** (corrected 2026-10-03, issue #500 part E: this bullet described the diagnostic sampler,
  which the runner no longer uses). The runner's children hook folds every pi child's ledger into the job's totals
  and, on Linux, scans `/proc` for pi processes that report through no ledger. Such a child is counted in
  `unmeteredChildren` and, under any policy, STOPS the job (`cost-cap`, else `token_budget`, else
  `model-not-allowed`): detection can now fail a job, by design. The teardown line carries `distinct`, `peak` and
  `unmetered`.
- **What would close the rest**: a container-level egress proxy that **terminates TLS** and accounts provider
  traffic per container rather than per process. Issue #500 did not build it: it would count the non-pi client and
  the direct API call, which the ledger cannot, at the price of provider plaintext in a host process. Reading usage off a subprocess needs to read its HTTP, and
  reading its HTTP needs TLS termination; there is no cheaper version of this for **accounting**. Worth
  adding, because it is the strongest argument for the eventual mechanism and nobody had written it down: a
  header cannot be injected into a `CONNECT` tunnel without terminating it either, so the secrets-injecting
  proxy that would take the provider key **out** of the container entirely is necessarily the same one.
- **AMENDED 2026-10-18 (issue #680): the mechanism the bullet above names is now ADMITTED, for one kind of venue,
  and it is the custody half that moves, not the accounting half.** `CONST-VENUE-EGRESS-LAYER` lets a venue replace
  the worker's own egress control with a layer of its own that terminates TLS and holds the job's credentials, on
  four conditions: the venue's table entry declares it (the planned `credentialCustody: container | layer`, #683);
  the policy is a document the worker generates per job from the same allowlist, `model-endpoints` and forge hosts,
  hands to the venue and can read back; the layer runs on a host this deployment owns; and a job never starts
  against a layer that cannot serve it, refused before spend. The first such venue is `openshell` (NVIDIA OpenShell
  v0.1.4, `DES-OPENSHELL-VENUE`), whose supervisor swaps credential placeholders for the real values at the endpoints
  a provider profile names. On such a venue the provider key **never enters the container**: the agent holds a
  placeholder, so the premise of "What stays an accepted risk" above ("The agent holds the provider key") is false
  there, and a direct API call made with what the agent holds reaches the provider only through the layer. That is
  the admission, not a shipped fact: the backend is #683, the policy layer #684, and nothing of it runs today.
  **The accounting half stays OPEN.** Holding the key is not counting what is spent with it: the layer as admitted
  injects and does not account, so the non-pi client and the direct call are still uncounted by anything this repo
  reads. The route is now concrete rather than hypothetical: per-sandbox accounting of provider traffic in the
  supervisor, which already sees the plaintext, read back by the worker into the run record beside the ledger's
  totals. It is a follow-up, not promised by #680, #683 or #684, and it would close this row on that venue only.
  The supervisor's own compromise, which is the price of that plaintext, is `OQ-047`'s. **The status stays RESOLVED
  for the cooperative path** and the residual still wants explicit ratification: on Docker and Podman nothing in
  this bullet applies, the agent holds the key exactly as above, and the squid allowlist accounts for nothing.
- **AMENDED 2026-10-19 (#684 part 2): the custody half SHIPS on `openshell`.** The venue is blessable, and a job there
  holds its provider key only as a placeholder: the key is in the job's OpenShell provider and is swapped in by the
  supervisor only toward a host the job's policy admits (`DES-OPENSHELL-VENUE`, "Credentials and git push"). So on
  that venue a non-pi client or a direct call reaches the provider only through the layer and only to an admitted
  host. **The accounting half stays OPEN**, exactly as the bullet above says: nothing counts that traffic yet. The
  status stays RESOLVED for the cooperative path; Docker and Podman UNCHANGED.
- **Corrected (2026-08-25, issue #202) — this row used to claim TLS termination was "the same mechanism
  `OQ-004` names", and it never was.** `OQ-004`'s close condition was a **hostname allowlist** proxy;
  `docs/sandbox.md` said in terms that such a proxy *never* terminates TLS; and `OQ-004` itself warned that
  the two "must not be conflated when the graduation is designed". The claim entered this register in
  #199's own pass, whose revision row records the coupling standing "byte-unchanged" while the sibling row
  three lines up was being rewritten around it. So the **closes-with-`OQ-004`** coupling is struck.
- **What the graduation actually changed for this row: nothing, on the accounting axis.** A subprocess `pi`
  spends against the **provider host**, which is on the allowlist by necessity because every job needs it,
  so the allowlist cannot bound whether it spends, how much, or record that it did. (Superseded 2026-10-03:
  this sentence said the child-process sampler was the only detection. Issue #500 replaced it with the child
  ledgers and the `/proc` detector, above.)
  What it **did** change is the cost of closing this row: with the network and the proxy shipped, the
  terminating variant is a mode change on components that already exist rather than new plumbing. So this
  closes **on top of** `OQ-004`'s mechanism rather than with it.
- **Corrected (2026-10-03, issue #500), three sentences this row carried, each refuted by a measurement below.**
  (1) "pi's own SDK example spawns a `pi` subprocess": in a job it spawns the runner itself (M1). (2) "no
  in-process hook can close it, in any language": true of the runner's process, false of the child's. A
  `NODE_OPTIONS` preload runs in every Node child that keeps the inherited environment, and an extension injected
  with `-e` runs inside a pi CLI child and reaches that child's own `ModelRuntime` (M3). (3) The sampler's counts
  were never logged.
- **Measured at the pi 0.99.1 pin (2026-10-03, issue #500, part 1), zero spend.** Docker Desktop 27.4 with the
  worker's isolation flags and a job image built at e07a5d38, a macOS host, and rootless podman 4.9.3 on a lab VM.
  Every provider call went to a local fake. The decision they fed is at the top of this row.
  - **M1, the stock subagent example in a job.** It runs `process.execPath` with `process.argv[1]`, which in a job
    is `runner-node /app/image/runner/run-job.mjs`, with the inherited environment and `stdio: ["ignore", "pipe",
    "pipe"]`. The child is a second runner. It ignores its argv and ran the whole job prompt again through the
    provider. Its stdin was `/dev/null`, so the exit-key drain returned at once and did not hang. Its stdout is the
    example's pipe, so the example reported "(no output)". The parent's exit line counted 3 calls; the nested
    runner's call and a pi CLI child's call were not on it. Since issue #500 part D the nested runner no longer
    re-runs the job: it runs as the pi CLI it was spawned to be, metered into the job runner's ledger directory, and
    exits 2 when that directory is missing (`DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY`, the nested runner).
  - **M2, pi-subagents 0.73.1.** As staged in a job, both modes fail before any child spend: foreground cannot
    import `@earendil-works/pi-coding-agent` from the overlay path, and background says no pi package is
    available. With `PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT` set and a models.json the children can read,
    a foreground child runs in the runner's process and its spend landed in `otherTotal` (`sessions` 2). A
    background child is `node --import runner-peer-preload.mjs subagent-runner-bootstrap.js <cfg>`, spawned
    `detached`, with the full environment and stdio `ignore` or log files under its own temp dir. It never runs
    the pi CLI: it runs the child session in its own process through `createAgentSession` from pi's
    `dist/index.js`. Its call was missing from the parent's totals. Its output never reached the container's
    stdout, so it cannot push the exit line out of the tail. Its children do not see the overlay models.json
    (issue #503).
  - **M3, the injection.** A `NODE_OPTIONS=--import` preload ran in the root runner, the nested runner (both
    `runner-node`) and a pi CLI child. Spliced in FRONT of the child's arguments, `-e <file>` loaded before every
    other extension, explicit or discovered. The lab rows cover the bundle (plain, `-ne`, `--`) and `dist/cli.js`
    (plain); a second run on a macOS host covered `dist/cli.js` with `-ne` and with `--` too, with the same order.
    Appended at the END after a `--`, it became two more prompts (3 calls instead of 1) and never loaded. In both
    CLIs, `Object.getPrototypeOf(ctx.modelRegistry.runtime).constructor` was the child's own `ModelRuntime`. jiti
    loads `.mjs` natively: despite the bundle's `tryNative: false`, `usage-meter.mjs` imported from that extension
    returned a different namespace object but the same `createUsageMeter` function as the preload's native import,
    so the module was evaluated once. A `globalThis` handoff from the preload is still the safer seam: it does not
    rest on jiti's handling of `.mjs`. A `module.registerHooks` load hook in the preload also saw pi's
    `dist/core/model-runtime.js` load in an SDK-only child (the pi-subagents background shape), on Node 22.23.1.
    `module.registerHooks` does not exist before Node 22.15: on 22.13 a static import of it is a SyntaxError, and
    a preload in `NODE_OPTIONS` that throws stops every Node child from starting. So a preload must test `typeof
    module.registerHooks === "function"` and catch everything (a design note for the preload). **Two more entry
    points run a full session**: the package export `./rpc-entry` (`dist/bundle/rpc-entry.js`) and the unbundled
    `dist/rpc-entry.js`. Each calls `main` in rpc mode and sets `process.title` to `pi-rpc`. A second run on a
    macOS host found that `dist/bundle/rpc-entry.js` got neither the CLI-path injection nor the load hook (the
    hook sees `dist/core/model-runtime.js` only in unbundled code), while `dist/rpc-entry.js` was seen by the
    hook. With the bundle's rpc entry added to the preload's path list, front injection worked there too. So the
    preload must recognise both rpc entries, and a detector must match them and `pi-rpc`.
  - **M4, /proc.** After `setupCli()` a pi CLI child's `cmdline` is `pi` followed by NUL bytes up to the
    original length (argv[0] is `pi` once the file is split on NUL and empty fields dropped), and its `comm` is
    `pi`, so the cli path is gone. Before it, `cmdline` names `dist/bundle/cli.js` and `comm` is `node`. An rpc
    entry sets `pi-rpc` instead (read from the code and seen on macOS; not yet read from a Linux `/proc`). A
    nested runner started from the exec-only `runner-node` is not dumpable on Docker: its full `cmdline` and its
    `comm` stayed readable to the same uid, while `environ` and `exe` were denied. On rootless podman an exec-only
    node binary (the same mode as `runner-node`) gave the same result. A backgrounded child whose shell exited was
    reparented to the init process (PPid 1) and stayed visible in the `/proc` scan.
  - **M5, cold start, container with 2 CPUs.** From spawn: the preload runs at about 13 ms. The extension
    factory runs at 172 ms (max 247) for the bundle and 323 ms (max 328) for `dist/cli.js`. `session_start`
    follows at 189 ms and 340 ms. A `pi -p` child whose stdin stays open runs its factories and then waits for
    stdin before `session_start`, with no model call, for as long as the stdin stays open (5 s measured).
    **Decided grace: 10 s, measured from the preload's `starting` write to the child meter's install at factory
    time.** A child that has not reached `session_start` is not unmetered for that alone.
  - **M6, what a child loads, and `-ne`.** A pi CLI child loads the explicit `-e` paths first, then the
    project's `.pi/extensions` (only when the project is trusted, for example `-a`), then the agent dir's, and
    pi's built-ins (tools `codemode` and `tool_search`, commands `llama` and `mcp`), none of which the runner
    loads. `-ne` drops discovery and the built-ins and keeps every `-e`. **Decided: no `-ne`.** The meter loads
    first without it, and `-ne` would take away the discovery a subagent package may rely on. pi 1.0.4 adds
    `--no-mcp`: the loader's final set then drops `builtin:mcp`, and only paths with the `builtin:` prefix, so
    every `-e` file path stays (re-checked in the 1.0.4 tarball, `core/resource-loader.js`, and run against the
    bundle with `-ne --no-mcp`). **Decided (2026-10-12): `--no-mcp` on every child.** Without it a child
    connects the MCP servers its agent dir's `mcp.json` names and, when it trusts the project (`-a`, a trust
    store entry, `defaultProjectTrust: always`, or an extension that answers `project_trust`; a headless child
    does not by default), the repo's
    `.pi/mcp.json`. Measured at 1.1.0: a `pi -p` child spawned the agent dir's stdio server, and with `-a` the
    repo's too. No job is meant to connect a server its operator did not choose. The preload injects
    `-e <meter> --no-mcp` in front, so the flag sits before any `--`, and a spawner's own `-e builtin:mcp` is
    dropped by the same filter; the recognition is the three tokens, so a spawner's own `-e <meter>` gets the
    flag too (pi drops the duplicate path). Pinned in child-meter.integration.test.mjs against the bundle,
    `dist/cli.js` and the rpc entry, all with `-a`, and with controls (the bundle and the rpc entry run without
    the preload) that spawn both servers. The flag turns off pi's BUILT-IN MCP, not MCP itself. Residuals,
    each a thing the job's code chose to run, as it could run a server itself:
    - a subcommand gets no injection (M7), so `pi mcp list` connects the agent dir's servers, and the repo's
      when the trust store trusts the project;
    - pi's MCP extension loaded as an ordinary extension: its file (`dist/extensions/mcp/index.js`) as an `-e`
      path or a settings `extensions` entry (the agent dir is writable in a job), or an extension that runs
      `createMcpExtension()`, is not a `builtin:` path, so `--no-mcp` does not drop it;
    - a process that imports pi's `main` or an rpc entry instead of running an entry (the preload meters the
      unbundled one, but injects no argument into it);
    - a child the preload does not reach (a cleared `NODE_OPTIONS`, a renamed package), outside the flag as it
      is outside the meter. Unlike spend, no detector backs this up.
  - **M7, subcommands.** pi dispatches eight subcommands on `args[0]` (`auth`, `config`, `install`, `list`,
    `mcp`, `remove`, `uninstall`, `update`). Three were run (`auth check`, `list`, `mcp list`): each ran as itself
    with no injection, and with `-e` forced in front each became a chat turn on the default model ("No API key
    found" here; a paid call where a key exists). The other five were not run: `main()` dispatches them the same
    way before `parseArgs` (read from the code, pinned by the test). So a preload must leave all eight alone.
    `--version`, `--help`, `--list-models`, `--export` and `--mode rpc` were unharmed by the injection.
  - **M8, the temp dir and the preload per venue.** On Docker and rootless podman, `/tmp` in the job is the
    image's own directory (mode 1777, no tmpfs). `mkdtemp` there gives mode 0700 for uid 1001 and for an
    arbitrary `--user 4242:4242`. The runner's sources are world-readable, and an `/app` module loads as a
    `NODE_OPTIONS` preload under the arbitrary uid. Podman 5.8 was not run.
  - **M9, the preload's cost.** `node -e 0` in the container: 10.9 ms without a preload, 14.8 ms with one that does
    one `realpath`, 15.4 ms with the measuring preload (medians of 30). A pi child that is not injected: no
    measurable change.
  - **M10, the egress proxy.** With the job's proxy variables and a provider host that resolves nowhere, the root
    runner, the nested runner, a pi CLI child (pi's own `configureHttpDispatcher`) and pi-subagents' background
    runner all reached the provider through the proxy's CONNECT tunnel.
- **What bounds the rest**: a token cap, a cost cap or a model list stops a job on any pi process the detector
  finds unmetered. Beyond that, the job-count caps (`CONST-BUDGET-BEFORE-TOKENS`), `maxTurns` on the root
  session, the 30-minute container timeout (`REQ-JOB-TIMEOUT-30M`), and the provider-side spend limit
  `SECURITY.md` tells every operator to set. Also the four gates in front of a staged package at all: an
  operator declares it, pins it, stages it, and arms it per trigger.
- **Related risk**: `OQ-004` (egress), **CLOSED 2026-08-25** by issue #202. That does not touch this row's
  facts: a hostname allowlist applied around the traffic accounts for nothing, and the provider does not
  even become unreachable, because it must be on the list. The residual of this row still wants explicit
  ratification, on the precedent #199 set by leaving `OQ-012`, `OQ-013` and `OQ-015` all wanting it rather than
  ratifying three rows in passing.
- **Needs**: maintainer ratification of the residual: metering a child is cooperative, so a staged package that
  sets out to hide a child's spend can, and an operator who stages and arms such a package accepts that.


## OQ-013 — GitLab's approval gate is weaker in kind than GitHub's, and depends on a lookup that can fail

- **Status**: **ACCEPTED RISK** — *wants explicit ratification*
- **Position**: GitLab triggers ship gated on an API-resolved project `access_level >= 30` (Developer),
  applied to every trigger type. That is the strongest gate GitLab makes available, and it is weaker than
  GitHub's in three ways that are worth naming rather than averaging away.
  **(a) It is a network call, not a payload field.** GitHub computes `author_association` and hands it
  over inside the signed body, so its gate is decidable from the delivery alone. GitLab computes nothing
  equivalent, so authority is established by asking — and asking can fail. It fails *closed* for a
  determinate answer (a 404 is level 0, refused) and *loudly* for an indeterminate one (a 503, which GitLab does
  not resend on its own, so the delivery waits for a hand resend; CORRECTED 2026-11-04, #809), but a gate with a
  moving part is not the same object as a gate without one.
  **(b) The role table is not fixed.** The minimum role for label management has differed across GitLab
  versions, and Ultimate's **custom roles** let an operator grant individual permissions at any level. So
  `>= 30` is a claim about a number, and what that number *permits* is the operator's to know. This is
  precisely why the gate does not read the label as an approval the way the GitHub path does.
  **(c) A Guest can label an issue at creation.** That single fact is what forced (b)'s conclusion: a
  stranger can open an issue already carrying the trigger label, so on GitLab a label proves nothing at
  all about who approved anything.
- **Why it is a risk row and not a constraint**: `CONST-TRIGGER-AUTHOR-GATE` already states what the gate
  IS, per forge, and the code enforces it. What this row records is the residual after that enforcement —
  the shape of what is left, not an unimplemented intention. A constraint that promised parity between the
  two forges would be a constraint that shipped unenforced, which this project holds to be worse than an
  honest open risk (`OQ-004`, `OQ-012`).
- **What bounds it meanwhile**: The gate is `>= 30`, not `> 0` — Guest (10), Reporter (20) and GitLab's
  intermediate roles are all refused, so the population that can start a paid run is the population that
  could push a branch itself. The lookup uses `members/all`, so group-inherited access counts and a real
  maintainer is not refused for holding their role one level up. The bot-loop guard runs BEFORE the access
  gate, so the harness's own note cannot recurse even though its token IS a project member. Verification
  runs before the lookup, so an unauthenticated flood cannot make this project call GitLab at all. And
  every gate downstream is unchanged: budget, pause windows, branch protection, never-merge.
- **What detection ships today**: An indeterminate lookup logs `gitlab_access_lookup_failed` and answers 503, so a
  broken or revoked token is loud rather than silent: the failure mode is "nothing runs, every delivery shows failed
  in the hook's Recent events, and after 4 failures in a row GitLab disables the hook" (on gitlab.com, and a group
  hook anywhere; on a self-managed instance a project hook only where the `auto_disabling_web_hooks` feature flag is
  on), never "everything runs" (CORRECTED 2026-11-04, #809: GitLab makes no retries, and the Connections page warns
  on every 503 answer). `doctor` reports whether `GITLAB_TOKEN` is set when the triggers file names gitlab, and
  names the `api`-scope trade-off.
- **What would close it**: A GitLab-side equivalent of `author_association` — a payload field stating the
  actor's relationship to the project, inside the signed body. None exists, and none is announced. Short
  of that, the honest improvement is narrower: cache nothing, and keep the refusal loud.
- **Related risks**: `OQ-004` (egress) is unchanged and now applies per forge. `CONST-TOKEN-SCOPED-PER-JOB`
  carries the *credential* half of GitLab's weakness — `api` scope, hand-minted expiry — which is a
  separate axis from this row's *authorisation* half.
- **Needs**: A maintainer's explicit ratification that a resolved Developer-or-above access level is an
  acceptable substitute for GitHub's collaborator gate, given (a), (b) and (c) above.

---

## OQ-014 — A resumed session is state crossing jobs, and its key is a name the base repo's push population can choose

- **Status**: **ACCEPTED RISK — RATIFIED 2026-07-31, and SCOPED.** Accepted for a deployment whose
  serviced repositories' **push-access population the operator controls, or trusts with the contents of a
  transcript**. A **multi-tenant** deployment — servicing repositories whose push access the operator does
  not control — **must not arm `run.resume`**, exactly as it must turn context discovery back off
  (`CONST-NO-CONTEXT-FILES-MANDATORY`).
- **Why the verdict is scoped rather than blanket, which is the substance of the ratification**: every
  part of the residual below is a function of **who holds push access to the serviced repository**, and
  that is a property of the deployment, not of this code. A single blanket "accepted" would be a
  statement about repositories this project has never seen. This register already answers that shape
  twice — `CONST-NO-CONTEXT-FILES-MANDATORY` is accepted for single-tenant and must be reversed for
  multi-tenant, and `CONST-TOKEN-SCOPED-PER-JOB` makes the App path **mandatory for multi-tenant** while
  a fine-grained PAT suffices for single-owner. This is the third instance of the same split, and it is
  the honest one here for the same reason.
- **What settles it for the in-scope case, and it is a comparison rather than an assurance**: the
  2026-07-28 reversal of `CONST-NO-CONTEXT-FILES-MANDATORY` deliberately granted the default-branch
  population **arbitrary code execution inside job containers, with the job token and open network
  egress**. This grants the push-access population **read access to a transcript**. The population is one
  step wider; the capability is dramatically narrower — and the wider population is not a stranger, it is
  someone who can already push code to the repository the agent is working in. Refusing a transcript to
  an account that can push to `main`'s neighbour branches, in a deployment that already hands that
  account's commits to an agent, would be a bound in the wrong place. **This change is a smaller
  concession than one this project has already made on purpose.**
- **What the scope condition costs, stated rather than glossed**: it is DOCTRINE, not a mechanism.
  Nothing refuses `run.resume` on a multi-tenant deployment, because nothing in this codebase can tell
  the two apart — "do you control who can push to the repositories you service" is not a question a
  worker can ask. It is enforced the same way its two precedents are: written here, in `SECURITY.md`, in
  `docs/sessions.md`, and warned about by `pi-dispatch doctor` whenever a trigger arms the flag. An
  operator who reads none of those gets no protection from any of them.
- **Position**: `run.resume` ships persisting the agent's session transcript per key and replaying it into
  the next job on that key. `CONST-ISOLATION-CONTAINER-PER-JOB` is **amended rather than reinterpreted**,
  and its Acceptance now enumerates a fifth mount. What remains after that enforcement is four things,
  worth naming rather than averaging away.
  **(a) The key is a name, not an identity.** `pi/issue-<n>` is asked for by a prompt and a hard rule and
  verified by nothing. Anyone who can push to the base repository can create a branch of any name, open a
  pull request from it, and — if they are in `AUTHOR_ALLOWLIST`, or a collaborator acts on it — receive the
  transcript keyed to that name. Issue numbers do not recycle; **branch names do**.
  **(b) The population is one step wider than the one already trusted.**
  `CONST-NO-CONTEXT-FILES-MANDATORY` trusts *"anyone who can land a commit on the default branch"*, which
  branch protection narrows. Push access to a side branch passes no gate. The delta is small and
  enumerable — the model's own reasoning, and whatever a credential-bearing command echoed — but "small"
  is a judgement someone has to make on the record.
  **(c) The transcript is a durable capture of everything the agent saw.** It is strictly more PII-bearing
  than `logs/<jobId>.log`, which `REQ-DURABLE-RUN-HISTORY` made opt-in and gitignored precisely because it
  *"may echo issue text"* — and unlike that log it **must exist for the feature to work at all**.
  **(d) Replay is a placement class this project has never had.** `CONST-ISSUE-TEXT-IS-DATA` is enforced
  by placement: rules above, payload below. A replayed transcript is neither — it is prior turns, some in
  the assistant's own voice, from a previous job's adversarial input. An injection that failed once
  because the guardrail floor held returns as *"the assistant previously did X."* And if pi compacted,
  what returns is not the transcript but a **model-generated summary of it**, written while that model was
  reading attacker text.
- **Why it is a risk row and not a constraint**: `CONST-ISOLATION-CONTAINER-PER-JOB` already states what
  the boundary is, now including its one exception, and the code enforces it. This row records the
  residual **after** that enforcement. A constraint promising a resumed transcript reaches only its own
  author would be a constraint shipped unenforced, which this project holds to be worse than an honest
  open risk (`OQ-004`, `OQ-011`, `OQ-012`, `OQ-013`).
- **What bounds it meanwhile**: The feature is **off by default and per trigger** — absent `run.resume`,
  not one byte is written and the docker argv is unchanged. A **fork is refused**, expressed as a missing
  key rather than a checked boolean, and the head repository is read from the forge API rather than from
  attacker-supplied payload fields. The **canonical store is never mounted**, so a compromised agent that
  computes another key cannot reach it — the mount is the capability and the hash is not one.
  **Completed-only promotion** means a failed or refused run leaves the canonical file byte-identical
  (`CONST-RETRY-INFRA-ONLY`). An **exclusive per-key lock** means one writer. The **directory name is a
  hash**, so a branch name never becomes a host path segment. **Age, size, shape and pi version are gated
  host-side at open**, with `lstat` and regular-files-only, so an agent cannot turn the store into a
  host-file-read or disk-exhaustion primitive. And every gate downstream is unchanged: budget, pause
  windows, branch protection, never-merge, the bot-loop guard.
  **One thing it deliberately does not bound**: the key does not include the flow. Two flows armed on one
  pull request share one transcript, because cross-flow continuity IS the feature — the issue flow opens
  the PR and the review flow continues it. `run.resume` being per trigger is how an operator decides which
  flows join that lineage.
- **What detection ships**: the run record carries `session.{resumed, reason, bytes}` — a boolean, a fixed
  enum and an integer, deliberately **not** the key or the branch name. Every non-resume is a named reason
  rather than a silent cold start. `pi-dispatch doctor` reports the store's presence and warns about its
  contents whenever a trigger arms the flag. What ships **undetected** is the CONTENT of a transcript:
  nothing scans it, and nothing will — see below.
- **What would close it**: a key the push population cannot choose — a forge-assigned identifier joining an
  issue to the pull request its job opened. `pull_request.number` is exactly that and is useless here,
  because nothing host-side knows which PR an issue's job created without **recording** it, and recording
  it is the index `DES-SESSION-KEY-IS-DERIVED-NOT-INDEXED` refuses. Closing this row therefore means
  either accepting an index or GitHub surfacing the issue-to-PR link in a payload. Short of that the
  honest improvements are narrower: shorten `PI_SESSIONS_TTL_DAYS`, and keep the refusals loud.
  **A transcript redactor is explicitly NOT the answer** and should not be proposed as one: this project's
  own position is that content-filtering natural language is not a boundary (`CONST-ISSUE-TEXT-IS-DATA`),
  and a scrubber that rewrote a session file would corrupt the artifact it was protecting.
- **Related**: `OQ-003` is **amended by this change** rather than merely cited — its mitigating factor
  (short-lived, single-purpose jobs) is exactly what resume removes. `OQ-004` is unchanged in kind and
  **wider in reach**: exfiltration was bounded to one job's own view and is now bounded to the key's
  accumulated history, retrievable in one request. `OQ-007` stops being disk hygiene for this store and
  becomes a resume-window question, which is why the age gate runs at open as well as at boot.
  **AMENDED (issue #292, 2026-09-07)**: `OQ-007` is RESOLVED, and the disk half now runs on a timer too
  (`PI_SWEEP_INTERVAL_HOURS`), so the open gate no longer carries `PI_SESSIONS_TTL_DAYS` alone the way it
  did on a worker that never restarted. What this row records is untouched: a sweep bounds how long a
  transcript survives, never who can name one. `OQ-009` is
  **not** resolved by the new mount — `/outbox` nominates host folders and enqueues paid jobs; `/session`
  returns bytes to one key, creates no job and names no host path.
- **What would REOPEN it** (the ratification above is not permanent): a mechanism that lets the harness
  distinguish single- from multi-tenant, which would turn the doctrine into a refusal; a report of a
  transcript reaching an account the operator did not expect, which would mean the push-access framing is
  wrong rather than merely wide; or `run.resume` becoming settable by anything other than an edit to the
  reviewed `triggers.json` — the model-callable write path is deliberately excluded today
  (`admin/src/index.ts`, `buildTriggerEntry`), and that exclusion is load-bearing for this verdict rather
  than incidental to it.

## Retired from the source design document

`DESIGN.md` v0.1 §10 carried a ten-item "verify-on-implementation checklist". It is not reproduced here,
because most of it is now **answered** — and answered items are not open questions, they are ordinary
spec content. They live in `constitution.md`, `requirements.md`, `design.md`, and `interfaces.md` with
their evidence, with no trace back to a checklist.

Seven of those answers were **corrections**: `pi --mode print` does not exist; the mode union has no
`tui`; no max-turns exists anywhere in pi; `AGENTS.md` is not trust-gated; the persona decisions #1 and
#2 were mutually exclusive; the Dockerfile was broken for non-root; the pinned version was stale on
arrival. One resolved in our favour: the "caches roll at midnight" caveat is obsolete — 0.80.7 removed
the date from the default system prompt.

**The recurring class that the checklist could not express** — "re-verify on every pi upgrade" — is not
a question at all and does not belong in a register. It became `REQ-UPSTREAM-CONTRACT-TESTS`: a CI gate,
because a prose checklist depends on a maintainer reading it at 11pm during an upgrade, and a failing
build does not.

## OQ-012 — An operator-built job image is outside every gate this repo has

- **AMENDED (#921)**: `display` images can opt into an actual headed rendering measurement from `doctor --live`
  (including trigger-specific images on local and native Podman) and `verify-image.sh`. This narrows one missing
  measurement, not the trust claim: the image executes the probe and can fabricate its result. OpenShell is
  explicitly unverified by doctor; its distinct path is exercised by the advisory conformance lane. The risk
  remains accepted, and no job admission or image-content attestation is added.

- **Status**: **ACCEPTED RISK** — *wants explicit ratification*
- **Position**: A trigger's `run.image` (`INT-TRIGGERS-FILE-CONTRACT`) may name an image this repo did not
  build, did not assert, and cannot inspect. Such an image carries **its own pi version**
  (`CONST-PI-VERSION-PINNED` cannot reach it), **its own runner and exit-code behaviour**
  (`INT-RUNNER-EXIT-CODE-PROTOCOL`), **its own guardrails floor or none** (nothing requires
  `/opt/pi-dispatch/HARD_RULES.md` to exist or to be root-owned), **its own loader posture**
  (`CONST-NO-CONTEXT-FILES-MANDATORY`'s discovery switch is a source edit plus a rebuild, i.e. **per image**
  — a deployment that turned discovery off for multi-tenancy in one image has not turned it off in another),
  and its own baked env. `REQ-UPSTREAM-CONTRACT-TESTS`' *"No image publishes on a failed assertion"* is a
  statement about **our** publish step; an operator's image publishes on none.
- **Why it is a risk row and not a constraint**: there is no mechanism in this repo that can gate it. The
  worker drives the local `docker` CLI (`DES-WORKER-ON-HOST`) and can learn that a tag **exists**; existence
  is not conformance, and every non-conformance on the list above fails **silently** — a stale pi makes jobs
  no-ops that report success; an absent guardrails file removes the safety floor with no error; wrong exit
  codes make the queue pay to retry work that can never succeed; a flipped loader flag changes the security
  posture with no signal. A constraint that ships unenforced corrodes the ones that are enforced, which is
  the same reasoning that put `OQ-004` here.
- **What bounds it meanwhile**: the isolation surface is the **worker's argv**, not the image's —
  `--cap-drop=ALL`, `no-new-privileges`, the memory/cpu/pids/shm limits and the four mounts hold for any
  image, so a non-conformant image is a **worse agent**, not a wider blast radius; `run.image` is writable
  only by an operator editing a reviewed file (no tool parameter, no panel key, no overlay key, and no env
  allowlist to misconfigure — `DES-PER-TRIGGER-JOB-IMAGE`); the pre-spend `docker image inspect` plus
  `--pull=never` mean the only images that can run are ones the operator themselves built or pulled onto
  that host; and `PI_JOB_IMAGE` remains the default, so the risk exists only for deployments that opted in.
- **What detection ships today**: presence, and only presence. The worker's preflight and `pi-dispatch
  doctor` check that every image named across `triggers.json` (plus `PI_JOB_IMAGE`) resolves locally and
  refuse/report by name; doctor additionally **warns** when a named image's entrypoint does not look like
  the runner. Neither inspects the image's contents. (`doctor --live` reads back what the worker's argv does
  to `PI_JOB_IMAGE`, which is not its contents either; see the #278 bullet below.) Naming a conformance verdict that had not been computed
  would be worse than reporting none. (The comparison this sentence made, to `OQ-011`'s child-process sampler, is
  gone with that sampler, issue #500.)
- **AMENDED (issue #227, the container-backend registry): a remote backend takes BOTH load-bearing
  mitigations away, and the row survives only because none is blessed yet.** The first is
  *"the isolation surface is the worker's argv, not the image's"* -- true exactly while the worker builds
  the argv. A backend that is not the local daemon builds the box itself, so a non-conformant image on a
  remote venue is no longer merely a worse agent: nothing in this repo's argv reaches it, and the blast
  radius is whatever that venue provides. The second is the stated path to closure:
  `image/verify-image.sh` *"runs ON THE HOST THAT HOLDS THE IMAGE, which is the only place it can"* -- and
  on a remote venue this host does not hold the image, so the one runnable definition of conformance cannot
  be run from here at all. What replaces neither but bounds the gap is the backend TABLE: a venue declares
  `isolation`, `imagePinning` and `nonRoot` in words an operator reads, `PI_BACKEND_FLOOR` can require a
  minimum of every blessed venue, and a deployment whose configuration needs what a venue declares `absent`
  is refused at boot rather than downgraded. That converts a silent loss into a stated one, which is this
  row's own standard and not a closure of it. **The status stays ACCEPTED RISK**, and the ratification it
  wants is now sharper: it is no longer only "an operator's image is outside our gates" but "a venue's
  runtime may be too".
- **AMENDED 2026-10-18 (issue #680): the first vendor runtime to be admitted is exactly the case the #227
  paragraph above describes.** On the planned `openshell` venue (`DES-OPENSHELL-VENUE`, #683) the worker builds no
  argv: OpenShell's gateway creates the sandbox, its supervisor applies the network and filesystem policy, and the
  agent container's isolation is what that runtime provides. It is not remote (`CONST-VENUE-EGRESS-LAYER` requires
  the layer on a host this deployment owns, and the worker refuses a gateway endpoint that is not loopback or a Unix
  socket on this host), so the image sits on an engine this host drives and `image/verify-image.sh` is not ruled out
  the way it is on a remote venue; what is lost is the first mitigation, that the isolation surface is the worker's
  argv. So that venue's words are the list `DES-CONTAINER-BACKEND-REGISTRY`'s #680 amendment gives, its isolation
  words among them `asserted`, never `enforced` (this vocabulary's meaning: something outside the worker provides
  them), and a floor that requires `enforced` refuses it at boot, as the
  table already does for any venue. A non-conformant image there is a worse agent inside a box whose walls this
  repo states rather than builds. Nothing ships today. **The status stays ACCEPTED RISK.**
- **AMENDED (issue #278, `doctor --live`): the "what bounds it meanwhile" argument can now be READ BACK, for
  one image on one host, and nothing more.** `pi-dispatch doctor --live` starts short-lived containers of
  `PI_JOB_IMAGE` from the job builder and reads `isolation`, `ephemeral`, `mountSet`, `jobToJobIsolation` (with the
  egress policy armed), `imagePinning`, `nonRoot` and `localFolders` off them, folding in the egress canary
  (`INT-LIVE-PROBE-CONTRACT`; the second and fourth since issue #344). That turns the claim that the argv, not the image,
  is the isolation surface from an assertion into a reading. What it is NOT: a gate (it runs on request, never
  at job start); a check of trigger-named images (it reads `PI_JOB_IMAGE` only, and prints how many others it
  did not read); a check of the image's contents (the runner, the pi version, the guardrails floor and the
  loader posture are untouched, and `image/verify-image.sh` remains that definition); or a read of a remote
  venue, which reads back only through the conformance harness's `readBack` probe, supplied by its adapter.
  **The status stays ACCEPTED RISK.**
- **AMENDED (issue #341, part 1): an image's USER is no longer the whole story of who runs it.** On a daemon
  that enforces bind-mount ownership a job can only use its mounts as the uid that owns them, so the image
  gains a declared `anyUid` capability (a home writable by any non-root uid, Chromium rendering as one) and
  `image/verify-image.sh` proves it with two uid-4242 runs. For an operator-built image that is one more
  thing it can silently lack: without the label it is fit only for the uid it was built for. The detection
  is the same kind as `replicas` -- a label the worker reads pre-spend from part 2 of #341 (until then nothing
  refuses on it), backed by a verify arm -- and **the status stays ACCEPTED RISK**.
- **What would close it**: a worker-side gate at job start. Half the ingredients exist — `image/verify-image.sh`
  is the CORE checklist as one runnable definition, shared by CI and by the operator, and it runs **on the
  host that holds the image**, which is the only place it can (`--pull=never` means the runnable images are
  exactly the local ones, so a CI runner elsewhere could never verify them). What is missing is the harness
  running it. The honest
  difficulty is that the cheap version of the gate does not work: a required OCI label proves **intent**, not
  conformance, because an image can assert any label it likes. The only non-lying check is *running* the
  assertions, which costs a container start per distinct image — cacheable per image ID, but a real cost and
  a real complication, and not worth building before anyone runs a second image.
- **Related risks**: `OQ-004` (unrestricted egress) and `OQ-011` (a `pi` subprocess: metered since issue #500 by
  the runner an image ships, with a residual). Both are
  unchanged by this entry, and both now additionally **per-image**, since an operator's image could ship
  neither the meter nor `PI_OFFLINE`'s in-process re-assertion.
- **Needs**: maintainer ratification that shipping per-trigger images with presence-only verification is
  acceptable, given that every image nameable is one the operator built or pulled themselves onto the host
  running the worker.

---

## Known gap

`DESIGN.md`'s header records "50 claims adversarially verified: 48 confirmed, **2 refuted**". Only one
refutation is documented in it (the pi-caveman premise correction, §5.7). **The second is never
stated.** Refutations are anti-facts — they stop a wrong design being re-derived — and this one dies
with the uncommitted document. If the maintainer can recall it, it belongs in `design.md` as a rejected
alternative. Partly academic now: source-verification subsequently found seven more errors than both
adversarial passes did.

---

## OQ-015 — Azure DevOps deliveries are authenticated by a bearer secret that covers no bytes, and dedup keys off the body it cannot vouch for

- **Status**: **ACCEPTED RISK -- RATIFIED 2026-09-09** (issue #281). The ratifying act is
  `requirements.md`'s Scope, which now names Azure DevOps as serviced WITH the one property it cannot
  have -- a scope statement that names the forge is the explicit acceptance this row wanted, made where
  the project states what it services rather than in a register a first-time reader never opens.
- **Why ratified rather than decided down, which was the live alternative this row itself offered**:
  features kept landing on Azure while the row kept asking (#187 widened `run.replicas` onto it), which
  is drift toward ratification by accretion -- the wrong way to accept a risk. Deciding down lost on the
  record: the arm ships end to end (receiver verification, worker auth, prompt builders, its own job
  image), the risk is bounded by the terms below, and deleting a shipped, bounded, documented arm to
  avoid saying "we accept this" would answer a paperwork debt with real deletions nobody asked for. The
  bounds already listed are the TERMS of the ratification, not background.
- **Position**: Azure DevOps Service Hooks offer **no HMAC of any kind**. A subscription can carry HTTP
  Basic credentials or a static custom header, and nothing more. Three facts follow, and they compound:
  **(a)** the credential proves the sender knew a secret and says nothing about the body's integrity — the
  same weakness `X-Gitlab-Token` has, already admitted by name in `CONST-HMAC-OVER-RAW-BODY`; **(b)** Azure
  sends **no delivery-id header**, so `REQ-DEDUP-BY-DELIVERY-GUID`'s key is the body's own top-level `id`,
  which is inside the very payload the credential cannot vouch for; **(c)** Azure signs **no timestamp**, so
  unlike GitLab there is no replay window as a second line of defence. Anyone holding the secret can
  therefore compose an arbitrary delivery, and anyone who captured one can replay it as new paid work once
  the 31-day job key ages out.
- **Why it is a risk row and not a constraint**: A constraint promising body integrity on Azure would be a
  constraint that shipped unenforced, which this project holds to be worse than an honest open risk
  (`OQ-004`, `OQ-012`, `OQ-013`). The mechanism does not exist to enforce; Microsoft would have to add it.
- **What bounds it meanwhile**: HTTPS is mandatory and the docs say so — over plain HTTP the credential is
  on the wire in base64, which is not encryption. The secret is operator-held and per-endpoint, so it is
  not shared with any other forge's arm. The author gate still runs: a forged delivery must still name an
  actor who resolves to a project member, so holding the secret alone does not let a stranger name
  themselves an owner. And every downstream money gate is unchanged — the budget cap, the pause windows and
  the branch-policy precondition all apply to a forged delivery exactly as to a real one.
- **What detection ships today**: every drop and every enqueue is logged with the delivery id, so a replay
  shows as a second `enqueued` for an id that already ran — visible in the run history, though not alerted
  on.
- **What would close it**: an HMAC option on Azure Service Hooks, which does not exist. Short of that, a
  deployment can narrow the exposure by fronting the receiver with something that pins the sender (mutual
  TLS, or an IP allowlist against Azure's published ranges) — neither of which this project can enforce or
  verify, which is why they are advice in `docs/azure-devops.md` and not clauses here.
- **Related risks**: `OQ-013` (the gate depends on a lookup that can fail — and on Azure that lookup is
  *two* calls, so the indeterminate surface is wider, not merely repeated), `OQ-004`.
- **What would REOPEN it** (the `OQ-014` precedent: a ratified row's `Needs` is replaced by its reopen
  conditions): Microsoft shipping an HMAC or signed-timestamp option on Service Hooks, which turns this
  from an unclosable risk into a work item; the author gate weakening on Azure, since it is the bound
  that keeps a secret-holder from naming themselves an owner; or dedup moving off the body-carried `id`
  in a way that widens the replay surface. A NEW forge arriving does not reopen it: the Scope pin test
  (`worker/test/forges.test.mjs`) refuses a forge the sentence does not name, which is this row's
  acceptance discipline generalized.

---

## OQ-016 — The admin panel suspends pi's TUI to hand the terminal to a sandbox, and that pair is verified by reading, not by running

- **Status**: `WATCH`
- **Position**: `b` on the RUN_DETAIL screen opens a run's sandbox **in place**: `tui.stop()`, spawn
  `docker run -it` with `stdio: "inherit"`, then `tui.start()` and a forced full re-render
  (`REQ-RESURRECTABLE-SANDBOX`). Nothing in pi's *extension* API offers this — `ExtensionUIContext` has
  `select`/`confirm`/`input`/`notify`/`onRawInput`/`custom` and nothing else, and `execCommand` captures
  stdout rather than inheriting it. What makes it work is that the `custom` factory hands the component
  the real `TUI`, whose `start`/`stop` are a symmetric suspend/resume pair: `stop()` clears the render
  timer, moves the cursor past the rendered content, restores the cursor, and calls `terminal.stop()`,
  which disables bracketed paste and the Kitty protocol, removes listeners, pauses stdin and restores the
  prior raw-mode state.
- **Why it is a WATCH row and not a claim**: this is verified **against the pinned artifact by reading
  it**, plus the strongest circumstantial evidence available — pi uses the same pair itself, for the same
  purpose, to launch `$EDITOR` (`modes/interactive/components/extension-editor.js`), and
  `ProcessTerminal.start`'s own comment says the dimensions refresh exists because *"SIGWINCH is lost
  while the process is stopped"*, which is a sentence about being suspended across an external program.
  It has **not** been run end-to-end here. `constitution.md`'s evidence rule is to verify against the
  pinned artifact rather than HEAD; it does not claim reading is the same as running, and neither does
  this row.
- **What bounds it meanwhile**: the failure mode is cosmetic and recoverable, not a security or
  correctness one — a panel that does not redraw cleanly is fixed by reopening `/dispatch`. `tui.start()`
  sits in a `finally`, so a launch that throws still resumes the panel, and a test pins that ordering.
  The CLI path (`pi-dispatch sandbox`) shares none of this: it owns its terminal outright.
- **What would reopen it**: any pi upgrade that changes `TUI.start`/`TUI.stop`, `ProcessTerminal`, or
  drops `tui` from the `custom` factory's arguments — the last of which would be a compile-time break
  rather than a silent one. Also: the first report of a panel that does not come back cleanly on a
  terminal we have not tried.
- **Related risks**: `OQ-012` (a conformance list this repo cannot enforce), `OQ-004`.

## OQ-017 — Two replicas on a pull_request-typed target share one head branch, and only the prompt asks them not to collide

- **Status**: `WATCH`
- **Position**: `run.replicas` (`REQ-REPLICA-RUNS`) is allowed on `pull_request` triggers as well as
  `label` and `comment` ones, per issue #56. On an **issue**-typed target that is fully bounded: the host
  mints `pi/issue-<n>-r1` and `-r2` and each replica is told to push only to its own. On a
  **pull_request**-typed target there is no branch to mint — the flow decides whether to review, comment
  or push, and if it pushes, it pushes to the PR's own head branch, which belongs to a human and which
  every replica sees identically. The harness bounds nothing here; the prompt asks.
- **Two corrections, both surfaced by issue #187.** First, this row is **not** reached only through a
  `pull_request` trigger: a **comment** trigger routes to a merge/pull-request target too
  (`filter-gitlab.mjs`, `filter-azure.mjs`, and github's own inference from `issue.pull_request`), and the
  loader permits at most one comment rule per forge — so arming `replicas` on that single rule necessarily
  arms both the bounded issue path and this unbounded one, with no way to separate them. Second, the scope
  is now **four forges**: a GitLab MR's *source* branch, a Forgejo PR's *head* branch and an Azure PR's
  *source* branch are the same hazard in different nouns. Widening tripled the blast radius and changed
  none of the argument, which is why this is a scope note rather than a reopening.
- **Why it is allowed rather than refused**: the common and useful case is a **review** flow, where two
  independent reviews of one pull request are exactly the second opinion the feature exists to buy and
  nothing is written at all. Refusing the whole target type to bound a pushing flow would remove the
  safest use of the feature to guard against its least common one.
- **What bounds it meanwhile**: three things, none of them a boundary and all of them stated as such. The
  replica paragraph in the prompt names the index and says plainly that a sibling is running the same flow
  on the same branch, in each forge's own nouns. `--force-with-lease` is genuinely mechanical: it
  **refuses** when a sibling has pushed since the ref was read, so a collision surfaces as a failed push
  rather than as lost work. **What this row used to claim, and no longer does**: that `HARD_RULES` rule 3
  supplies that lease. Rule 3 scopes its permission to *"your own `pi/issue-*` branch"*, and a
  pull_request-target replica is not pushing to a `pi/issue-*` branch at all — read literally, rule 3
  forbids that push rather than bounding it. The lease is real when the agent uses it; the rule is not what
  makes it so. Relatedly, `verify-image.sh` proves the `replicas` capability by grepping rule 3's *issue*
  clause, so the image label attests to the bounded half of this feature only. And the replicas share `PI_CONCURRENCY`
  with every other job, so on a busy worker they often serialise anyway — which this row recorded as
  luck, not a control, until issue #242: a `concurrent: 1` row on the repo (`REQ-SCOPED-LIMITS`) now
  serialises a same-repo replica set as a CONTROL, by deferral. The residual this row exists for is
  narrower but stands — serialisation orders the pushes, it does not make two replicas on one human head
  branch a sound shape, and no scoped limit is on by default for forge scopes.
- **What would reopen it**: the first report of a replica pair overwriting each other's commits on a PR
  head, **on any of the four forges**; a flow that force-pushes as a matter of course; or any move to
  per-replica branches for pull_request targets, which would need a name the harness can mint without
  owning the human's branch. A forge-specific report reopens it for that forge rather than for all four:
  the lease is git's and is shared, but protected-branch and approval semantics are not.
- **Related risks**: `OQ-014` (a session key is a name the base repo's push population can choose),
  `OQ-012` (an operator-built image is outside every gate this repo has — and it is the gate that would
  otherwise catch a stale safety floor here).

## OQ-018 — `host-pi.mjs` reimplements two unexported pi internals, and pi offers no public alternative

- **Status**: `ACCEPTED RISK`
- **Position**: `worker/src/host-pi.mjs` (issue #102) answers two questions pi exports no public API for.
  **Where a package the operator installed lives**: `getNpmInstallPath` for user scope, including the
  precedence that honours `<agentDir>/npm/node_modules/<name>` first and the global npm/pnpm/bun root
  **only** when that is absent. **Whether a resource is enabled**: `isEnabledByOverrides`'s grammar, where
  a `-path` exact force-exclude beats a `+path` exact force-include beats a `!glob` exclude, plus the
  `autoload` flag and per-kind pattern arrays that do the same job for a package's own resources. Both are
  read out of a dist bundle. Neither is reachable from `@earendil-works/pi-coding-agent`'s exports.
- **Why it is a risk row and not a constraint**: a constraint would promise the mirror stays true, and
  nothing here can enforce that — pi would have to publish the surface. The honest shape is the same one
  `OQ-012` and `OQ-013` take: state the gap rather than imply coverage.
- **Why it matters more than an ordinary upstream dependency**: the failure is **not** a crash, and that is
  the whole reason this row exists. If pi changes the grammar, the mirror keeps answering confidently and
  `import-pi` silently stages a package the operator turned off, or silently withholds one they did not.
  That is the silent-no-op class this project refuses, reached from a direction no runtime assertion sees:
  every downstream gate still passes, because the wrong answer is well-formed.
- **What bounds it meanwhile, and what detection ships today**: two pins, deliberately at different
  distances. `worker/test/host-pi.pinned.test.mjs` asserts the **resolved artifact** and rides the existing
  `contract-tests` job, so a pi bump that moves any mirrored internal fails the build rather than the
  operator's overlay. `.github/scripts/host-pi-canary.mjs` runs the same needles against `pi@latest` in its
  own job, `host-pi mirrors survive latest pi (canary)` (deliberately not a required check: it is green on drift
  by design, so its red means pi failed to install), so a release that will break the next bump is visible
  before anyone makes it. Both import `PINNED_PI_NEEDLES` from `host-pi.mjs` itself, so the gate and the canary cannot
  drift apart: a needle added to one is checked by both. Beyond the pins, the mirror is built to admit
  ignorance — a glob in an enablement pattern returns a **third** state rather than a guess, the extension
  is copied, and the command prints which ones it could not decide about.
- **What would close it**: pi exposing a supported way to ask "where is this package installed" and "is
  this resource enabled". Short of that the needle list **is** the contract, and it must grow whenever the
  mirror does — which is the standing argument for keeping the mirror small, and half the reason `OQ-019`
  leaves three parts of pi's setup unreached.
- **What would reopen it louder**: a pi release where the pinned test passes and the behaviour changed
  anyway — i.e. the needles turn out to be checking the wrong lines. That is the failure the two-distance
  split cannot catch, and the only remedy is re-deriving the mirror against the source, not the needles.
- **Calibrated once already, on the day it was written**: the canary's first run fired against pi 0.84.1,
  and the drift was **not** real. 0.84.1 extracted `readPiManifest` into its own module without changing
  what it means, and a needle pinned to its old body reported a behaviour change that had not happened —
  while the fallthrough the mirror actually depends on was intact. The needle now anchors that fallthrough
  instead. The lesson generalises and is the reason this row exists rather than a comment: **a needle
  pinned to an incidental line reports refactors as breakage**, and a canary that cries wolf is one people
  stop reading, which costs more than the drift it was watching for. When this fires, check the needle
  before believing the verdict.
- **Re-checked at the pi 0.99.1 bump (2026-09-30, issue #509)**: the `extensions` settings list now also
  carries `builtin:<name>` entries, resolved in a separate loop; the mirror drops them before any verdict
  and two needles (`BUILTIN_PATH_PREFIX` in source-info.js, the builtin loop in package-manager.js) pin
  that. The file grammar itself did not move.
- **Re-checked at the pi 1.0.3 bump (2026-10-05, issue #587)**: every needle holds against the 1.0.3 tarball;
  `package-manager.js` and `source-info.js` did not change, and the file grammar did not move.
- **Related risks**: `OQ-005` (the upstream-drift row this is the same species as, and the one whose
  correction records that a sha is not a version), `OQ-011`.

## OQ-019 — Discovery reaches npm packages only, and the enablement mirror reaches extensions only

- **Status**: `WATCH`
- **Position**: `import-pi --with-packages` discovers what the operator installed in pi (issue #102), but
  three parts of their setup are deliberately out of its reach, and this row is the register pointer rather
  than a reconsideration of any of them.
  **(a) Git-sourced packages** are skipped by name, never staged. `pi-packages.json` validates an npm name
  plus an exact semver (`INT-PI-PACKAGES-FILE-CONTRACT`), and a git ref is neither, so staging one needs a
  second entry type in that contract **and** a fresh `CONST-PI-VERSION-PINNED` argument about whether a
  commit sha counts as a pin. That is a spec amendment wearing an implementation's clothes.
  **(b) Skills, prompts and themes enablement** is not mirrored; only `extensions/` is, because only
  `extensions/` runs code in every job container. The other three kinds are data. PARTIALLY CLOSED by
  issue #189: prompt templates now get the skills treatment in-container -- the overlay's `prompts/`
  loads (it had no channel at all), "repo wins on conflict" is enforced through `promptsOverride`, and
  package prompts and themes are counted per root on the `packages_loaded` line, with registered
  commands counted post-session (`commands_registered`). Themes stay count-only, deliberately: a theme
  cannot start work in a headless container, so precedence enforcement there would be machinery without
  a failure mode to prevent. The ENABLEMENT mirror (what import-pi copies from the host) is unchanged --
  that half of (b) still stands on OQ-018's argument.
  **(c) Project-local installs** (`pi install -l`, which land in `<cwd>/.pi/npm`) are not discovered.
- **Why each is deferred rather than dropped**: (a) is real work someone may want, and it is scoped above.
  (b) is a cost/benefit call that leans on `OQ-018`: every additional mirrored internal widens that risk,
  and the sharp edge is already covered. (c) is the uncomfortable one and worth stating plainly — those
  packages are the **operator's**, so the trust argument that bars a serviced repo's packages does not
  apply to them, and the reason to defer is that `<cwd>/.pi/` sits one character from a *serviced* repo's
  `.pi/`. Confusing the two would be a security bug rather than a feature gap, so the path deserves its own
  design pass rather than an extension of this one.
- **The reconciliation this row also carries**, because nothing else states it in one place: a serviced
  repo's declared **packages** are never installed, while its `.pi/extensions` **do** load, and that is not
  a contradiction. The extensions load because `/workspace` is the base repo's **default-branch sha**, so
  the content is merge-gated rather than fork-controlled. Installing what a repo declares would be
  different in kind: it would put third-party install-time and load-time code next to a live minted forge
  token in a container with open egress, on the say-so of anyone who can merge. If it is ever wanted, the
  shape is an operator-held allowlist, not a per-repo opt-in, because the repo is the thing not trusted.
- **What would close it**: (a) a decision on how a git ref is pinned, or a ratification that git-sourced
  packages are permanently out of scope; (b) evidence that a non-extension resource the operator disabled
  causing a job to behave differently is a real complaint rather than a hypothetical; (c) a design that
  cannot confuse the operator's own project dir with a serviced repo's.
- **Blocks**: nothing this slice — npm-sourced discovery and extension enablement ship now, and every
  unreached case is **printed by name** at stage time rather than passed over in silence.
- **May also get an issue**: (a), if someone intends to schedule it. The row stays regardless.

## OQ-020 — A review trigger widens who may spend, in two ways the bot-loop guard cannot see

- **Status**: `ACCEPTED RISK`
- **Position**: `review_submitted` (issue #66) is the first GitHub trigger with **no second gate**. A
  comment trigger needs the phrase, a label trigger needs the label, and both of those are things a human
  types on purpose. A review needs only that the reviewer clears `author_association`, so arming the action
  arms every submitted review from everyone with write access, including a one-word "lgtm". `on.reviewState`
  narrows *which verdicts* count and is the recommended arming, but it narrows verdicts, not actors.
  **The sharper half is other people's bots.** The bot-loop guard compares `sender.id` against **our own**
  identity and nothing else, which is exactly right for the recursion it was built for (our flow pushes,
  `synchronize` fires, the guard breaks the loop). A third-party review bot — CI, a security scanner, a
  code-review SaaS — is a different actor holding, very often, `author_association: MEMBER`. If it reviews
  on every push and the armed flow pushes, the two form a recursion **neither guard can see**, because each
  only knows itself. No comparable vector exists on the other triggers: bots do not apply trigger labels
  and do not type `@pi`.
  **CORRECTED 2026-11-29 (#1136)**: "bots do not apply trigger labels" is not something the code enforces. The label
  arm refuses only a delivery without a numeric sender id and one from our own identity (`receiver/src/filter.mjs`,
  `filter` steps (0) and (1); `routeIssueLabel` reads only the labels), so a label another installed App applies starts
  the job. That is admitted, not a hole: it is approval delegated by whoever installed that App
  (`CONST-TRIGGER-AUTHOR-GATE`, the delegated-label clarification), and it passes every gate a label passes. The
  recursion this entry describes can therefore also run between an armed flow and another App that labels, bounded by
  the same caps, dedup and opt-in. Likewise a bot ACCOUNT holding write access passes the comment gate as any
  collaborator does, while an App's comment passes only with an association the gate admits, which GitHub can report
  as `NONE` for an App. Status UNCHANGED.
- **Why it is accepted rather than closed**: the obvious fix, refusing any sender GitHub marks as a bot,
  needs `sender.type` in `INT-WEBHOOK-PAYLOAD-SUBSET` and a new clause in `CONST-TRIGGER-AUTHOR-GATE`, and
  it would refuse a legitimate arrangement — an operator whose own review bot is *meant* to start jobs. It
  is also not obviously the right shape: the general problem is a spend loop between two automated actors,
  and `sender.type` is one narrow instrument for it. What bounds the risk meanwhile is real but partial:
  the spend caps (`REQ-SPEND-CAPS-MULTI-WINDOW`) put a ceiling on any runaway, dedup bounds re-delivery of
  the *same* review, and the trigger is opt-in — a deployment that never writes `review_submitted` has
  none of this. Stated in `SECURITY.md` so an operator meets it before arming, not on the bill.
- **What would close it**: evidence of the loop happening in practice, or a decision on the general shape
  (a bot-actor refusal, an operator allowlist of automated reviewers, or a per-trigger rate ceiling).

## OQ-021 — A review made only of line comments never fires, and the gate cannot tell why

- **Status**: `ACCEPTED RISK`
- **Position**: a Comment-type review submitted with inline comments and no summary arrives as
  `state: "commented"` with an empty `body`, which `no-review-body` refuses (issue #66). That is
  indistinguishable, inside the filter, from a genuinely empty review: the inline comments ride
  `pull_request_review_comment`, an event this project does not ingest, and the `pull_request_review`
  payload carries no count of them. `filter.mjs` is pure by contract, so it cannot ask.
- **Why it is accepted**: the alternative is paying for a container whose only instruction is an empty
  string, on every empty review, to serve a case that a maintainer can trigger deliberately by typing one
  line of summary. The narrower fix — refuse only when there are also no line comments — needs an API call
  from inside the gate, which would cost the purity that makes the security decision unit-testable
  offline (`REQ-TRIGGER-AUTHOR-GATE`). Note that `approved` and `changes_requested` reviews with inline
  comments **do** fire regardless of body, so this affects the neutral Comment verdict only, and
  `review.id` rides the job precisely so a flow can fetch the line comments in those cases.
- **What would close it**: ingesting `pull_request_review_comment` (explicitly out of scope in #66, one
  delivery per line comment), or upstream adding a comment count to the review payload.

## OQ-022 — injected skills are deliberately not AI-reachable

- **Question**: A trigger may inject skills from the worker host (`REQ-PER-TRIGGER-SKILLS`). Those flows
  can be started by the trigger, but never by a model: `DES-AI-TRIGGER-FLOW-GATE` reads the target repo's
  committed `.pi/skills` at a pinned sha, and an injected skill is not there, so a chain request or a
  `dispatch_run` naming one is refused as `no-skill`. Should that asymmetry ever close?
- **Status**: ACCEPTED, and it is the fail-CLOSED direction, so the risk of leaving it is nil. What it
  costs is an operator surprise rather than a hole, and the surprise has a sharp edge: an injected
  `SKILL.md` carrying `ai-trigger: allow` is never read, so the operator writes the opt-in and nothing
  honours it. Three surfaces now say so: `doctor` warns when it finds one (originally the only thing
  that would have told them), the topology badges the skill `injected-ai-trigger` (issue #54), and
  since issue #188 the config edge of a trigger naming an injected-only flow lands on the injected
  node itself — whose tip carries "never AI-reachable" — instead of a false red `no-skill`.
- **The sibling asymmetry, with the inversion stated** (issue #189): `run.command` triggers are ALSO
  trigger-reachable and never AI-reachable — a chain request carrying a `command` key refuses outright
  (`chain-command-refused`, before the charset check) and `dispatch_run` cannot express one — but where
  the injected-skill asymmetry FELL OUT of the gate's object-store read, the command one is BUILT at the
  two producers, because a command has no committed artifact a gate could read at all: its dispatch line
  is constructed from the reviewed `triggers.json`, not read from a `SKILL.md`, so default-deny cannot be
  a frontmatter read and must be a refusal (`DES-COMMAND-ENTRY-POINT`, `INT-OUTBOX-CONTRACT`). The
  closing shape below covers both asymmetries unchanged in spirit: an explicit allowlist in the reviewed
  `triggers.json` is the right form for either, and frontmatter is the right form for neither.
- **If it closes, NOT this way**: not by reading `ai-trigger: allow` out of the injected tree. That
  frontmatter is meaningful in a repo because a merge gated it; in a directory the operator can edit at
  runtime it gates nothing, and it would put the opt-in inside the very content the gate exists to
  authorize. The right shape would be an explicit allowlist in the reviewed `triggers.json` — the same
  reasoning `REQ-GLOBAL-PI-OVERLAY` gives for refusing repo-declared packages.
- **What would reopen it**: an operator wanting a chained follow-up to run an injected flow, which today
  requires committing that flow to the serviced repo.
- **Raised by**: issue #60.


## OQ-023 — a prepare-stage refusal is silent on the issue: RESOLVED (the refusal net, issue #969)

- **Question**: `unprotected-branch` and the spend refusals post a comment saying why nothing ran. A
  refusal raised inside `prepareWorkspace` does not: `sha-gone` has been silent since it shipped, and
  issue #60 added five more (`pi-too-large` and friends, `skills-dir-empty`). The requester sees a label
  applied, or a comment posted, and then nothing at all.
- **Status**: ACCEPTED for now, and noticed rather than designed: the ordering that makes these refusals
  free is what puts them past the point the processor's `comment` seam is wired for, so the silence is a
  consequence of `CONST-BUDGET-BEFORE-TOKENS` rather than a judgement about what is worth saying.
- **What bounds it**: every one of them is in the run record with its own reason token, and `doctor` now
  reports the `skills-dir-*` causes BEFORE anything fires, which is the earlier and better place to catch
  the misconfiguration. The `pi-*` ones need a repo change to trigger and are visible in the record.
- **What would close it**: threading the processor's `comment` seam into the policy branch at
  `processor.mjs`, which is a small change with one real question attached — a repo whose `.pi/` breaches
  a cap would then comment on EVERY delivery, so it wants the dedup the spend refusals already have.
- **Raised by**: issue #60, while adding the cap refusals that made the existing silence load-bearing.
- **Status, 2026-11-24**: **RESOLVED by issue #969.** The silence was wider than this row: the pickup's model
  selection and subscription refusals were silent too, and a label job's requester waited hours for a job that would
  never come. The refusal net (`DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK`) posts the reason catalog's sentence for every
  forge refusal before spend whose attempt posted nothing, these six included. The dedup this row asked for is the one
  the spend refusals have: one job per delivery, so at most one comment per delivery on the item that asked, and a
  cron job has no item. No store was added for more; a `.pi/` cap breach now says so on each delivery, which is the
  point.

---

## OQ-024 — the insights export's browser spawn is verified by reading, not by running everywhere

- **Question**: `/dispatch insights` (originally `graph html`, whose artifact issue #181 folded into
  the insights page) best-effort spawns the platform opener (`open`/`xdg-open`/`cmd start`)
  through the worker's shared `open-browser` module. The argv table is pinned per platform by unit
  test and the module is the same one `setup github` has shipped since issue #81 — but no CI runs a
  desktop session on all three platforms, so "the browser actually appears" is verified by reading
  and by field use, not by an automated end-to-end.
- **Status**: **CLOSED again (2026-10-21, #708): reopened by `/dispatch console` and closed by the local-session
  rule.** Before that, CLOSED: moot by design (2026-10-18, insights move to the console).
- **Reopened (2026-10-21, #708)**: the reopening condition below came true. `/dispatch console [page]` opens the
  console page in the browser (`insights` among the pages), through the same shared opener, so a spawn is back and
  "the browser actually appears" is again verified by reading, not by a desktop CI.
- **Closed again (2026-10-21, #708)**: the spawn is bounded tighter than the one this question first watched, so it is
  accepted rather than watched:
  - it happens only on a local session (`isLocalBrowserSession`): no `SSH_CONNECTION`, `SSH_CLIENT` or `SSH_TTY`;
    macOS or Windows, or `DISPLAY` / `WAYLAND_DISPLAY` elsewhere; and only for a TCP listener at a concrete address,
    never a socket (reached through a tunnel) or `<this host>`;
  - `--no-open` removes it, and a console the probe found stopped is not opened;
  - the URL is printed every time, before anything is spawned, and the opener swallows its own failure, so the worst
    case is still one manual click on a URL already on screen;
  - the one platform defect reading found is fixed and pinned by argv: Windows' `cmd /c start` cut a URL at its first
    `&` (a sign-in link `login/code#<code>&next=...` has one), so the opener runs `rundll32 url.dll,FileProtocolHandler
    <url>`, which parses no `&` (`worker/test/open-browser.test.mjs`).
  **What would reopen it**: a spawn outside these bounds (over SSH, without a display, for a socket), or a field
  report of a URL the opener mangles.
- **Closed (2026-10-18)**: there is no spawn left to verify. The static insights export is retired
  (`REQ-INSIGHTS-HTML-EXPORT`): `/dispatch insights` now prints the operator console's URL for the window, writes
  nothing and spawns no browser, and the panel's `i` key shows the same URL as a notice
  (`REQ-ADMIN-VIA-PI-EXTENSION`, `REQ-OPERATOR-CONSOLE-SCREENS` (e)). The printed URL was always the contract and the
  spawn a convenience, so dropping the convenience closes the residual rather than moving it. The shared opener
  itself, and its own unverified-by-CI residual, stay where `setup github` uses it; this question was only ever
  about the insights spawn. **What would reopen it**: a command that spawns a browser for the insights page again.
  The text below is the question as it stood, kept for the history.
- **Status, as it stood until 2026-10-18**: WATCH, on the `OQ-016` precedent (the sandbox `docker run -it` spawn carries the same
  shape of residual): the failure mode is cosmetic and self-announcing — the printed `file://` URL is
  the contract, the spawn a convenience, and a missing opener is swallowed by design with the URL
  already on screen.
- **What bounds it**: the spawn is skipped entirely (and said) over SSH and on display-less linux;
  `--no-open` removes it; a swallowed spawn failure costs the operator one manual click on a URL they
  already have.
- **What would close it**: a per-platform desktop CI job, which this project will not buy for a
  convenience spawn.
- **Raised by**: issue #54, while landing `REQ-GRAPH-HTML-EXPORT`; rescoped to the insights export
  by issue #181, which superseded that entry into `REQ-INSIGHTS-HTML-EXPORT`.

---

## OQ-025 — the topology's tier resolution carries the host-side approximation's residuals

- **Question**: Issue #188 made config-edge resolution tier-aware (`REQ-TOPOLOGY-GRAPH` (a2)): the
  graph now probes injected, overlay and staged tiers where this session can read them, softens to
  `skill-not-at-head` where it cannot, and reserves red `no-skill` for every-tier-checked misses. The
  probes are host-side approximations of what the loader will do in a container. Which residuals were
  accepted, and what would move each?
- **Status**: ACCEPTED, itemised, all display-only — the runner's `flow_not_loaded` line
  (`DES-FLOW-RESOLUTION-TWO-ADVISORY-LAYERS`) is exact where every entry below approximates, so each
  residual is bounded by a later, authoritative layer:
  (1) **dir-basename naming**: every non-repo probe names a skill by its directory, and pi names it
  `frontmatter.name || parentDirName` at the pin — a frontmatter rename can turn a would-be tier hit
  into a softened or red claim, never mint a false hit (the one direction that matters). Closing it
  means parsing frontmatter in three readers for a rename nobody has shipped; the runner line already
  catches the real thing.
  (2) **pointer blindness**: `POINTER_ENV_ALLOWLIST` deliberately excludes `PI_GLOBAL_PI_DIR`, so a
  wizard-launched console softens every overlay/staged question — including on a deployment that has
  no overlay at all, whose genuinely deleted flows now render amber rather than red. Deliberate: the
  session cannot distinguish the two nulls, and a false red on a wizard+overlay deployment is the bug
  class #188 exists to kill. Widening the allowlist is the close, and it is a reviewed policy edit
  (the pointer is wizard-written; adding a path var lets it aim the console's fs reads), not a bug fix
  to slip in.
  (3) **overlay/staged `ai-trigger: allow` is unbadged**: the readers are existence-only, so the
  OQ-022-shaped silent no-op in those two tiers gets no orange badge — the tier tips carry the
  categorical "never AI-reachable" instead, which is the user-facing truth. A badge would need either
  frontmatter parsing plus a reused flag whose name says "injected", or a new flag the closed
  vocabulary forbids. Doctor stays the deeper surface.
  (4) **forge flows in non-repo tiers stay unverified**: a forge trigger's repo is unreadable from
  this host and outranks every readable tier, so even an overlay hit renders dim-unverified — the
  issue's own NOT-proposed list, restated here as accepted.
  (5) **malformed stage manifest reads as nothing-staged**: `readStageManifest` yields null for
  absent and malformed alike, and the display treats both as an empty tier, while the worker's job
  path keeps last-known-good on a torn read — a transient window where the graph is redder than the
  jobs. Bounded by the manifest being operator-written and the window being one re-stage.
  (6) **repo-tier truncation predates**: a folder listing over `maxSkillsPerFolder` can still red a
  flow past the cap — the pre-#188 behaviour, banner-covered ("skill enumeration truncated"), while
  the three NEW tiers' truncated listings read as unknown and soften. Aligning the repo tier is a
  one-line change waiting on anyone actually running 64+ top-level skills in one folder.
- **What would reopen it**: a real deployment hitting (2) hard enough that operators ask for the
  pointer to carry the overlay path — that is the allowlist review, not a topology change.
- **Raised by**: issue #188.

---

---

## OQ-026 — An allowlist cannot enumerate what a flow reaches

- **Status**: **ACCEPTED RISK** — the successor to `OQ-004`'s residual, opened by closing it.
- **Position**: `CONST-EGRESS-POLICY-IN-THE-ARGV` bounds a job to a list of hostnames. The list ships with
  the three a job cannot work without (the provider, the forge, the registry) and is otherwise the
  operator's. **What a job actually reaches is a property of the flows an operator wrote**, and nothing in
  this project can enumerate it: a flow that browses, calls an API someone added, or installs from a private
  registry reaches hosts nobody listed. `docs/egress.md` says so in those words rather than implying
  coverage.
- **Why it is a risk row and not a constraint**: the same reason `OQ-004` was one. A constraint promising
  that the allowlist is complete would ship unenforced, and there is no mechanism by which this project
  could enforce it -- "which hosts do your flows need" is not a question a worker can ask. Naming it here
  is honest; naming it in the constitution would teach readers that the constitution is aspirational.
- **What it costs when it bites**: a job that reaches an unlisted host is refused **by the proxy, mid-run**,
  not pre-spend. The gate in front of the container proves the policy is *present*, never that it is
  *sufficient*, and the distinction is stated in `REQ-EGRESS-ALLOWLIST` rather than left to be discovered.
  So this is the one egress failure that still costs a budget slot, and a browsing flow is the case most
  likely to find it.
- **What bounds it meanwhile**: `doctor` proves both directions of the policy on demand and names the
  provider and the forge specifically; the proxy's own log records every `TCP_DENIED`, which is where the
  missing host appears by name; and `PI_EGRESS=0` is a one-line, fully-documented way back to the prior
  posture while an operator works out what a flow needs.
- **What would close it**: a per-trigger declaration of the hosts a flow needs, checked pre-spend against
  the running policy -- which needs a place for a flow to declare them that is not the serviced repo (a
  repo naming where the agent may send the operator's credentials is `DES-AI-TRIGGER-FLOW-GATE`'s refusal,
  one layer over). Until then, an operator reading their own deny log is the mechanism.
- **AMENDED 2027-01-01 (#1876)**: for a project whose hosts nobody can list beforehand a person can open every public site (`REQ-EGRESS-ANY-SITE`). It does not close this row: it gives up the list for that project, by a person's decision, and keeps
  only the blocks and the bound on this host's network.
- **What would REOPEN `OQ-004` rather than this row**: a documented exfiltration the allowlist would have
  stopped and the credential bound did not.
- **Raised by**: issue #202, on closing `OQ-004`.

## OQ-027 — A resolver's exit code is a convention we cannot enforce

- **Status**: **ACCEPTED RISK** — opened by `REQ-TRIGGER-SECRETS`.
- **Position**: A secret resolver is an operator-written script, and `INT-RUNNER-EXIT-CODE-PROTOCOL` asks it
  to distinguish "the reference is wrong" (exit 2, refuse) from "I could not reach my manager" (exit 1,
  retry). Nothing enforces that. Most CLIs exit 1 for everything, so the common resolver
  (`exec op read --no-newline "$1"`) reports a genuine typo as retryable.
- **Why it is a risk row and not a defect**: the failure is bounded and cheap. A wrong reference under an
  exit-1-for-everything resolver costs ONE extra attempt (`attempts: 2`, 60s backoff, one further vault
  read) and then refuses with the same message. The alternative default, treating every nonzero exit as
  determinate, loses a delivery outright whenever a vault blips, and a webhook does not redeliver itself.
  One wasted vault read beats one dropped job.
- **What it costs when it bites**: a doubled resolver call and a delayed refusal, never a wrong value: exit
  0 is still the only path that yields one.
- **What bounds it meanwhile**: `docs/secrets.md` states the two codes in the worked example's own comments,
  which is where an operator writing their first resolver actually reads.
- **What would close it**: nothing this project can do alone. A probe that distinguished the two without
  trusting the exit code would have to interpret the resolver's stderr, which `image-preflight.mjs` refuses
  for its own reasons ("the wording differs across CLI versions and platforms, and a mismatch would turn a
  transient daemon blip into a permanent un-retried refusal").
- **Raised by**: issue #225.

## OQ-028 — Every container env value is in the HOST's argv

- **Status**: **CLOSED 2026-11-28 on Docker and Podman (issue #1114), with the residuals the last bullet names**;
  closed on `openshell` and `openshell-bind` since #684 and #704 part 3. Until then an ACCEPTED RISK, pre-existing,
  and named here because `REQ-TRIGGER-SECRETS` made it matter more.
- **Position**: `buildDockerRunArgs` passes each variable as `-e NAME=VALUE`, so under a default `hidepid`
  any local user can read the provider key, the minted forge token and now a resolved vault value from
  `/proc/<pid>/cmdline` for the container's lifetime.
- **Why it is a risk row and not a constraint**: it is a property of `docker run`, not a choice this project
  made, and the alternatives all trade it for something worse. `--env-file` writes the same values to disk;
  passing them on the container's stdin would require the runner to read them before pi starts and would put
  them somewhere a compromised runner could re-read.
- **What it costs when it bites**: a local user on the worker host reads a credential. That user can already
  read `/proc/<worker-pid>/environ`, so the marginal exposure is the per-job values rather than the
  deployment's own.
- **What bounds it meanwhile**: the worker host is trusted by construction (`SECURITY.md`'s "Who this is
  for"), and `CONST-TOKEN-SCOPED-PER-JOB`'s Acceptance now scopes its "never written to argv" clause to the
  CONTAINER's argv rather than claiming what is not true of the host's.
- **What would REOPEN it** (the `OQ-014` precedent: a closed row's close condition is replaced by its reopen
  conditions; it read "`OQ-011`'s secrets-injecting proxy, which would take the provider key out of the container
  entirely and could take resolved secrets with it", which still describes the agent-side half): a credential value
  on a docker or podman client's argv under a name the rule sends bare, which the builder's tests and the pre-spawn
  check exist to stop; a CLI release that acts on a variable outside `CLIENT_ENV_GUARD` that a credential could be
  named, so a job's value would steer the client; a docker or podman CLI that stops filling a bare `-e NAME` from
  its own environment (the variable would then be absent from the container, loud rather than leaked); or a venue
  that builds a `docker run` or `podman run` argv without the client env.
- **AMENDED 2026-10-18 (issue #680): that proxy is now admitted for a venue that declares its own layer
  (`CONST-VENUE-EGRESS-LAYER`), so this row closes THERE once #684 ships, and nowhere else.** On the planned
  `openshell` venue the worker builds no `docker run` argv, and the policy layer of #684 hands the job only
  placeholders: the real provider key, the minted forge token and a resolved vault value stay in the venue's
  supervisor and are never in the container's argv or environment, so `/proc/<pid>/cmdline` on the host reads a
  placeholder. Until #684 ships nothing changes, and a layer venue that cannot hold a value is refused before spend
  rather than falling back to `-e NAME=VALUE`. The exposure does not vanish, it moves: the values now live in a
  vendor process, whose compromise is `OQ-047`'s. **Docker and Podman are unchanged**: `buildDockerRunArgs` still
  passes every value as `-e NAME=VALUE`, and the status stays ACCEPTED RISK for them.
- **AMENDED 2026-10-19 (#684 part 2): CLOSED on the `openshell` venue.** Every secret of the job's environment goes
  into a per-job OpenShell provider, created with `--credential NAME`, which reads the value from the CLI child's own
  environment, so it is on no argv: not the exec's (`--env` carries no secret name), not the provider's, and not
  written to a file (the profile names the secrets only). The sandbox's environment holds placeholders, so
  `/proc/<pid>/cmdline` and `environ` inside it read a placeholder. A job with no network rule gets no provider and its
  secrets reach nothing rather than falling back to `--env`. What remains on that host is the CLI child's
  `/proc/<pid>/environ` for the seconds `provider create` runs, readable only by the worker's own uid (and root),
  which already holds every one of those values; the exposure that moved is `OQ-047`'s. **Status: ACCEPTED RISK for
  Docker and Podman, UNCHANGED; closed for `openshell`.**
- **AMENDED 2026-10-19 (#704 part 2): widened by the count on Docker and Podman.** A project secret bundle
  (`DES-PROJECT-SECRET-BUNDLES`) puts every variable of the project's environment into the job, so a bundled job's
  host argv carries up to 64 more `-e NAME=VALUE` elements than its trigger named, and they are whatever the
  operator's manager holds at the job's start rather than fields the reviewed file lists. The mechanism, the
  readers and what bounds it are unchanged; the quantity is not, and `docs/secrets.md` (Recipe D's traps) and
  `SECURITY.md` say so. On the openshell venues the bundle's values take the `run.secrets` path, so the closure above
  holds for them. **Status: ACCEPTED RISK for Docker and Podman, UNCHANGED.**
- **AMENDED 2026-10-20 (#704 part 3): RE-OPENED on the `openshell` venues for a bundle's PLAIN variables, and only
  them.** The sentence just above ("the bundle's values take the `run.secrets` path") is CORRECTED: part 2 refused a
  bundled job there instead, and part 3 gives a bundle two paths. A variable the bundle's `endpoints` binds to a host
  is a provider key, by `--credential NAME` from the CLI child's environment, so the closure holds for it. Every other
  bundle variable is a value the agent reads by design, and it reaches the sandbox as `openshell sandbox exec --env
  NAME=VALUE`, on that CLI's argv for the exec's lifetime, readable from `/proc/<pid>/cmdline` by any local user under
  a default `hidepid`, as `-e` is on docker's. **Measured at the pin** (OpenShell v0.1.4, `5a7728c`): the exec's
  `--env` takes `KEY=VALUE` only, refusing a bare `KEY` ("--env expects KEY=VALUE",
  crates/openshell-cli/src/commands/common.rs `parse_key_value_pairs`, through `parse_env_pairs`), and the exec has no
  env-file flag (crates/openshell-cli/src/main.rs `SandboxCommands::Exec`); the bare form that reads the CLI's own
  environment exists only for `provider create --credential KEY` (main.rs: "Provider credential pair (`KEY=VALUE`) or
  env lookup key (`KEY`)"); `sandbox create --env` is the same `KEY=VALUE` flag and would also keep the values in the
  gateway's sandbox spec. The gateway further refuses an exec value with a NUL, LF or CR or over 32 KiB
  (crates/openshell-server/src/grpc/validation.rs `validate_exec_request_fields`), which the venue turns into a
  pre-spend refusal (`openshell-bundle-unpassable`) rather than a failed exec. **What bounds it**: the same as on
  docker (a trusted worker host), plus a narrower set: only the variables the operator left out of `endpoints`, and
  the operator can move any of them into it to take it off the argv. **What would close it**: an exec that reads env
  from its own environment or a file (an upstream change, checked at each OpenShell bump), or the runner reading the
  plain values from a file uploaded beside `/job` (a job-image change). **Status: ACCEPTED RISK for Docker and Podman,
  UNCHANGED; on `openshell` and `openshell-bind` CLOSED for every credential the provider path carries and ACCEPTED
  RISK for a bundle's plain variables.**
- **AMENDED 2026-10-20 (#704 part 3, review round 1): CLOSED again on `openshell` and `openshell-bind`.** The bullet
  above is SUPERSEDED. Review found the exec's `--env` worse than argv exposure: the gateway puts an exec's env pairs at
  the head of the remote command and logs its first 120 characters at INFO (crates/openshell-server/src/grpc/sandbox.rs
  `build_remote_exec_command`, `stream_exec_over_relay`, the interactive path), so a plain value reached the gateway's
  journal. Plain bundle variables now travel in a 0600 file in the job directory (`bundle-env.json`), uploaded with the
  job's inputs in copy mode (tar over the sandbox's SSH, crates/openshell-cli/src/ssh.rs) or bound read-only in bind mode,
  read by a runner declaring `bundleEnvFile` into its own environment, and removed from the host at teardown; the exec
  carries only `PI_BUNDLE_ENV=1`. So no bundle value is on any host argv or in the gateway's log on these venues. What
  remains: the file on the worker host for the job's lifetime, in the worker's own 0700 job directory, readable by the
  worker's uid (which holds every value anyway) and root, the exposure the job directory's other inputs already have.
  **Status: ACCEPTED RISK for Docker and Podman, UNCHANGED; CLOSED for `openshell` and `openshell-bind`.**
- **CLOSED 2026-11-28 (issue #1114) on Docker and Podman.** The form this row never weighed (it rejected `--env-file`
  and stdin) closes it: a bare `-e NAME`, whose value the docker CLI and `podman run` read from their own environment,
  which the repository already relied on for `VALKEY_PASSWORD` (worker/src/valkey-auth.mjs -> valkeyDockerRunArgs).
  One function decides each entry of the closed map (worker/src/docker-run.mjs -> jobEnvArgs): a name stays `-e
  NAME=VALUE` when it carries no secret (`isNonSecretEnvKey`, the redactor's list), is an egress variable, `TERM` or
  `TMOUT`, has the empty value, is one the client acts on itself (`CLIENT_ENV_GUARD`, matched without regard to case:
  `HOME`, `PATH`, the proxy family, `DOCKER_*`, `CONTAINER_*`, `CONTAINERS_*`, `SSH_*`, `LD_*` and the rest), is not a
  name a shell can spell, or differs from another key of the map only by case and is not that group's upper-case
  spelling; every other name is bare. Every name the worker writes itself (the minted token's, the provider
  credential's) is upper case, so it is bare even beside an operator's twin of it. The run's client is spawned with
  this process's environment, minus every key whose upper-case form is a bare name's, plus the job's value for each
  bare name (`jobClientEnv`), so the closed map holds: no host value fills a bare name, on any platform. Before the
  spawn `assertJobEnvArgv` reads every token but the last (the image) and holds its env flags to that answer exactly,
  in order, with each bare name's value the job's in the client's environment: a credential's value on the argv, a
  credential dropped from it, an entry the map does not hold, a wrong value, a fused `-eNAME` and a dangling `-e` are
  refused and nothing spawns. It checks env flags only. openshell's exec carries no bare name and spawns as before.
  **What remains, named**: (1) the client's and its children's `/proc/<pid>/environ` for the job's lifetime, readable
  by the worker's own uid and root, which already read the worker's; (2) Docker Desktop's backend log, which writes
  the container create request, environment included (measured for doctor's gh probe, worker/src/doctor.mjs,
  2026-10-02); (3) `docker inspect` and `podman inspect`, which show a container's environment to whoever reaches the
  daemon or the rootless account; (4) an operator's credential the rule keeps inline stays on the argv: one whose name
  the guard holds, one no shell can spell, or one that differs only by case from another name of the job and is not
  the upper-case spelling (a run secret or forwarded `github_token` beside the minted `GITHUB_TOKEN`, which itself
  stays bare), each said by name in the job's `secret_env_on_argv` log line and in doctor's argv line for the names
  this deployment configures (a bundle's names exist only when a job resolves it); (5) a forwarded proxy URL with
  `PI_EGRESS=0`, which stays a value because the client reads the proxy variables itself. A remote Podman service is
  refused by the venue (`podman-remote`), so the remote residual is only the one `credentialTransit` already names: a
  redirect landing between the per-job endpoint read and the spawn, where the values ride the create request to
  another machine as they always did. **Status: CLOSED for Docker and Podman, with residuals (1) to (5); CLOSED for
  `openshell` and `openshell-bind`.**
- **Raised by**: issue #225.

## OQ-029 — A held job's WAKE has no authorizing actor, and the moment picks the commit

- **Status**: **ACCEPTED RISK** — opened by `REQ-WAIT-FOR`.
- **Position**: `CONST-TRIGGER-AUTHOR-GATE` requires a job to start "only on the say-so of an actor with
  write access or above". Until `run.waitFor`, the say-so and the start were the same moment, so gating the
  first gated the second. A held job separates them: a maintainer's label authorizes the run, and whoever
  clears the condition chooses when it begins. That person may hold no permission on the repository — the
  obvious case is a Jira user moving a ticket to Done — and the moment is a capability rather than a
  detail, because `prepare-github.mjs` resolves the default-branch SHA **fresh at run**. Choosing the
  instant chooses the commit that gets cloned, which may include merges the approver never saw.
- **Why it is a risk row and not a defect**: what a third party supplies is a MOMENT, not a job. Nothing
  about a wait widens who may cause a job to exist; the author gate runs, unchanged, before the field is
  ever read. The condition itself is operator-authored in the reviewed file, a payload cannot supply one,
  no model-callable tool can write one, and a `profile` selects only among executables the operator
  declared in their own environment. So the person who authored the waiting always had write access.
- **What it costs when it bites**: a job that was approved against `main@abc` runs against `main@def`, up
  to the maximum hold later. For the motivating uses (wait for a deploy, wait for a ticket) that is
  usually the POINT — the operator wants the newer commit. It is wrong when the approval was of a specific
  state rather than of the work.
- **What bounds it meanwhile**: the ceiling on the condition -- `PI_WAIT_AFTER_MAX_MS` (30 days by default)
  for an instant, `PI_WAIT_MAX_MS` (24 hours) for a polled hold. They are deliberately different numbers,
  so the bound on this residual is whichever applies to the condition an operator actually wrote, and for
  the free tier it is the LARGER of the two. Also: the poller and the webhook paths share this gate, so no
  path is worse than the others.
- **What would close it**: pinning the SHA at enqueue for a job that can be held. `queue.mjs` refuses a
  `sha` field today because "baking a possibly-stale sha here would only race the branch head" — true for
  a queue measured in seconds, and inverted for a hold measured in days. Closing it means making that
  refusal conditional on the job being holdable, and deciding what a pinned SHA that has since been
  force-pushed away should do.
- **AMENDED 2026-11-28 (#1126), dated requests (`REQ-DEFERRED-START`)**: the moment can now come from the REQUESTER as
  well, by a `pi:after:` label, `after <instant>` in a phrase comment, or the console's Run after, so the second bullet's
  "the condition itself is operator-authored" is no longer the whole of it. What it widens and what holds: the moment
  comes only from an actor the author gate already admits (whoever may apply the job label, or write the phrase comment,
  or sign in to the console as a person), never from a model-callable tool (`dispatch_trigger_fire` and `dispatch_rerun`
  refuse `after`) and never from a stranger's payload, which the gate drops before the date is read. Its bound is its
  own ceiling, `PI_DEFERRED_START_MAX_MS` (60 days by default), so for a dated job the drift is up to 60 days, the
  largest bound in this row. What NARROWS it: at the date the job reads its item once, starts against its title and body
  as they are then, and ends when its job label or its date label is gone (a label request), so the approval is checked
  again against the item at the moment it runs, which the `run.waitFor` hold never did. The commit is still resolved at
  the run, so the pinned-SHA closure above is unchanged.
- **Raised by**: issue #230.

## OQ-030 — A wait profile's exit code is a convention we cannot enforce, and its checks are a cost nothing meters

- **Status**: **ACCEPTED RISK** — opened by `REQ-WAIT-FOR`. `OQ-027`'s twin, one participant over.
- **Position**: `INT-RUNNER-EXIT-CODE-PROTOCOL` asks an operator's wait check to distinguish four answers:
  cleared (`0`), never (`2`), not yet (`3`) and could-not-tell (`1`). Nothing enforces that, and `OQ-027`
  already records why the three-code version is unenforceable — most CLIs exit `1` for everything.
  Four codes is a wider convention to get wrong, and `3` in particular is a code almost no tool emits, so
  the honest expectation is that most checks will only ever produce `0` and `1`.
- **Why it is a risk row and not a defect**: the default mapping is the safe one, and it is safe by
  accident in the operator's favour. The naive one-liner (`... | grep -q ...`) exits `1` when its pattern
  is absent, which this protocol reads as could-not-tell and therefore HOLDS — the same behaviour a correct
  `3` would have produced. A check that never learns to emit `3` still works; it is merely counted as
  faulting while it does.
- **What it costs when it bites**: a check that is permanently broken rather than merely unanswerable looks
  identical for `PI_WAIT_MAX_FAULTS` consecutive attempts. After that it terminates as `wait-unanswerable`
  naming the profile, which is the difference from `OQ-027`: there, a wrong code costs one extra vault read;
  here, without the fault bound, it would have cost a full maximum hold and a message blaming the condition
  rather than the script. The bound is what keeps this a risk row.
- **What bounds it meanwhile**: the fault count and its terminal reason; the per-job check count; and
  `docs/wait-for.md` stating the four codes in the worked example's own comments, which is where an
  operator writing their first check actually reads.
- **The capacity half, which is this row's other face.** A check costs wall-clock a worker would otherwise
  spend running jobs, and nothing in the spend system can see it: `CONST-BUDGET-BEFORE-TOKENS` counts
  container starts, so a gate that starts none is invisible to every ceiling this project has. The lease
  bounds it — one check at a time by default, held below `PI_CONCURRENCY` — but a bound being HIT is not the
  same as a bound being enough. At the shipped defaults (one slot, a 10s timeout) capacity is about 0.1
  checks per second, while N held jobs at the 15-minute backoff ceiling demand N/900 per second: demand
  overtakes capacity near **N = 90**. Past that the effective re-check period stretches, and the stretch is
  invisible everywhere except the `wait_capacity_exceeded` log line the lease raises once per run of
  denials. It is a degradation rather than a hang — a starved job stamps its hold clock on the first denial
  and terminates at the maximum wait naming the deployment's capacity rather than the condition — which is
  why this is a risk row and not a defect.
- **A health target's probe is the third script of this kind (AMENDED 2026-12-24, #1316).** It answers a number and not a code, so
  no answer of it can be read as another: `{"value": n}` and exit 0, or the target is unknown. What cannot be enforced is that the
  number is true. A probe that prints 0 when its own source is down says that a target is met, and closes its issue after
  `closeAfter`; `docs/watch.md` says to fail instead. Its cost is bounded and unmetered as a check's is: 30 seconds a target, four at
  once, 16 a source, once an interval of at least 15 minutes.
- **What would close it**: nothing this project can do alone, for `OQ-027`'s stated reason — the
  alternative is interpreting the check's stderr, which `image-preflight.mjs` refuses for its own reasons
  and which this contract refuses more strongly still, since a check's output is a third party's text. The
  capacity half would close differently: by metering checks the way container starts are metered, which is
  a spend-system change rather than a wait-system one.
- **Raised by**: issue #230.

## OQ-031 — A local folder path is not an identity, so two hosts can both claim one

- **Status**: **ACCEPTED RISK** — opened by `REQ-MULTI-HOST-COORDINATION`.
- **Position**: routing sends a local job to the host whose filesystem has its `run.folder`, and the
  one-job-per-folder mutex stays an in-process count because that host is the only one that runs it. Both
  rest on a folder existing on exactly one machine, and nothing enforces that. `/srv/site` on two hosts is,
  in the common case, two independent checkouts sharing a layout convention -- which is fine, and is why
  neither host may treat them as one. But if they ARE the same tree over a network mount, both hosts serve
  it, both install its cron scheduler on their own queue, and the mutex that exists to stop two agents
  editing one working tree spans neither of them.
- **Why it is a risk row and not a defect**: it is a pre-existing multi-host hazard this issue makes
  REACHABLE rather than one the design introduces. Routing neither concentrates nor scatters such a job:
  each host serves it locally and never consults the registry about it. And it needs a deliberate act, an
  operator exporting one working tree to two machines, which is the same act `run.replicas` is refused for
  on the same reasoning.
- **What would close it**: a filesystem IDENTITY rather than a path. Device and inode would do it on one OS
  and not portably; a marker file inside the folder would work and is a write into a directory the operator
  owns, which this project does not do lightly. Either is a design decision rather than a tweak.
- **What bounds it meanwhile**: the registry can SEE it. Two hosts publishing the same folder key is
  detectable, and nothing yet detects it; that is the cheap first move whenever this is picked up.
- **Raised by**: issue #57.

## OQ-032 — Forge jobs that bind a host-local resource are still not routed

- **Status**: **CLOSED** — the receiver routes them (issue #57). Kept for the argument, which the design still rests on.
- **Position**: #57's Gap 2 exempted forge jobs because their workspace is a fresh clone. Two later issues
  retracted that. A trigger carrying `run.secretsProfile` needs its resolver on whichever host pops it
  (#225); one carrying `run.waitFor` needs the check script there (#230). Both refuse pre-spend, both
  refusals are RETURNED and never retried, so the same trigger succeeds or fails depending on which worker
  took the delivery -- permanently, and reading like a configuration error rather than a placement one.
- **Why it is still open after the placement slice**: routing happens at ENQUEUE, and forge deliveries are
  enqueued by the RECEIVER. Routing them means the receiver reads the registry and picks a queue, which is
  a receiver change and so a receiver release. The worker-side half (cron, chained children, the CLI and
  `dispatch_run`) is done and is the majority of the risk, because those are the jobs that genuinely cannot
  run anywhere else.
- **What bounds it meanwhile**: declaring the same profiles on every host, which `docs/secrets.md` and
  `docs/wait-for.md` now say plainly. A deployment that does so has no exposure at all.
- **What closed it**: the receiver reads the host registry at enqueue and picks a queue, exactly as this
  row predicted. Each worker publishes the NAMES of the secret and wait profiles it declares (`caps` on its
  registry row, names only, never the resolver paths behind them), and `capabilities.mjs` owns the rule so
  the worker's refusal and the receiver's routing cannot drift apart.
  The rule ABSTAINS in four cases and every one lands on the previous behaviour, which is what makes it
  safe in front of every delivery: the job binds nothing; every live host can serve it, where the shared
  queue is strictly better because it load-balances; no host can serve it, where the existing pre-spend
  refusal is the honest answer and already names what to fix; or no capable host has a queue of its own and
  the registry could not be read. The receiver caches the read for five seconds with a single in-flight
  request, so a delivery burst costs one read rather than one per delivery, and it caches the FAILURE too.
  A host must be BEATING to attract routed work rather than merely unexpired: the 90s TTL is a crash
  backstop deliberately set at six missed beats, while a job routed onto a stopped host's queue waits for
  that host to return, so routing uses three beats instead.
- **AMENDED 2026-10-19 (#704)**: a job binding `run.secrets` with no `run.secretsProfile` resolves through the
  `default` profile and is now routed as needing it (`s:default`); before, only the explicit field was a need, so
  such a job was never routed. A host's `caps` now names the overlay profiles it would resolve too (inside
  `PI_SECRET_RESOLVER_ROOTS`, read per beat) and no secret profile while a name is declared in both sources.
  Such jobs are now routed, so the residual above (a job routed onto a host that stops waits for it to return)
  now covers them too. The rule still routes only to a host advertising every need, but on a mixed fleet an
  older worker serving `default` from its overlay does not advertise it, so a job that also has a second need
  (a `run.waitFor` profile only that host declares) loses the route it had and takes the shared queue, where a
  host without the profile can pop it and refuse. **Upgrade the workers before the receiver** (and the console,
  whose re-run routes by the same rule).
- **AMENDED 2026-12-23 (#1321)**: a job that names a venue (`run.backend`) or labels (`run.requires`) is placed by the same
  rule with the same four abstentions, as `b:` and `l:` needs (`REQ-MACHINE-LABELS`, `INT-HOST-REGISTRY-CONTRACT`); before, a venue
  only some hosts bless was a coin toss that refused the job. A job that asks for neither is placed byte for byte as before.
  On a fleet where some live worker publishes no venue, a venue is not judged at all. **Upgrade the workers before the
  receiver and the console**: with every worker first, no job goes to a host for having said more than another. **The jobs a
  worker starts by itself are placed by it too** (a follow-up, a roadmap drive's start, a review), one function for all
  (`job-placement.mjs`). They went to the shared queue whatever they needed, a secret or a wait profile included, so on a fleet
  where one host has the profile a follow-up or a drive start could be refused by another: that gap is closed with it. A
  review carries no profile. A queue's own dedup is what keeps such a job from being paid for twice, and it holds on one queue
  only, so the queue is written on the claim before the job is added, a later try adds where the claim says, and a claim
  whose host is gone waits and says so. While a worker of an earlier release is live they go to the shared queue, the only one it
  looks on.
- **Deliberately NOT routed either way**: `run.resume`. A session key is `sha256(kind, repo, ref)`, and the
  store itself records that it is "not random... anyone who knows the repository and the branch can compute
  it" -- so publishing keys to route on would disclose which repositories and branches a deployment works
  on, more than everything else in the registry combined. A resume that lands on the wrong host cold-starts
  and says so in the record; the answer there is a shared session store, not a routing token.
- **Raised by**: issue #57.

## OQ-033 — The scheduler stall counter is one counter for the whole fleet

- **Status**: **CLOSED** — not by namespacing the counter, which would have been wrong, but by fixing the two defects underneath it (issue #267). Kept for the corrections.
- **Position**: `pi-dispatch:sched-stalls` is a HASH keyed by `schedulerId` alone, with no host and no
  queue in the field name. Two hosts running the same cron trigger therefore share one counter and one
  `hdel`. This was unreachable while there was one worker; it is reachable now, and it is reachable in both
  directions. Two hosts each stalling twice trip a threshold of four that neither one crossed, and one
  host's successful run clears a count the other host earned.
- **Why it was not fixed here**: the field name is the counter's identity, so changing it resets every live
  count in every running deployment on upgrade. That is a defensible thing to do deliberately and a bad
  thing to do as a drive-by inside a slice about something else.
- **What bounds it meanwhile**: the stall guard is a MONEY backstop against a scheduler that fires and
  never completes, and both error directions are bounded and loud. Tripping early tears down a scheduler
  and logs it; clearing early costs at most one more stall before the next trip. Neither spends.
- **What actually closed it, and TWO CORRECTIONS to the row above.** Both of this row's supporting claims
  were wrong. *"The panel already sums a HASH"* is false: `dashboard.ts` did a direct `[t.id]` index, never a
  sum. *"Changing it resets every live count in every running deployment"* is false in the strongest way --
  there have never been any live counts, because `start.mjs` called `guard.onStalled(...)` while
  `makeStallGuard` returns the listener itself, so every stall threw a `TypeError` and the money backstop
  never counted one from the day it was wired.
  The namespacing this row proposed is also still refused, on the reasoning recorded when it was declined as
  a standalone change: the counter's subject is the SCHEDULER, and in the reachable multi-host case both
  workers drain one queue and BullMQ dedups to one scheduler, so pooling is correct. Namespacing by host
  would require N stalls on ONE host, doubling the paid re-runs before the backstop fires.
  What was really wrong was the WINDOW, not the field: one `EXPIRE` on the whole hash meant any scheduler's
  stall pushed every other scheduler's count forward. Each scheduler now counts under its own key with its
  own expiry, which is per-entity by construction rather than by bookkeeping.
- **Raised by**: issue #57. **Closed by**: issue #267.


## OQ-034 — The failure hook's exit code and delivery are conventions we cannot enforce

- **Status**: ACCEPTED -- the same residual `OQ-027` (a check's exit codes) and `OQ-030` (a resolver's)
  carry, arriving at the third operator-command seam (issue #288, `PI_ON_FAILURE`).
- **Position**: the hook's exit code is logged (`on_failure`, key set `{ jobId, code, detail }`) and
  published for display through `INT-HOOK-RUNS-KEY` (#775); nothing decides on it, because nothing flows back -- a hook fault must not be
  able to flip a job's outcome (`CONST-RETRY-INFRA-ONLY`). Consequently a broken script loses
  notifications with that one log line and best-effort display history as evidence, and delivery is at-most-once best effort: a
  whole-deployment death in the instant between the terminal transition and the listener loses the
  notification (a single crashed worker does not -- the stall path fails its job at the next pickup and
  the observing worker's listener fires). Persisting pending notifications was rejected in
  `DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK`: a store to dedup a lost push costs more than the loss.
- **What would reopen it**: an operator asking for delivery guarantees or for the hook's exit code to
  mean something -- either is the moment this stops being a convention and becomes a transport, which is
  the thing `REQ-OPERATOR-FAILURE-NOTIFICATION` promises never to grow in-tree.

## OQ-035 — failedReason is a bounded string channel, not a classified one

- **Status**: ACCEPTED (issue #289, which gave the failed set its first surface).
- **AMENDED (issue #337, 2026-09-21; widened again at #367, 2026-09-22)**: the belt is no longer
  `failedReason`-only, and it is no longer RUN_DETAIL-only either. EVERY pane that prints a record applies
  the same class through one helper -- `cellOf` in the framed panel (LIST, RUN_DETAIL, HELD, HELD_LIST and
  its armed cancel question, FAILED) and `cell` in `render.mjs` for the plain-text twins a non-TTY panel
  and the unframed degrade use, which is the path a belt living inside the frame builders misses entirely.
  It started at RUN_DETAIL because that pane renders `reason`, `host`, `backend`,
  `target`, `flow` and other runs' job ids, and this row's own argument for leaving them alone was that
  the record's fields are a fixed enum written by the worker. That is still true and is still why this is
  belt-and-braces rather than a boundary: what changed is the judgement that a terminal-controlling byte
  should not depend on every future write site holding the enum, when one scrub inside one `show()` holds
  it structurally. The `failedReason` cap is unchanged; its CLASS is not, and that is recorded here rather
  than left in a diff: `scrubReason` shares `scrubControl`, so widening the renderer's class widened this
  belt's too, from C0 + DEL to C0 + DEL + C1 (and again under issue #402). No `failedReason` this project can produce contains a C1
  code point (it is a worker throw's message, decoded as UTF-8), so nothing observable moved -- but a
  contract that moved without a row is the gap this project's own rule exists to close.
  **Issue #337 asked whether the class needs C1, and the answer turned out to be already written down.**
  This project has TWO control-byte classes, not one: `triggers.mjs`'s VALIDATOR is C0 + DEL and decides
  whether an operator-authored file is acceptable, while `panel.mjs`'s class was C0 + DEL + C1
  (WIDER SINCE, under issue #402, where it also became a PREDICATE rather than a regex: `interpreted` asks
  what a code point draws, so it holds the bidi controls, everything invisible, every blank a reader cannot
  tell from a space and the line and paragraph separators, and it excludes what composes a neighbouring
  glyph),
  is derived from properties since issue #402, and already backs `clip`
  -- so the PLAIN and ASCII render paths have been stripping C1 out of these same rows all along. The
  renderer's own scrub was therefore the outlier rather than the convention, and a themed row and a plain
  row of the same record went through different classes depending on which file the pane used. It is now
  the wider one, and `style.mjs`'s frame titles with it. The terminal argument for leaving C1 alone was
  available and is not what this rests on: a JavaScript C1 code point leaves Node as two UTF-8 bytes and
  most modern terminals do not read that back as CSI, but "most" is doing real work there (xterm has
  `allowC1Printable` precisely because it does), and matching code the project already shipped is a
  better answer than a claim about terminals nobody here has measured.
- **Position**: the FAILED panel section renders `failedReason` -- the message of the error the WORKER
  itself threw. The known payload-bearing sources were fixed at their sites in the same slice
  (`branch.mjs` answers with a type instead of the forge-payload value; `prepare-local.mjs` basenames
  its path), and the display path wears a belt (control bytes REPLACED WITH SPACES -- one column each for
  the C0/DEL/C1 members this said when it was written, and NOT for every one issue #402 added: the renderer
  draws all but 19 of that class as nothing, so a substituted line is wider than the raw one and every
  measurement site scrubs BEFORE it measures rather than relying on the counts matching; so
  a belted pane and a plain one clip identically -- a 120-char cap, and the `job_failed`
  line's own bound). But the channel itself stays free-form: `InfraRetry` messages and any future
  untagged throw's `error.message` become `failedReason` verbatim, so the no-payload property is held by
  the current inventory of throw sites plus the belt, not by a type. A future throw site that
  interpolates payload or a path regresses the property silently until a review catches it.
- **What bounds it meanwhile**: the belt caps what any regression can display; the run record
  (`buildRecord`) never carries the message at all (its `reason` is a fixed enum); and the `job_failed`
  log line already truncates to 120, so the panel adds no wider surface than the log has had.
- **What would close it**: a typed error channel where every worker throw carries a fixed token and the
  message is operator-log-only -- #310's classifier generalized. Worth it the day a regression is
  actually caught, not before.

## OQ-036: A job that runs as the worker's own uid has the worker's reach if it escapes

- **Status**: **ACCEPTED RISK**, *wants explicit ratification* (issue #341).
- **Position**: on a daemon that enforces bind-mount ownership, a job can only use its own files as the uid
  that owns them, so the worker runs it `--user=<worker euid>:<egid>`
  (`DES-JOB-USER-INFERRED-READ-BACK-ON-REQUEST`). The boundary flags hold either way: `--cap-drop=ALL`,
  `no-new-privileges` and the mount set. What changes is what an escape inherits, and what the job's own
  files mean on the host:
  - **a container escape that keeps its uid lands as the worker's own account**, where it used to land as
    uid 1001, which on most hosts is nobody;
  - **files the job creates carry the worker's uid and primary group**, setuid and setgid bits included, so
    another host user who runs such a file gains that uid or group (the reason a docker-group or root-group
    primary gid is refused);
  - **the worker's own `0600` files inside a mounted local folder are readable to the job** (already true on
    Docker Desktop, whose file sharing maps every uid);
  - **rootless Docker, and rootless Podman through its Docker API, are refused rather than supported.** The only
    uid that can use the mounts there is container root, which `nonRoot` forbids. Rootless Podman with
    `userns="keep-id"` in containers.conf works through its Docker API (measured), but every fact the decision reads
    is the same as plain rootless, so it is refused too. Since issue #354 rootless Podman is served by the native
    `podman` venue instead (`DES-PODMAN-NATIVE-ROOTLESS-BACKEND`), and there too the job runs as the worker's own uid,
    with `--userns=keep-id`, so everything in this entry applies to it unchanged;
  - **a rootful Podman host that keeps the default subscription mounts** gives every job a `/run/secrets` mount
    carrying the host's subscription files where they exist (`/etc/rhsm` readable, measured) unless
    `/etc/containers/mounts.conf` is empty. Since issue #345 this is observed rather than only documented:
    `mountSet` degrades to `asserted` there, a floor asking `mountSet=enforced` refuses, and `doctor --live` fails
    it by reading the container's `/proc/self/mountinfo`.
- **What bounds it meanwhile**:
  - `deploy/worker.service` runs the worker as a dedicated account (`User=pi`), not a login account.
  - A root worker is refused.
  - The gid rows refuse the two privileged groups that matter (the docker-group row needs a unix socket to
    stat, so on a loopback TCP endpoint it cannot see that group).
  - Nothing a trigger or a model can set moves the uid (it is the worker's own, and `run.secrets` and
    `PI_FORWARD_ENV` cannot override HOME).
- **What would close it**: a distinct job uid the worker can still clean up after (ACLs, or a helper that
  owns the job dirs), or rootless isolation that keeps a non-root container uid mapped to a dedicated host uid.
  Neither is built. The native `podman` backend (issue #354) was expected to be the second and is not: keep-id maps
  the worker's own uid into the container, so a job there has exactly the reach this entry describes. Running the
  worker under an account that exists only for it (`deploy/worker.service`'s `User=`) is still what narrows it.

## OQ-037: Podman and the other daemons beyond the rootful Docker API route

- **Status**: **OPEN** (issue #345).
- **Position**: rootful Podman through its Docker API is supported and measured (`DES-PODMAN-THROUGH-ITS-DOCKER-API`).
  What is not settled, each with what would close it:
  - **Rootless Podman: CLOSED 2026-09-25 (issue #354).** Through its Docker API it is still refused, because the only
    uid that can use the job's `0700` directories there is container root, the docker CLI refuses `--userns=keep-id`,
    and a containers.conf `userns = "keep-id"` is invisible in `docker info`. The close condition this bullet set is
    met by the native `podman` venue (`DES-PODMAN-NATIVE-ROOTLESS-BACKEND`): it passes `--userns=keep-id` with the
    worker's own `--user` on every job's argv, refuses a rootful or remote Podman, a root worker and a non-Linux host
    by name, and `.github/scripts/podman-conformance.mjs` runs the conformance harness against the real bundle and
    reads the eight container properties back, the job user included, failing on any that is not read back. Measured
    on Fedora 44 with rootless Podman 5.8.1 as uid 1234.
    The run on 2026-09-25, against an image built from this change, PASSED: every check held and all eight read-back
    properties were read back off live containers (`CapBnd 0`, `NoNewPrivs 1`, `pids.max` 512, `memory.max` 4 GiB;
    two ephemeral runs gone in 55 and 42 ms; the mount set exactly `/job:ro`, `/workspace`, `/outbox`, `/session`,
    `/opt/pi-global:ro`; the provider reached and an unlisted host refused; a peer unreachable by name and address; an
    absent image refused without a pull; `Uid 1234`; every mount written and read back as 1234), and PID 1 ran as the
    account's own uid. The first attempt, on an image this account had never run with keep-id, failed at the probe's
    start: that first run copies the image's layers to the mapped ids (27.1 s measured, then 0.15 s), longer than the
    read-back's 20 s step bound, so container starts on this venue now have their own 120 s bound.
  - **SELinux in enforcing mode, netavark's nftables firewall driver, and health checks under systemd: MEASURED
    2026-09-25 (issue #355), and narrowed to the one route nobody measured.** The close condition this bullet set
    ("measured on an enforcing Fedora or RHEL host with systemd, with the argv changed if it must be") is met for
    Podman, on a Fedora 44 host: kernel 6.19.10, SELinux enforcing (selinux-policy 43.3, container-selinux
    2.247.0), systemd 259.5, cgroup v2, rootful Podman 5.8.1 behind `podman.socket`, netavark 1.17.2 on its nftables
    driver (`Using nftables firewall driver`, rules in `table inet netavark`), aardvark-dns 1.17.0, crun 1.27,
    conmon 2.2.1, and Fedora's docker-cli 29.7.2 and docker-compose 5.5.1 through a docker context, as worker uid 1234.
    - **nftables: holds, nothing changed.** `doctor --live` with `PI_EGRESS` armed read `egress` (the provider
      answered keylessly, an unlisted host was denied) and `jobToJobIsolation` (none of the peer's two names and one
      address reachable) back as holding.
    - **Health checks under systemd: hold, nothing changed.** The compose proxy reached `healthy` in about 35 s with
      no manual `podman healthcheck run`, its log shows the check on schedule, and `systemctl list-timers` lists the
      transient timer; Valkey was healthy in 10 s.
    - **SELinux: did NOT hold, and the argv changed.** Every unlabelled bind source was denied to the container,
      `ls` included, with or without `:ro` (`user_tmp_t`, `user_home_t`, `var_lib_t`, `var_t` alike), so every job on
      the supported route stopped at `/job` with exit 2 before spending, and the compose proxy crash-looped on its
      own config. The worker now puts `:Z` on the mounts it makes per job, on Podman only, never on an operator's
      local folder or the global overlay, which get doctor's `semanage fcontext` fix and the runner's pre-spend
      refusal instead; the compose config mounts carry `:ro,z` (`DES-PODMAN-THROUGH-ITS-DOCKER-API`,
      `INT-CONTAINER-RUNTIME-CONTRACT`).
    - **What is left, and why it stays here**: Docker Engine with `selinux-enabled`. It reports the same
      `name=selinux`, the decision gates the relabel on Podman, and nothing about that route was measured, so its
      argv is unchanged; if it confines a job the way Podman did, the runner's `/job` check stops that job at exit 2
      before any spend.
      *Closes when* measured on a Docker Engine host with SELinux enforcing, with the gate widened if it must be.
  - **`podman machine` and Podman Desktop** on macOS and Windows. Unmeasured: the daemon runs in a VM and the bind
    sources are the host's, as on Docker Desktop, but whether ownership is mapped is not known. *Closes when*
    measured with `doctor --live` on each.
  - **OrbStack and Colima.** Unmeasured VM-backed daemons that the job-user decision treats like Docker Desktop.
    *Closes when* measured with `doctor --live`.
  - **A rootful Podman configured with `userns = "auto"`.** It never reports `name=userns`, so it is not refused by
    name and the worker passes `--user`. Whether the container then fails to create (refunded only if the CLI
    reports that as never-started) or stops at the runner's `/job` check (exit 2, slot kept) is unmeasured, and the
    two differ in what a job costs.
    *Closes when* measured on a host configured that way, with the exit code and the run record recorded.
- **What bounds it meanwhile**: an unmeasured daemon still gets every refusal the facts support, the runner's `/job`
  check (and since issue #355 its `/workspace` read check) stops a job whose inputs are unreadable before any
  provider spend, and `doctor --live` reads the declarations back on request.

## OQ-038 — The `/dispatch` panel resolves sandbox settings from its OWN environment and cannot see the deployment's

- **Status**: `WATCH`
- **Position** (issue #337, 2026-09-21): pressing `b` on RUN_DETAIL opens a sandbox through `openSandbox`,
  the same function the CLI uses, and every setting that decides what that container can reach is read
  from the environment **pi was started in**, never the deployment's. The panel now SAYS so on the line
  itself (`egress on via <proxy>` / `read from this shell, not the deployment`), which is what #337 asked
  for, and this row records the rest of the blindness rather than letting the one fixed instance imply the
  whole thing is answered.
- **What the panel reads from its own process**, all through the worker's own readers so the panel and the
  CLI agree with each other even when neither agrees with the deployment: `PI_EGRESS` and
  `PI_EGRESS_PROXY` (what the shell can reach), `PI_SANDBOX_DIR` (which retained directories it can see at
  all), `PI_SANDBOX_RETENTION_HOURS` (the window it reports, and `0` makes it report retention off; since issue
  #446 a run carries the worker's own deadline, `retainUntil`, and the panel reports the earlier of the two, so a
  panel window LONGER than the worker's no longer overstates what is left, while a shorter one still understates
  it),
  `PI_SANDBOX_IDLE_MINUTES` (the `TMOUT` the shell gets) and **`DOCKER_HOST`**. Since issue #429 also
  **`PI_BACKENDS`** (which venues a sandbox opens on at all) and **`PI_BACKEND_FLOOR`** (what a podman
  sandbox's observations must show), through `sandboxVenuePolicy`, the worker's own two parsers. Both are
  capability-shaped and pointer-INELIGIBLE for the reason the three below are. The panel is SAFE rather than
  informed here: a panel started without `PI_BACKENDS` sees `local` alone, so a `podman` run is not offered
  (`not reopenable here (PI_BACKENDS lacks podman)`) and is refused if `b` is reached, and it is never launched
  under docker, because the launcher is the run's own venue's and an unblessed venue is refused before anything is
  asked. A malformed value refuses rather than reading as `local` alone or as no floor.
- **`DOCKER_HOST` is the sharpest of them and it is NOT the one that got a line.** #337's own Podman
  section names it: a Podman deployment points `DOCKER_HOST` at Podman's socket, and a panel that reads it
  from its own process opens the sandbox on a **different daemon** than the worker's jobs ran on. The
  egress posture at least fails visibly, because a missing proxy refuses; a different daemon simply does
  not find the run's image or its containers, and the operator reads that as a broken sandbox rather than
  as two daemons. Not surfaced on the line because the line has 53 columns and the posture is what the
  issue asked for; recorded here because the fix for one is not the fix for the other.
- **Why the panel cannot just be told, and the answer SPLITS by key.** Nothing in this project loads a
  `.env` into a process (`docs/secrets.md`) and the panel may be started from anywhere, so the only thing
  that moves settings to it today is the deployment pointer.
  - **`PI_EGRESS`, `PI_EGRESS_PROXY` and `DOCKER_HOST` are pointer-INELIGIBLE by policy.**
    `INT-DEPLOYMENT-POINTER-CONTRACT` and `POINTER_ENV_ALLOWLIST`'s own header state it: the file carries
    paths and URLs and never capability grants, and a pointer that could set `PI_EGRESS=0` or redirect
    `DOCKER_HOST` would be exactly the second unreviewed door that allowlist exists to forbid. For these
    three, saying what was read is the answer and widening the pointer is not.
  - **`PI_SANDBOX_DIR` is not in that category and this row should not borrow the argument for it.** It
    is an ordinary absolute path, the same shape as the six the pointer already carries, and it is absent
    from `POINTER_ENV_ALLOWLIST` only because nobody added it. Closing that half is an allowlist review
    rather than a new interface, which is a much cheaper close than the one below and should not be
    hidden behind it. **And it is not hypothetical**: `PI_LOGS_DIR` IS on that allowlist and
    `PI_SANDBOX_DIR` is not, while `read-model.mjs` resolves both. So a wizard-pointed panel already
    reads the DEPLOYMENT's run history beside its OWN sandbox directory, the two are guaranteed to
    disagree, and every retained run in that list reports itself swept with no `b` offered. That is a
    live defect today, and it is the cheapest possible case for the review. `PI_SANDBOX_RETENTION_HOURS` and `PI_SANDBOX_IDLE_MINUTES` are numbers rather than
    paths, so they would be a genuine widening of what the file's shape carries.
- **AMENDED (issue #446, 2026-09-27): the panel has no pin, and inherits the refusal that needs one.** A run
  past its deadline, or within five minutes of it, opens only with `--pin`, which writes the new deadline before
  any runtime call; the panel offers no pin action, and adding one was not the fix #446 needed. So
  `readSandboxInfo` does not offer `b` for such a run (`past its window: open it with the CLI's --pin`, inside the
  pane's 53 columns), through the same predicate `resolveSandbox` asks, and a key press that reaches it anyway is
  refused by `openSandbox` with the whole command. The deadline is the earlier of the manifest's `retainUntil` and
  `createdAt` plus the panel's own window, so a panel with a longer window than the worker's is still refused where
  the worker's window has closed; a WORKER window lowered after retention, below the panel's, is the one case it
  cannot see, and the key press then opens a run that a pass may delete; the sweep's re-ask of the run's runtime
  right before the rename holds it once the container is up, and the post-launch look reports the narrow rest:
  `swept-at-launch` with the container removed at its launch check, or, later, a note after the shell exits with the
  shell left alone (`INT-SANDBOX-CONTRACT`'s accepted residual). The re-ask only sees a sandbox on the WORKER's
  endpoint, which is why `INT-SANDBOX-CONTRACT` now states that the worker and the opener must share one runtime
  endpoint: a panel whose `DOCKER_HOST` is not the worker's, the sharpest case above, opens sandboxes the sweep
  cannot see (gate round 2; documented, not refused, since the manifest records no docker endpoint). Status stays
  `WATCH`: this narrows what the panel's environment decides and closes nothing else in this row.
- **AMENDED (issue #471, 2026-09-28): the path and number halves now come from the deployment.** Every
  `resolvePaths` call gets the panel's environment with the deployment's own `.env` filling what pi's environment does
  not set (`panelEnv`, through the worker's resolver doctor judges the service by): `PI_SANDBOX_DIR`,
  `PI_SANDBOX_RETENTION_HOURS`, `PI_SANDBOX_IDLE_MINUTES`, the logs, settings and triggers paths, `VALKEY_URL` and the
  worker name among them, and `TMPDIR`, under which the defaults live. The `.env` read is the pointer's deployment
  folder's and no other (gate round 1: a cwd carrying init's scaffold was dropped, since a repository can commit it),
  and only from a file this account or root owns and nobody else can write; an export in pi's
  environment still wins, and one that disagrees with the file is one notice naming the key. So the live defect
  named above (the deployment's run history beside the panel's own sandbox directory) is closed for a deployment
  whose `.env` names its sandbox directory. `PI_EGRESS`, `PI_EGRESS_PROXY`, `DOCKER_HOST`, `PI_BACKENDS` and
  `PI_BACKEND_FLOOR` are NOT read from the file: they are capability-shaped for the reason given above, and a
  sandbox shell runs as this process, so they stay this process's own and the posture line still says so. Status
  stays `WATCH`, for those five.
- **A second thing the panel cannot settle without docker, recorded here so the code's pointer resolves**:
  when a sandbox launch exits 125, 126 or 127, the panel cannot tell the RUNTIME's refusal from the
  interactive shell's own status, because the sandbox runs `--entrypoint bash -i` and docker reuses those
  three codes for both. The line therefore states the code and offers the runtime reading conditionally,
  which is true either way. Settling it needs a docker read after the exit (whether a container by that
  name exists, or a `--cidfile`), which is a second round trip inside a key handler, and it is the same
  shape as the rest of this row: a question whose answer is on the daemon the panel may not be talking to.
- **Two pre-start refusals exit 1 and are therefore SILENT, measured against docker 27.4.0** (issue #367,
  item 2). `SANDBOX_RUNTIME_REFUSAL_CAUSES` holds 125, 126 and 127, which is what a container runtime uses
  to refuse before the container runs. Two refusals land outside that set and both exit **1**: `-i -t`
  with no TTY, where the client refuses (`the input device is not a TTY`) and creates no container --
  measured, and it takes BOTH flags, since `-t` or `-i` alone exits 0, which is why this names the pair the
  sandbox's own argv uses; and a `DOCKER_CONTEXT` naming a context that does not resolve (`unable to
  resolve docker endpoint`). The `DOCKER_HOST` form of that second mistake exits **125**, which IS in the
  set, so the panel speaks for one spelling of one mistake and not the other. The second is the sharp one, because the message was
  extended specifically to name `DOCKER_HOST` as a cause and the `DOCKER_CONTEXT` form of exactly that
  mistake says nothing.
  **Widening to 1 is not the answer** and is not what is deferred here: 1 is the commonest shell exit there
  is, and the row above already records why no exit code separates the runtime from the interactive bash.
  What would close it is turning both into PRE-LAUNCH refusals rather than post-hoc exit-code readings:
  `sandbox-cli.mjs` already refuses a missing TTY before anything can half-succeed, and the panel resolves
  the docker endpoint elsewhere. That is a change to what the panel refuses and when, which is why it is
  recorded rather than folded into a control-byte fix.
- **A healthy shell whose last command was a typo buys a 2.5 s pause** (issue #367, item 3). The sandbox
  runs `--entrypoint bash -i`, so `docker run` returns bash's status and bash returns 127 for `command not
  found`. The message is worded so it is true either way ("if no shell opened, ..."), but `pauseForMessage`
  is a fixed timer, so a typo at the end of a debugging session costs one pause on the way back to the
  panel. That is the stated trade for not letting a genuine `exec bash failed` go silent again, and
  separating the two needs the same docker read the row above describes.
- **A fourth manifest-only refusal exists and is deliberately NOT folded in** (issue #367, item 5).
  `sandboxSyncRefusal` carries the venue, the image and the workspace; `decideSandboxJobUser` can also
  refuse from `manifest.jobUser` alone. Measured, one malformed manifest across three platforms: it refuses
  on `darwin` and `win32` and refuses on every other platform string -- linux, the BSDs, sunos, aix and the
  empty string alike, measured across twelve -- because it checks the platform before it reads the stamp. So
  folding it in would make whether the panel offers `b` depend on the OPERATOR'S OS for an identical run,
  where every other refusal there is a property of the run. That is the whole argument, and NOT that the
  function is async: measured, `job-user-stamp-invalid` is reached with zero calls to the endpoint
  resolver, the daemon-facts reader and the image preflight, so that refusal is decided from the manifest
  alone. A well-formed stamp does reach the daemon, which is a cost of moving the whole function rather than
  a property of the refusal. The reason is at its declaration too.
- **Out of scope here, and named so it does not disappear with #337**: which runtimes the panel can drive.
  That was the docker CLI alone until issue #429, which gave the sandbox a launcher per venue (`local` through
  docker, `podman` through this account's podman); a `podman` run's session no longer reads `DOCKER_HOST` at all.
  This row is about what the panel can SEE, not about which runtimes it can drive.
- **What would RESOLVE it**: a deployment-owned answer the panel can read without a capability grant --
  the worker writing its resolved sandbox posture into the run record or a sibling file the panel already
  reads, so the panel reports the DEPLOYMENT's setting and names its own only when they differ. That is a
  new interface and a new file contract, which is why it is a watch rather than a fix.
- **What would REOPEN it as urgent**: a report of a sandbox opening on the wrong daemon under Podman, or
  a panel-opened shell reaching the network on a deployment whose `.env` sets `PI_EGRESS=1`.
- **Cross-links**: `OQ-025` (the pointer allowlist is paths, never capability grants), `OQ-036`,
  `OQ-016` (the panel suspends its TUI to hand the terminal to that shell), `INT-SANDBOX-CONTRACT`.

## OQ-039: What the capacity report cannot see

- **Status**: `WATCH` (issue #599, 2026-10-08).
- **Position**: the capacity report (`DES-CAPACITY-FROM-RECORDS`, `INT-CAPACITY-REPORT`) is computed from run records
  alone, by the operator's decision, and the things below are outside what records can say. Each is stated on the
  surfaces, and none is read as idle where the reader knows it is missing:
  - **a retry overwrites its earlier attempt's record** (one file and one mirror key per job id). The new record
    carries the earlier attempts' slot intervals (`earlier`, at most 4), so they are counted; an attempt whose record
    could not be read when the retry was picked up, or beyond the 4, is lost and reads as idle. A retry adds no wait;
  - **a pickup after a stall** follows a pickup that usually wrote no record (its worker died or lost its lock), so
    that pickup's slot time is in no record and reads as idle. The report counts such runs (`stalledRepick`) and says so
    when the stall was the first attempt's. A stall of a later attempt is NOT counted: BullMQ's `stalledCounter` never
    resets, so a pickup cannot tell a new stall from an old one, and the run that follows reads as an ordinary retry.
    That stalled attempt's slot time is in no record, is counted nowhere and reads as idle;
  - **a writer from before the fleet horizon** (`runs:horizon`) trims the shared run index by its own retention without
    recording it, so while one runs in a fleet a shorter retention than the reader's can still cut history that reads
    as idle; every writer from this version on records its trims. Such a writer does not record when the mirror
    started (`runs:since`) either. Where it recreates a lost index, the start left from before is not trusted (its run
    is not in the new index) and the reader starts the mirror at the index's oldest run. That is conservative only as
    far as that run's own write: a run that ENDED before the loss and whose mirror write landed just after it (a slow
    write, seconds in practice) is the oldest run, and the time between its end and the loss reads as idle where other
    hosts' lost runs are missing. A writer of this version records its write's time instead, so this is a mixed-fleet
    residual. Such a writer also trims the index at a fixed 5,000 runs without recording that cut, which the reader
    catches by starting the mirror at the oldest run of an index at its cap; since the cap became
    `PI_RUN_MIRROR_MAX_RUNS` (issue #761) the reader judges "at its cap" by the cap it is told, so a reader told one
    above 5,000 misses that writer's cut, and its time reads as idle (a fleet that still runs such a writer has its
    index cut to 5,000 anyway);
  - **a vouching job re-mirrored across a loss**: the index lost on its own (a 4.0.1 worker's shorter expiry), an
    older worker recreating it, and then a retry of exactly the job whose run vouches for the start, mirrored by that
    older worker. Its member is back in the index, so the stale start is trusted again and the lost runs read as idle.
    It needs an older writer, the index lost without the start, and a retry of that one job;
  - **a start lost on its own**: an eviction or a hand deletion of `runs:since` alone, with the index left. The next
    write starts the mirror at the index's oldest run, which is true unless a slow write gave the index a run older than
    the mirror's real start; then the time between the two reads as idle;
  - **a mirror write that fails** (Valkey down, a timeout) is logged once and never retried: the record is on that
    host's disk, but the index survives without it, so a peer reads that run's time as idle. Its own host's report
    reads its files and counts it;
  - **an unnamed or offline worker's history is not shared.** A worker without `PI_WORKER_NAME` writes no run
    mirror, so another host's report sees none of its runs; a live one is named in `historyNotShared` and counted as
    missing, but a worker that is not live (stopped, or its row expired) is not in the registry either, so its runs
    are simply absent and its time is not attributed to anyone;
  - **`resources` is advisory**: produced inside the job's container, so a job can inflate or deflate its own CPU time.
    The report clamps it to the most a job can be given and only shows it; nothing decides on it;
  - **a machine busy with other work reads as idle**: no host load is sampled, so the report says how busy this
    deployment's jobs kept a host, not how busy the host was;
  - **a job running now is counted only as far as its row vouches for it** (issue #599, phase 2): from its admission
    to now on a fresh row, to the row's last beat on one older than 30 s, and not at all when its row does not list it
    (past 32, unreadable, a worker from before `jobs`) or its host's history is not shared; those are counted in
    `liveNotCounted` and said. An ORPHAN (a container whose stop did not take) is not counted as busy: its record ends
    at the failed stop, so its container's time after that is in no record and reads as idle, though doctor and the
    report name it (`orphans`).
- **What would resolve it**: a record per attempt (a new file contract), a mirror that unnamed workers also write (the
  mirror is armed only on a declared name, so a single host issues no extra Valkey command), and a host load sampler (declined on 2026-10-08).
- **What would reopen it as urgent**: an operator sizing a fleet down on a report that read a busy host as idle
  because of one of the above.
- **Cross-links**: `REQ-CAPACITY-INSIGHTS`, `INT-RUN-HISTORY-FILE-CONTRACT`, `OQ-002`.

## OQ-040: The forge's own MCP server on Forgejo and Azure DevOps

- **Status**: `WATCH` (2026-10-12, `DES-FORGE-MCP`).
- **Position**: `run.mcp` may name `forge` on a github or gitlab trigger only. No forge MCP server for Forgejo or
  Azure DevOps has been read at a pinned version and run offline the way github-mcp-server 2.0.2 and
  `@zereight/mcp-gitlab` 2.1.67 were, so a trigger naming `forge` on either is refused at load rather than handed an
  unverified server. Adding one is a row in `forgeMcpServer`, a pin in the image, a wrapper that withholds its merge
  and approval tools (`DES-FORGE-MCP`) and a proof in `verify-image.sh`, after the same reading.
- **What would change it**: a forge MCP server for Forgejo or Azure DevOps worth pinning.

## OQ-041: A durable harness for jobs

- **Status**: `WATCH` (2026-10-12, issue #622).
- **Position**: jobs run on `pi-coding-agent`, not on `@earendil-works/pi-durable`, and pi-dispatch is not a
  durable-pi device network. The reasons are the Rejected alternatives entry in `design.md`: upstream keeps the
  coding agent off pi-durable, the package is experimental and breaks on almost every release, it loads none of
  `.pi/`, extensions, MCP or codemode, its hooks cannot refuse a request, and a durable resume inside a re-cloned
  container buys little. Continuity between jobs stays `run.resume`'s.
- **What would change it**: any one of these.
  - A published `pi-coding-agent` depends on pi-durable. Then the bump pull request carries it, and the runner's
    pinned-assumption tests say what moved.
  - pi-durable drops its experimental label and a minor release passes with no Breaking Changes section.
  - The run records show real spend lost to jobs that died mid-run on infrastructure and were paid for again.
    **Measurable since issue #645**: a `run.recover` run lost to infrastructure is continued rather than paid for
    again (`REQ-RUN-RECOVERY`), and its recovery's record carries `recovered` (where the checkpoint came from, which
    recovery, the runner's orphan counts) beside `recoveryOf`, while the lost attempt's record reads
    `recovery-enqueued`. So this trigger can now be read off the records instead of argued: count the
    `recovery-enqueued` records, and for runs without `run.recover`, the infrastructure retries. A durable harness
    would still have to beat the worker-level checkpoint, which already answers the in-container durability this
    entry's Position calls cheap to give up (`design.md`, the pi-durable rejection, amended).

## OQ-042: Who may set the parked label

- **Status**: `ACCEPTED RISK` (2026-10-12, issue #625).
- **Position**: a reply without the phrase is routed on the forge label `pi-awaiting-input`, and on GitHub a
  triage-role member may label an issue without the write access the comment trigger's author gate asks for. Setting
  the label alone starts nothing: the reply's author still passes that gate, and the worker refuses the job before any
  spend unless the key's `parked` sidecar exists. The worst a stray label does is route one admitted author's ordinary
  comment to a free `not-parked` refusal, which also clears the label.
- **What would change it**: a forge whose comment route does not run the author gate before this route, or a run of
  `not-parked` refusals in the records that says labels are being set on purpose.

## OQ-043: The Forgejo author gate needs an admin's token, and the fallback hands it to jobs

- **Status**: `ACCEPTED RISK`, mitigated (2026-10-14, found in a live lab on Forgejo 14.0.5); what stays accepted is the fallback below.
- **Position**: the author gate resolves the actor's permission through
  `GET /repos/{owner}/{repo}/collaborators/{user}/permission`, and Forgejo answers that about another user only to a
  site admin or a repository admin; a `write` collaborator's token gets 403. An admin account's `write:repository`
  token reaches the settings, webhook, collaborator and branch protection endpoints, which sit in the same scope
  category behind the admin check. Forgejo has no per-job mint, so if `FORGEJO_TOKEN` is that token, every forgejo
  job holds it and an agent reading issue text could lift the default branch's protection.
- **What mitigates it**: `FORGEJO_PERMISSION_TOKEN`, read by the receiver alone for this one lookup: a
  `read:repository` token of a separate account that is an admin (or the owner) of the repositories. At Forgejo
  v14.0.5 the route is a GET inside the `/repos/{username}/{reponame}` group wrapped in
  `tokenRequiresScopes(AccessTokenScopeCategoryRepository)`, which derives the READ level from the method
  (`routers/api/v1/api.go`), and `GetRepoPermissions` admits the caller when `ctx.IsUserRepoAdmin()`, that is
  `ctx.Repo.Permission.IsAdmin()` computed by `GetUserRepoPermission(ctx, repo, ctx.Doer)` (`repoAssignment`,
  `routers/api/v1/repo/collaborators.go`): the token's user, not its scope. So a read-scoped token of an admin answers
  the gate and can write nothing. The job's `FORGEJO_TOKEN` stays a `write` collaborator's. The lookup token is in
  the forge table's `receiverOnlyVars`: refused in `PI_FORWARD_ENV`, reserved from `run.secrets`, and deleted from
  the container env last.
- **The residual**: unset, the lookup falls back to `FORGEJO_TOKEN` (the behaviour before the variable existed),
  which answers only if that account is an admin, and then every job carries an admin's token. doctor warns while
  the fallback is in use, the receiver logs which token the lookup uses at boot, and a 403's reason names the
  variable to set.
- **What would close it**: removing the fallback, which would make every deployment without the new variable fail
  every forgejo trigger closed; or a per-job Forgejo credential, which Forgejo does not offer.

## OQ-044: Where the console shows a run's transcript

- **Status**: **RESOLVED 2026-10-16 (issue #643): ship.** A running job's transcript is published, redacted and
  capped, to Valkey, and the console's run page and the `/dispatch` panel read it from there for a run on any host.
  The raw log stays on its host, as before; since #1360 the console of that very host reads its end to an operator who asks
  (`INT-CONSOLE-RUN-LOG`), and a run of another host names the host. Opened 2026-10-14 (issue #640); #641 checked it and showed no transcript.
- **Decision** (`DES-LIVE-TRANSCRIPT-STREAM`, `INT-LIVE-TRANSCRIPT-STREAM`, `REQ-LIVE-TRANSCRIPT`):
  - **What ships**: the transcript only (what the agent said, the tools it called with their arguments, and their
    results), never the raw `.log`, and never the model's thinking. The worker tails the job's pi session file and
    writes one capped Valkey stream per job, `run:live:<job id>`.
  - **Who may read it**: the operator role only on the console (#640's run-text rule, unchanged: escaped after the
    control scrub, never in a list, never in `/api/state` or the hub's panels), the `/dispatch` panel of anyone who
    runs it on the deployment, and anyone with access to the deployment's Valkey.
  - **Redacted**: every value of the job's own secret-bearing env, the minted forge token and the exit key, in their
    literal, JSON-escaped and URL-encoded forms, and the known token shapes. A secret the agent transforms is not
    caught (`SECURITY.md`, What is NOT defended).
  - **Bounded**: 2,000 entries per job (`MAXLEN ~`), each text at most 4,096 code points (8,192 for an assistant's
    text). The stream is removed 24 hours after the run ends, and at most 7 days after its first write when the
    worker died before the end.
  - **The off switch**: `PI_LIVE_TRANSCRIPTS=0`, for a deployment that must keep transcript text off its Valkey.
    The default is on.
- **The PII placement, stated before it shipped** (`SECURITY.md`, the operator console and the Valkey notes):
  Valkey becomes a holder of transcripts. It was already a PII store: a forge job's BullMQ data carries the issue
  or comment title, body and author for 31 days (`removeOnComplete` and `removeOnFail` in `worker/src/queue.mjs`).
  What the transcript adds is tool output and the agent's own text, redacted, for 24 hours after the run. That is a
  smaller addition, in time and in kind, than the store already held, and it is what makes a fleet console useful:
  the record is fleet-wide because the mirror is, and now the live transcript is too.
- **Why not the other answer** (showing transcripts only for the console's own host): a fleet operator would get
  "not on this host" for most runs, and a console on a machine that is not a worker would show none. The session
  file's whole-run copy and the raw log stay on the host; only the redacted, capped, short-lived stream moves.
- **Question**: a run's `.log` (`PI_CAPTURE_JOB_LOGS`) and its session transcript live only on the host that ran the
  job, and `docs/multi-host.md` keeps them there on purpose: they are the artifacts that hold issue text, comment text
  and tool output. A console on one host of a fleet, or on a machine that is not a worker, can show run records for
  every host but transcripts only for its own. Should the console show transcripts only for runs whose host it is
  (and say so for the others), or should transcripts be shipped to where the console runs?
- **What #640 already decides**: run text reaches a console page only for the operator role, always escaped after
  the control-byte scrub (`REQ-CONSOLE-SECURITY` (e), `DES-OPERATOR-CONSOLE`), and never in a list view. Nothing in
  #640 shows a transcript.
- **What #641 adds, and what it leaves open**: the run detail page shows a run's record, from this host's file or
  from the Valkey mirror, and says which, and shows no transcript and no `.log`, for any host's run. The one free
  text the screens show is BullMQ's `failedReason`, to the operator only, in a detail view only
  (`REQ-CONSOLE-SECURITY` (l)). The question is still #643's, unchanged: the record is fleet-wide because the mirror
  is, the transcript is not.
- **Why it matters**: shipping moves the most PII-bearing bytes this system holds off the machine the operator chose
  to keep them on, and adds a store with its own retention; showing only local runs leaves a fleet operator a page
  that answers "not on this host" for most runs.
- **Needs**: a decision in #643 (live logs), with the retention and the PII placement of any shipped copy stated in
  `SECURITY.md` before it ships. Met: both are in the decision above and in `SECURITY.md`.
- **Cross-links**: `REQ-CONSOLE-SECURITY`, `DES-OPERATOR-CONSOLE`, `REQ-DURABLE-RUN-HISTORY`, `REQ-RESUMABLE-SESSION`,
  `REQ-LIVE-TRANSCRIPT`, `DES-LIVE-TRANSCRIPT-STREAM`, `INT-LIVE-TRANSCRIPT-STREAM`.

## OQ-045: Durable runs across hosts and local folders (the forge mirror declined)

- **Status**: `OPEN` (2026-10-17, issue #645 part 2).
- **Position**: a lost `run.recover` run is continued only on the host that took its checkpoint
  (`DES-RECOVERY-ROUTED-TO-CHECKPOINT-HOST`), and only for a forge job. Three things are not covered:
  - **Transcript and workspace transport across hosts.** The checkpoint store is host-local, the recovery is routed
    to the checkpoint's host, and a recovery refuses a checkpoint whose manifest names another host
    (`recovery-checkpoint-absent`, `why: host`). A shared `PI_SESSIONS_DIR` does not change that today: the processor
    requires the manifest's host to be its own whatever the store's location, and the store's lock, sweep and
    collision rules were written for one host. A host that never returns therefore ends its runs with
    `recovery-host-lost`: after six hours once it is gone from the host registry, after up to seven days while it
    still beats there or its queue is paused. Doctor warns when `run.recover` is armed on a fleet worker with no
    `PI_WORKER_NAME`, since such a recovery goes to the shared queue.
  - **Local folders.** A local job is not armed (`recoverSkipped: "local"`). Its folder is durable and the operator's
    own, so no tree snapshot is needed, but a recovery would replay a transcript over a working tree the lost run
    changed in place, and the cron refusal's reason applies to every local job until a design says what is restored.
  - **The forge mirror: DECLINED (2026-10-17).** An opt-in mirror of the workspace to a hidden ref on the forge was
    planned as a third part. It is not built: it could carry the tree only (the transcript is PII), and a recovery
    needs the transcript and the tree together from the same store, so a host without the store still could not
    recover, while the mirror would publish the tree to everyone who can read the repository (deleted refs stay
    fetchable by sha on GitHub). Cross-host recovery, if it comes, comes from a shared checkpoint store, not the forge.
- **What would change it**: the records show `recovery-host-lost` or `recovery-checkpoint-absent` with `why: host`
  on real runs; or an operator runs a fleet whose hosts come and go (autoscaled workers) and asks for it.
- **Needs**: for cross-host, a decision on where the transcript lives (a shared store with a lock that spans hosts, or
  a transport that is not the forge), and the host check relaxed only for it; for local folders, a statement of what a
  recovery restores in a folder the operator owns.
- **Cross-links**: `REQ-RUN-RECOVERY`, `DES-RECOVERY-ROUTED-TO-CHECKPOINT-HOST`, `INT-WORKSPACE-CHECKPOINT-STORE`,
  `INT-RUN-CHECKPOINT-POINTER`, `OQ-041`.

## OQ-046: The terminal chat's fork sends an unredacted transcript to the operator's provider

- **Status**: `OPEN` (2026-10-18, issue #647 part 1). Partly decided: the prompt and the tools; open: redacting the
  snapshot.
- **Position**: `pi-dispatch chat` forks a finished run's stored session (`DES-TERMINAL-CHAT`). The session store
  holds the transcript UNREDACTED (`INT-SESSION-STORE-CONTRACT`): whatever the job saw, a secret a tool printed
  included, unlike the live stream, which is redacted before it leaves the worker (`REQ-LIVE-TRANSCRIPT`). The fork
  copies it as it is and the operator's own pi sends it, with every message, to the operator's own provider.
- **Decided**:
  - **A consent prompt.** Before pi starts, the command names the bytes, says the transcript is unredacted and names
    the provider pi will actually use (`forkModelOf`: when pi's settings name both `defaultProvider` and
    `defaultModel`, from the folder's `.pi/settings.json` else the agent dir's `settings.json`, both are passed to pi
    as `--provider` and `--model`; otherwise the run's own model, used if pi knows it and has a key for its provider,
    and pi's fallback otherwise), and asks y/N; no TTY is a no.
  - **No copy of ours outlives the command.** The copy under `~/.pi-dispatch/chat` is removed on a no, on SIGINT,
    SIGTERM or SIGHUP at the question, and once pi exits. pi's own fork in its sessions folder, as unredacted as the
    source, stays the operator's to keep or delete, and the command says so: that file is pi's, under the operator's
    own pi, and deleting it would take the continued conversation with it.
  - **The console token stays out of it**: no `PI_CONSOLE_*` variable is passed to pi (`childEnv`).
  - **Tools off** (`--no-tools`) unless `--tools`: the transcript is agent-written text from a run that read untrusted
    input, and the fork runs in the operator's own folder.
  - **Host-local only**: no console route serves the stored transcript, so only someone on the store's host, with
    read access to `PI_SESSIONS_DIR`, can fork it. That person can already read the file.
- **Open**: whether to redact the snapshot before pi reads it. The job's secret values that the live publisher
  redacts with are the job's env and minted token, which no longer exist when a run is forked days later; only the
  known token shapes could be applied, and a partial redaction may read as a guarantee it is not. Redacting would also
  change the conversation pi continues from.
- **What would change it**: an operator who forks into a provider that is not theirs to trust with the job's data; a
  report of a secret reaching a provider through a fork; or a remote fork being asked for, which would need a redacted
  snapshot first.
- **Needs**: a decision on what a fork's redaction covers (token shapes only, or a stored list of the job's secret
  digests to match against), and whether it is on by default.
- **Cross-links**: `REQ-TERMINAL-CHAT`, `DES-TERMINAL-CHAT`, `INT-SESSION-STORE-CONTRACT`, `REQ-LIVE-TRANSCRIPT`,
  `REQ-RESUMABLE-SESSION`, `OQ-014`.

## OQ-047: The residuals of a venue's own egress layer, which holds the job's credentials

- **Status**: **ACCEPTED RISK** (2026-10-18, issue #680), *wants explicit ratification*. Nothing it describes ships
  today: it is the price, stated in advance, of what `CONST-VENUE-EGRESS-LAYER` admits, and it is paid only by a
  deployment that runs the planned `openshell` venue (`DES-OPENSHELL-VENUE`; backend #683, policy layer #684, stdio
  steering and bind mode #686) on NVIDIA OpenShell v0.1.4 (2026-10-13, Apache-2.0,
  https://github.com/NVIDIA/OpenShell).
  **AMENDED 2026-10-19 (#684 part 2)**: it ships. `openshell` is blessable, so these residuals are paid by every
  deployment whose `PI_BACKENDS` names it; the status and the ratification wanted are UNCHANGED.
- **Position**: the constitution used to reject a TLS-terminating, secrets-injecting proxy as a different security
  object that "needs its own constitution entry and its own story for the proxy's own compromise". #680 writes the
  entry; this row is the story, with the residuals that remain after it. Each is a thing the worker cannot see from
  its side of the layer:
  - **Supervisor compromise.** OpenShell's supervisor runs beside the agent, terminates TLS with a per-sandbox CA
    and swaps placeholders for real values. A compromised supervisor holds every credential the job would have
    held (the provider key, the minted forge token, the job's resolved secrets) and nothing more, and it sees
    provider and forge traffic in **plaintext**, inside a vendor process. That is a new failure class: on Docker and
    Podman the plaintext exists only inside the agent's own container, and squid sees hostnames. The supervisor
    is not this repo's code, so its guarantees are `asserted`, never `enforced`.
  - **Binary-path pinning drifts silently.** OpenShell's network rules can name the binary allowed to make a
    connection (for example node to the provider, git to the forge), by path. An image that moves node or git (a
    new base, a version manager, a symlink resolved differently) keeps every hostname on the list and loses the
    rule, and nothing fails loudly: the call is denied, or allowed for a path the policy did not mean. The image
    must therefore declare its binary paths (#683), and the worker generates the rules from that declaration, never
    from a guess (#684).
  - **Experimental interfaces.** Parts of the CLI the venue drives are marked Experimental (for example
    `--driver-config-json`) and may change in a patch release, on a project that releases weekly. Doctor and the
    boot carry a version floor for the gateway, below which the venue is refused by name (#683). A patch release
    above the floor that changes such an interface is not caught by the floor, only by a conformance run against
    that release.
  - **A gateway-wide global policy.** OpenShell can apply a policy to the whole gateway, which replaces every
    sandbox's own: the per-job document the worker generated and read back would no longer be the policy in force.
    The worker refuses to start a job on a gateway with a global policy active, before spend, with `outcome:
    "policy"` (#684). The residual is a global policy set AFTER that read, during the run, which the job does not
    see.
  - **The Landlock kernel floor.** OpenShell's filesystem policy needs Landlock ABI 3, which is Linux 6.2 and
    later. That rules out RHEL 8 and RHEL 9 hosts, whose kernels are older, so the venue is refused there rather than
    run with the filesystem policy missing.
  - **The exit key passes through the vendor's exec relay.** On `openshell` the main exec's stdin travels the CLI,
    the gateway and OpenShell's supervisor container before it reaches the in-image supervisor, so the exit key of
    EVERY attempt, steered or not, passes through vendor code. Issue #545's property (no tool of the job sees the
    key) holds inside the agent container, but there it now also rests on that relay, a vendor trust step the
    worker cannot inspect: a relay that kept or leaked the key could forge the job's exit line and acks.
  - **Bind mode bypasses the filesystem policy.** Copy mode (the default) uploads the workspace into the sandbox;
    bind mode mounts a host directory, and a bind mount is outside OpenShell's filesystem policy, so what the agent
    may do to that directory is bounded by its uid and the mount alone. It is opt-in, never a default (#686).
- **What bounds it**: the same things that bound the agent today, and deliberately not trust in vendor code. The
  forge token is short-lived and narrow (`CONST-TOKEN-SCOPED-PER-JOB`), so a compromised supervisor holds a token
  that expires with the job and reaches one repository; the provider-side spend limit `SECURITY.md` tells every
  operator to set bounds what a stolen provider key can spend. `CONST-VENUE-EGRESS-LAYER` keeps the layer on a host
  this deployment owns, so no credential crosses to a remote service. Its refusals (a layer that cannot serve the
  job, a global policy among them) are free and determinate, so they run before the token mint and the reservation
  (`CONST-BUDGET-BEFORE-TOKENS`). The split is `DES-OPENSHELL-VENUE`'s: the version floor is checked by doctor and
  at boot; Landlock, the global policy and the gateway's locality are also refused per job, before spend (#683,
  #684). Docker and Podman are untouched:
  none of this exists on them.
- **What would close it**: for the supervisor, nothing on this side of it; a vendor process holding plaintext is
  the mechanism, not a defect, and the row stays a risk for as long as the venue is offered. The others close one
  by one: binary paths read back from the image by the conformance run rather than declared; Experimental
  interfaces declared stable upstream; a gateway that can refuse a global policy per sandbox, or reports one per
  sandbox so the worker can re-read it during the run; bind mode under a filesystem policy.
- **What would reopen or widen it**: a remote or hosted layer (refused by `CONST-VENUE-EGRESS-LAYER`); a layer
  that holds a credential the job would not have held (a deployment-wide key in place of the job's); or OpenShell's
  MicroVM driver, which is out of scope for v1 and would be decided separately.
- **Measured in #683** (2026-10-19, OpenShell 0.1.4; the residuals above are UNCHANGED, checked): the global-policy
  read is the one answer this venue reads as prose ("no global policy revision found", the CLI's exit 1 when none is
  set), so a CLI release that rewords it reads as "could not be read" and every job is retried rather than run: the
  safe direction, said here so a red venue after an upgrade is read right. The Landlock floor is checked per job on
  Linux from `/sys/kernel/security/lsm`; on a non-Linux host (Docker Desktop's VM, whose LinuxKit kernel has no Landlock
  at all, measured) it cannot be read from the worker's side and the create fails closed. Until #684 the job's
  environment, its provider key and forge token included, is passed as the exec's `--env`: visible on this host's argv
  as `-e` was on docker's until issue #1114 (`OQ-028`) and handed to the gateway and the supervisor, which is why the venue is not
  blessable before the providers ship.
- **Measured in #684 part 1** (2026-10-19): the "binary-path pinning drifts silently" residual is SMALLER than stated
  and its control weaker: OpenShell matches a rule's binaries against the connecting process or any ancestor, and every
  job process descends from the runner's node, which must reach the provider, so the binaries narrow nothing beyond
  the host list; a moved binary still cannot silently lose the network, because the runner's own path, always the first
  binary of every rule whatever the image's label says, admits its whole tree, and `verify-image.sh` holds every
  declared path to a real file. What the layer adds over squid is
  request reading and a push rule naming the job's own repository.
- **Measured in #684 part 2** (2026-10-19, the #684 lab on OpenShell 0.1.4): the custody the "Supervisor compromise"
  residual prices is now real and measured. An ENDPOINTLESS provider profile plus `credential_binding: {provider}` on
  every endpoint of the job's own policy puts `openshell:resolve:env:v<rev>_NAME` placeholders in the agent's
  environment and resolves them only in a request to a host that policy admits, in a header and in git's Basic auth
  (git push works through a credential helper printing the placeholder); the provider adds one `_provider_<name>`
  rule to the full read-back, which the worker now expects and nothing else; `provider create --credential NAME`
  reads the value from the CLI's own environment, never its argv; a provider still attached is refused deletion, so
  the teardown asks again for a bounded while and the reaper sweeps leftovers by the owner label. NEW residual,
  stated rather than built: a credential rotated during a run does not reach it (the provider holds the value at
  create), bounded by the 30-minute job and an App token's hour. The "Until #684" sentence of the bullet above is
  SUPERSEDED: no credential travels as `--env`. The other residuals UNCHANGED, checked.
- **Added in #686 part 1** (2026-10-19): the live transcript now leaves the sandbox as records on the exec's stderr,
  signed with the attempt's exit key (`DES-OPENSHELL-VENUE`, "The live transcript over stderr"), so the key's pass
  through OpenShell's exec relay (the "exit key" residual) now also authenticates the transcript: a relay that held the
  key could write transcript lines the worker would publish as the run's, as it could already write the exit line. No
  new trust step, the same one reaching one more output. NEW residual, stated: a record above PIPE_BUF (4 KiB) is not
  atomic against another process's write to the same pipe, and arrives broken (refused, counted, shown as `skipped`).
  The other residuals UNCHANGED, checked.
- **Added in #686 part 2** (2026-10-19): steer messages now enter the sandbox as frames on the exec's stdin, MAC'd
  under the same exit key (`INT-STEER-INBOX-CONTRACT`'s stdin transport), so they pass OpenShell's exec relay too: a
  relay that held the key could plant a message the runner would accept, as it could already forge the exit line and
  the transcript, and it reads every message's framed text in transit, as it reads the job's other inputs. No new
  trust step. The stdin's 4 MiB limit is the vendor's, measured at the pin, and the relay's budget sits under it; a
  later OpenShell release that lowers it would fail the exec of a run that crossed it, which the budget cannot see.
  The other residuals UNCHANGED, checked.
- **Added in #686 part 3** (2026-10-19, OpenShell 0.1.4, Docker driver): bind mode is built, as the `openshell-bind`
  venue, and the "Bind mode bypasses the filesystem policy" residual above is now real and measured. Upstream says it
  in its own docs (docs/how-it-works/sandboxes/runtimes.mdx): "Bind mounts expose gateway-host files to the sandbox
  and can bypass workspace isolation and filesystem policy." What holds there is the worker's: `/job`, `/inbox` and the
  overlay bound read-only (EROFS on a write, measured), and every bind target listed in the policy (a `read_only` path
  refused a write, measured; the read-back unchanged by the listing, measured). NEW residuals, stated: **the binds ride
  `--driver-config-json`, which upstream calls experimental**, so a patch release may change its shape or its checks,
  which the exact version pin and the conformance lane's bind pass catch only as far as a run can; the gateway's bind
  settings are learned from a probe create's refusal (no read reveals them; the order of the three settings checks
  before the reserved-target one is measured), and the admitting answer is a provisioning failure that LEAVES a sandbox
  in phase `Error` (measured), deleted on every answer and, after a crash, by the boot reaper; a gateway reconfigured
  within the probe's ten-minute cache can still refuse a job's create (one infrastructure retry, then refused before
  spend). A worker uid other than 1001 is MEASURED to work (`run_as_user` 2000 ran as 2000 and wrote a bind as 2000);
  the Podman driver is refused for bind mode outright. The other residuals UNCHANGED, checked.
- **Added in #704 part 3** (2026-10-20, AMENDED 2026-10-20 (#704), read at the pin v0.1.4): **more values in the
  supervisor, still no shared provider.** A project secret bundle's `endpoints` variables become keys of per-job
  providers, one per bundle host (`<sandbox>-b<n>`, `DES-OPENSHELL-VENUE`, "Project secret bundles"), so the
  supervisor holds up to 64 more values than a trigger's `run.secrets` could put there, whatever the operator's
  manager held at the job's start: the "Supervisor compromise" residual's quantity widens, its kind does not (every one
  is a value the job would have held on any venue). Each such provider is created, labelled, attached and deleted per
  job exactly as the job's own is, and swept by the boot reaper; none is shared across jobs, so this row's "What would
  reopen or widen it" (a layer holding a credential the job would not have held) is NOT reached. NEW residual, stated:
  at a bundle host only that host's bundle variables resolve, because the pinned model binds one provider per
  endpoint (proto/sandbox.proto `NetworkCredentialBinding`), so another credential sent there is refused 403
  `credential_endpoint_mismatch` by the supervisor (crates/openshell-supervisor-network/src/l7/relay.rs) rather than
  swapped: loud, never a leak; every host the job's own credentials are known to go to (a forge's, a callable model's
  composed `baseUrl`, a model endpoint's, an HTTP MCP server's) is refused as a bundle host for it (review round 1). The
  other residuals UNCHANGED, checked.
- **AMENDED 2026-10-22 (#730): a readable runner, and what it exposes.** OpenShell's connect broker reads the
  connecting process's memory, which a non-dumpable runner refuses, so on both OpenShell venues the supervisor and the
  runner run under a readable node (`observableRunner`, `PI_RUNNER_OBSERVABLE=1`; `0755` installed, `0555` at runtime).
  The exit-line key they hold is then kept from the job's tools by THREE things (review round 1): OpenShell's workload
  seccomp (`process_vm_readv`, `ptrace`, `pidfd_getfd`); Yama for `/proc/<pid>/mem`, the worker refusing the venue
  before spend unless the host's `ptrace_scope` is EXACTLY 1 (`openshell-ptrace-scope-unprotected` at 0 or unreadable,
  `openshell-ptrace-scope-too-strict` at 2 or 3, where ATTACH is admin-only so the broker itself cannot read the
  workload and the job would reserve then fail); and `ulimit -c 0` in the entrypoint, so a core of a holder (a
  `SIGABRT` between the job's own processes) carries no key (dash sets soft and hard together; OpenShell's seccomp
  already refuses `prlimit64` on another pid, and the line stays because the default soft limit is not known; a file
  `core_pattern` writes nothing, a pipe one goes to a host-root handler outside the sandbox). This makes the key's protection depend on a host sysctl and on the core limit, named
  as residuals of this venue rather than silent assumptions. Measured: a tool child reads a dumpable ancestor's environ
  (placeholders and configuration only, no secret value) and can reopen a holder's `/proc/<pid>/fd/0`, `1` and `2` (a
  fd link needs `PTRACE_MODE_READ`, not `ATTACH`), so it can break or garble a steered job's frame stream or the
  worker's exit-line read, but never forge a signed line (each frame and exit line is MAC'd under the key) nor read the
  key (frame 1 is consumed before any tool exists). The upstream fix that would restore a non-dumpable runner is
  `OQ-049`.
- **Related**: `OQ-011` (the custody half of its close condition is admitted on this venue, the accounting half
  stays open), `OQ-012` (a vendor runtime builds the box itself, so its isolation words are `asserted`), `OQ-028`
  (closes on this venue once #684 ships; **closed there since #684 part 2, AMENDED 2026-10-19**; a secret bundle's plain
  variables travel by file there, so it stays closed, **AMENDED 2026-10-20 (#704)**), `OQ-048` (a manager through OpenShell itself). `OQ-004` is not related in the sense its warning names: this is the
  secrets proxy, and the allowlist proxy stays squid on Docker and Podman.
- **Needs**: maintainer ratification that a vendor supervisor may hold the job's credentials and see its provider
  and forge plaintext, bounded by token scope and the provider spend limit rather than by trusting its code, given
  that the venue is opt-in and Docker and Podman keep the agent-held key.

## OQ-049: An OpenShell broker that can observe a non-dumpable workload

- **Status**: **OPEN** (2026-10-22, issue #730). A follow-up ask on upstream OpenShell, not a change this project makes.
- **What it is**: OpenShell 0.1.4's sandbox mediates every workload `connect` with a seccomp user notification whose
  broker runs as the workload uid with no capability and reads the caller's `sockaddr` out of the caller's memory
  (`process_vm_readv`, then `/proc/<tid>/mem`, `openshell-sandbox/src/linux/task_memory.rs`), and hashes the caller's
  and every ancestor's `/proc/<pid>/exe` for its binary identity (`openshell-binary-identity`). A workload process that
  exec'd a binary its uid cannot read is not dumpable, and all of that is then refused, so such a process reaches
  nothing (measured, #730). pi-dispatch's exit-line key protection (issue #545) relied on exactly that non-dumpability,
  so on this venue it had to give it up and lean on the sandbox's seccomp and Yama instead (`OQ-047`, `observableRunner`,
  the `ptrace_scope` refusal). OpenShell's own startup probe states the assumption it rests on: "an exec'd workload must
  be observable by its same-UID ancestor".
- **What would close it**: an OpenShell release whose broker can observe a non-dumpable workload, for example by
  reading the `sockaddr` from the notification's own data rather than the caller's memory, or by a configured
  `CAP_SYS_PTRACE` the broker alone holds. Then pi-dispatch could keep the exec-only (non-dumpable) `runner-node` on the
  OpenShell venues too, and drop both `observableRunner` and the `ptrace_scope` refusal.
- **What it costs while open**: the exit-line key's protection on the OpenShell venues depends on the host's Yama
  setting (refused unless exactly 1) and on OpenShell's workload seccomp, rather than on the runner being unreadable as on
  `local` and `podman`. Named in `OQ-047`.
- **Related**: `OQ-047` (the layer's residuals, where this venue's key-protection trade-off lives), `OQ-011`.
- **Needs**: an upstream OpenShell capability; tracked here so the worker's `ptrace_scope` refusal and the readable
  runner can be removed when it lands.

## OQ-048: 1Password (or any manager) through OpenShell itself

- **Status**: **OPEN**, not built (2026-10-20, issue #704 part 3). Recorded so both later routes stay possible and
  neither is mistaken for something this repository ships.
- **Position**: a project secret bundle (`DES-PROJECT-SECRET-BUNDLES`) reads the operator's manager through the
  RESOLVER SEAM, a command the operator writes that runs on the worker host once per job start and prints the
  environment. That seam already covers 1Password's unattended route, a read-only, Environment-scoped service
  account whose token stays in a host file the job cannot see (`docs/secrets.md`'s recipe, placeholder paths only),
  and on the OpenShell venues the values it prints then take the per-job provider path (`DES-OPENSHELL-VENUE`). What
  is NOT built is a route where OpenShell itself, rather than the worker, talks to the manager. Two exist at the pin
  (v0.1.4, `5a7728c`), and each needs something this project does not have:
  - **An operator-owned provider attached per job.** 1Password's OpenShell integration (Beta, 1password.dev,
    "nvidia-openshell") creates a provider from the desktop app; the worker would attach that one provider to every
    job's sandbox (`sandbox create --provider`, repeatable; `sandbox provider attach` works on a running sandbox). It
    collides with `OQ-047`'s rule that no provider is shared across jobs (a long-lived provider is "a layer that holds
    a credential the job would not have held", and its endpoints would be the vendor's profile, not the worker's
    generated policy, `CONST-VENUE-EGRESS-LAYER`'s second condition), and with the integration's own terms: an
    approval per connection in the desktop app and access that lasts a TTL, after which "OpenShell stops resolving
    the placeholders" (the declined route of #704's 2026-10-19 decision). Unattended jobs cannot wait on either.
  - **The gateway's external credential driver.** A gateway can store provider secrets through one external
    credential driver over a Unix socket (gateway.toml `[openshell.gateway] credential_drivers = ["<name>"]` and a
    `[openshell.credential_drivers.<name>]` table with `transport = "uds"`, an absolute `socket_path` and an optional
    absolute `command`; at most one enabled driver per gateway: crates/openshell-core/src/config.rs,
    crates/openshell-server/src/credentials.rs). The contract is proto/credential_driver.proto (service
    `CredentialDriver`: `GetCapabilities` with protocol 1.0 metadata and the `openshell.credentials.contract`
    capability, `StoreCredential`, `DeleteCredential`, `ResolveCredentials` by gateway-issued handle, an optional
    `ListCredentials`). Handles are resolved when a sandbox's provider environment is built
    (crates/openshell-server/src/grpc/policy.rs `load_sandbox_provider_environment`, through
    `resolve_provider_handles`), so a value would be fetched per sandbox, not per worker read. What it would need: a
    driver process on the gateway host holding the manager's credential (for 1Password, the service-account token);
    a mapping from the gateway's `StoreCredential` (which hands the driver the VALUE, at `provider create`) to a
    read-only manager, which has nothing to store into, so the driver would have to keep per-job values itself and
    resolve only those, or a provider created from handles rather than values, which the 0.1.4 CLI does not offer;
    and acceptance that the driver is gateway-WIDE, replacing the default encrypted storage for every provider,
    the worker's per-job ones included. A driver is code that would live outside this repository, per manager.
- **Decision recorded, not reversed here**: nothing 1Password-specific is in this repository, by decision (the
  repository is public: no keys, no account, no lab). The seam stays a command (`#206`, `#209`), and the recipe in
  `docs/secrets.md` uses placeholder paths only.
- **What would move it**: a manager integration that works headless with a per-job scope (no per-connection approval,
  no TTL shorter than a job), or an OpenShell release whose credential driver can resolve a reference the worker names
  per job without being handed the value; either is measured at its pin before any code.
- **Related**: `OQ-047` (no shared provider), `OQ-028` (what the resolver seam's values cost on each venue),
  `DES-PROJECT-SECRET-BUNDLES`, `DES-OPENSHELL-VENUE`.

## OQ-050: A terminal in the browser for sandboxes, through a separate gateway

- **Status**: **ADOPTED and IMPLEMENTED** (2026-11-02, issue #754), by the maintainer's explicit decision and approval
  of the reviewed implementation plan. The answer/threat model was committed before gateway code; subsequent live
  Docker/rootless-Podman and genuine-HTTPS browser evidence is recorded in `DES-SANDBOX-GATEWAY-ATTACH-ONLY`.
  The decision issue's earlier hold is superseded by that approval; GitHub closure remains the final pull request's.
- **Question**: Should a sandbox shell open inside the browser, through a process other than the console?
- **Answer**: Adopt the separate, opt-in, attach-only gateway specified by `REQ-SANDBOX-BROWSER-GATEWAY`,
  `DES-SANDBOX-GATEWAY-ATTACH-ONLY` and `INT-SANDBOX-GATEWAY-CONTRACT`. It has its own process, hostname and tab;
  the console keeps its CSP and gains no pty, WebSocket or runtime socket. Only a human operator may attach to an
  existing tracked local/Podman sandbox after fresh same-token step-up. The native opener and command-copy route stay.
- **The accepted limits (AMENDED #792, 2026-11-02)**: one writing browser
  driver plus at most three read-only watchers per immutable sandbox incarnation, opt-in per exact driver/epoch; a single-use 60-second grant
  bound to that operator's live console session, initiating tab and gateway browser cookie; no phone terminal; input
  idle expiry from `PI_SANDBOX_IDLE_MINUTES` for drivers; watches use their own console lease plus driver
  lifetime. Watch output can reveal echoed sensitive input, so the driver always sees a persistent named roster
  with Remove, and new output waits for its rendered revision acknowledgement. Audited opens/ends retain no bytes. Closing the browser
  detaches; it never starts or ends the sandbox. The existing confirmed End action remains separate.
- **Threat model recorded before the build**: the new design entry enumerates hostile pages, guessed/public intent
  IDs, another tab/browser, stolen sessions, revoked authority, hostile terminal output, replaced containers,
  concurrent connections and resource exhaustion, with acceptance counterexamples. In particular a public rendezvous
  ID cannot bind an attacker's cookie: a distinct, one-use secret handoff verifier is consumed before the immutable
  cookie binding, while the original console tab retains its own proof for step-up. Attachment grants stay server-side.
- **Residuals accepted, not removed**:
  - The Docker socket is still root on that host. An attach-only code path does not restrict what a compromised
    gateway could ask that socket to do. Rootless Podman's socket still grants the runtime account's whole reach.
  - A second network listener and a maintained terminal renderer add origin, protocol and parser attack surface.
    Separate hostnames prevent the gateway from receiving the host-only console cookie; another port alone does not.
  - Same-token step-up stops a stolen session alone from buying a new attachment. Theft of the complete live browser
    context, reauthentication credential or trusted control channel remains outside that promise. Revocation has a
    bounded propagation interval, at most the five-second authorization lease, rather than instantaneous effect.
  - A bootstrap-only secret traverses a URL fragment and is immediately removed before its same-origin POST. It
    grants no shell, but browser history/extensions can observe it before removal; expiry and single use bound, not
    erase, that exposure. The UI's desktop-width policy is not an unspoofable device identity.
- **Reopen if**: live Docker/Podman measurements refute safe detachment without stopping the existing shell, the
  chosen terminal cannot meet the actual gateway CSP, the cookie/tab proof cannot survive the real origin round trip,
  or an implementation needs container creation, exec, new credentials or console WebSocket/pty authority.
- **Related**: `DES-OPERATOR-CONSOLE`, `DES-SANDBOX-OPENS-IN-THE-OPERATORS-TERMINAL`,
  `REQ-SANDBOX-FROM-THE-CONSOLE`, `REQ-RESURRECTABLE-SANDBOX`, `OQ-051` (UNCHANGED, checked).

## OQ-051: Whether a model may answer a parked question with no person's confirm

- **Status**: **CLOSED for a project's council** (2026-12-22, issue #1241, the owner's decision of 5 Dec), **OPEN for an answer rule**. Recorded 2026-10-27, issue #753, before implementation; #772 implements drafting only. A draft is
  still sent by a person, and nothing here is inferred for one from what a council may do.
- **How it closed for a council** (`REQ-PROJECT-COUNCIL`, `decide`). **Part 1**: `CONST-TRIGGER-AUTHOR-GATE` has a door for it, its clause "Council", with what association
  the answer carries (none) and what the audit names (the council of the project). **Part 2**: the measured rate is the council's own
  shadow record, on that project's own requests: of the newest ten it would have settled and a person then decided, at least nine the
  same (`councilBar`), by the same members under a mandate that held everything it may decide now. It is measured with whatever text the
  project's issues hold, judged again before every settle, and one the person overrules counts against it. What the rate cannot say of a
  text nobody has written yet is bounded by code: the floor, the mandate, the closed acts, and the texts that are in no mandate at all.
- **Position today**: `REQ-PARKED-ANSWERER` implements draft-only assistance: a draft job classifies and drafts, and a person
  sends through the console's answer action. Two further modes were drawn in the design's first version and are
  **not** proposed (`/parked/rules` shows sending without a person as one locked step, "Send without me"):
  - sending after a wait unless a person steps in;
  - sending when the model is sure, and telling the person after.

  Both would take a run from parked to resumed with no person's say-so. That matters in two ways.
- **1. The constitution has no door for it.** `CONST-TRIGGER-AUTHOR-GATE` admits a console job only when an operator
  confirms a previewed change with a single-use ticket bound to their session. It says the audit log names the person,
  and that is what makes the reply's GitHub association `OWNER`. A send with no confirm would be a third door:
  - a model's answer under a hand-written rule;
  - marked as such, and never as `OWNER` or as a person.

  It needs that entry amended in the same pull request that builds it, with the association it carries and what the
  audit row names instead of a person.
- **2. Which category a question is in is a model's judgment.**
  - **An honest mistake.** A product decision worded like a convention question ("which limit should the export
    use?") can be classified as a convention and drafted from a source that does not decide it.
  - **A steered one.** The question is written by the parked run's agent, which read issue text anyone could write.
    Text that steers the agent's question can steer the classifier and the drafter that read it.

  A person reading the draft catches both while a person sends. Once nobody does, only the bounds remain:
  - the closed allow list and the minimum confidence;
  - the rule that a draft with no cited source is never offered;
  - an overturn rate that drops a sending rule back to drafts.
- **What would close it for an answer rule**:
  - A constitution amendment (part 1). The council's clause names councils alone.
  - A measured misclassification rate (part 2). It comes from rules run in `classify` and `draft` mode, comparing the
    model's verdict and draft with what the person sent, over a stated number of questions per repository, adversarial
    issue text included. A sending mode would be allowed only where that rate is under a bound this row names.
  - Until both, a run answered with no person does not exist, and `REQ-ZERO-TOUCH-RATE` counts every answered run as
    touched.
- **Related**: `REQ-PARKED-ANSWERER`, `DES-ANSWERER-REPLIES-THROUGH-THE-PARKED-ANSWER-PLAN`, `REQ-AWAIT-INPUT`,
  `CONST-TRIGGER-AUTHOR-GATE`, `CONST-ISSUE-TEXT-IS-DATA`, `OQ-014`.

## OQ-052: A log line has no author, and structured fields do not bound cardinality

- **Status:** Decided for #735/#743 admission; residual remains explicit.
- **Decision:** A signed collector authenticates its delivery, not the person who caused an error. Only an operator-reviewed source/rule may start a read-only bounded investigation or file a reviewed issue. No direct fix or child-chain path is permitted. Human repository authorization remains necessary before code changes.
- **Cost residual:** Attackers can vary structured field values as well as message text. Fingerprint hashing is an identity mechanism, not a cardinality limit. Source daily, rule daily and active-fingerprint caps bound admitted work; the existing global/scoped dollar windows still apply. Tuning those bounds remains the operator's responsibility. A low-quality fingerprint may group unrelated incidents or spend the admitted cap on noise.
- **Evidence:** `worker/src/watch-contract.mjs`, `watch-store.mjs`; `CONST-TRIGGER-AUTHOR-GATE`, `REQ-WATCH-TRIGGER`.

## OQ-053: Decision placement, board memory and model confidence

- **Status:** Decided for #743 with measured classifier behavior and named residuals.
- **Decision:** The first decision runs once in a fresh ordinary metered container, preserving the existing key custody and budget gates. No model client is added to the receiver or host. Shadow mode is the default and active selection is an operator opt-in. Input-only pricing must still pass the pinned runtime's conservative bound. Typed questions use pi 1.4.0's classifier interface, not an assumed endpoint from the proposal.
- **Board:** Agent outputs are proposals only. A person adopts structure, notes remain attached to their run, and only adopted configuration reaches the next job. Board versions/proposals are capped at twenty and retained with seven-day TTL; deletion of a watch rule does not confer authority on an orphaned board.
- **Residuals:** A classifier probability is not a proof of correctness. Operator-listed structured values are still attacker data. Failed or uncertain calls use the reviewed issue fallback; provider failures can retain a conservative full hold. Private traces are bounded and can expire or be unavailable, which surfaces explicitly. Direct fix mode remains refused. New pull adapters must preserve bounded deterministic collection and keep collector credentials on the host.
- **Traces:** `DES-DECISION-MODEL-BEFORE-THE-JOB`, `INT-WATCH-TRACE-STREAM`, `INT-WATCH-BOARD-FILE`, `CONST-BUDGET-BEFORE-TOKENS`.
- **Pointer (2026-11-29, #1136, PROPOSED, spec only):** the decision above still rejects a host model client and a resident decision agent for watches and dispatchers. A resident service (`REQ-RESIDENT-SERVICES`) is a separate kind for operator code: it may call a decision model inside its own supervised container, admitted before each start by the classifier rule a watch decision also meets (a listed classifier on a priced api, input only) and metered by the runner's guard, and its residuals are `OQ-062`, not this entry's.

## OQ-054: A GitHub App created from the console

- **Status**: **RESOLVED 2026-12-10** (issue #1265, round #1293 PR 9), opened by issue #774's prerequisite specs. What was
  built, each part of "What closes it" below in turn:
  - **Manifest submission**: by the setup child's loopback listener (`setup github --frames`, `INT-CONSOLE-SETUP-HOST`,
    "The GitHub App"), never by the console: its form behind a 32-byte door only the confirming person's answer carries,
    served `no-store` and `no-referrer`, under a policy of its own that lets it post to `https://github.com` alone. The
    console opens it as a link in a new tab, so its own CSP and `form-action 'self'` are UNCHANGED.
  - **Callback origin and state binding**: GitHub's way back reaches that listener on 127.0.0.1, never the console; a
    32-byte `state` the child made, the console never holds, compared in constant time. A browser not on the host
    pastes the address it ended on, judged by its shape (exactly the listener's `/callback`) and then its state.
  - **Expiring single-use code**: converted once per setup, every later callback refused `code-used`; a conversion
    GitHub refuses ends the setup; GitHub's way back is waited for 10 minutes and the setup lives 30.
  - **An explicit confirmed credential write**: Create on GitHub writes nothing; Write the key on the host is its own
    preview and Confirm, bound to its plan's digest, under the setup lock, at 0600 by an exclusive create; the
    installation id its own; a copy to another host its own, sealed to that host's key by the child that holds the key.
  - **Failure recovery**: each refusal a closed reason in words; a key file written whose lines were not is `partial`
    and said; an App GitHub created whose setup then ended is named, with its deletion on GitHub's own page.
  - **Secret custody**: the key, the webhook and client secrets, the code and the state stay in the child; only a sealed
    copy of the key leaves it. The end-to-end test greps the keyspace, the logs, the audit and every answer for them.
  - **CSP and headers**: none of the console's changed; the form page's own policy is the child's.
  - **Counterexamples, tested**: a missing state, a wrong one, another setup's, a replayed code, a late callback after
    the setup ended and a pasted address that is not the listener's (`worker/test/github-app-frames.test.mjs`,
    `admin/test/console-actions.test.mjs`). `REQ-CONSOLE-SECURITY`, `DES-GH-APP-MANIFEST-SETUP`,
    `DES-BROWSER-FIRST-RUN-SETUP` and `INT-CONSOLE-SETUP-HOST` changed in the same pull request.
  - **What stays**: the owner's one check of the real flow against github.com (a throwaway App) waits for the owner, since
    a test makes no connection off its machine; until then GitHub's echo of `state` on the way back is read from its
    documentation, not measured. A tunnel's browser reaches the form only where the listener's port is forwarded too.
  - **Residual, a console reached on its local network** (security review of #1265, ACCEPTED as the console's own LAN
    posture, `REQ-CONSOLE-SECURITY`): the form served on the LAN address travels in plain HTTP, and so does a pasted
    address. Anyone on that network who can alter traffic can rewrite the form's `redirect_url` and receive GitHub's
    one-time code, and converting a code needs no authentication, so they would get the App's private key and its webhook
    and client secrets. The create's preview on such a console says so on its own line behind a danger confirm, and names
    the safer ways: a browser on the host, or an ssh tunnel that forwards both the console's port and the setup's.
  - **Residual, a browser on another machine**: GitHub sends it to its own `127.0.0.1:<port>`, so whatever listens on that
    port of that machine receives the code (the same preview line says it). An ssh tunnel that forwards the setup's port
    makes that port the host's listener.
  - **Narrowed by the same review**: the form is served once per door and only while no App was created and no
    conversion runs, the LAN side closing once it was served or GitHub created the App; the loopback listener answers its
    own name alone (`127.0.0.1:<port>` or `localhost:<port>`, 421 otherwise); a callback with no state of the setup's is
    counted and never said, so a page in a browser on the host cannot fill the refusals the person reads; and the browser's
    callback and the pasted one hold its code and state to one rule (letters, digits, `_` and `-`, no dot, so `..` never
    turns the conversion into another endpoint).
- **Question**: can the browser create a GitHub App without weakening the console's origin/CSP and
  side-effect-free GET contracts? `DES-GH-APP-MANIFEST-SETUP` posts a manifest to github.com and receives a GET
  callback whose code conversion writes credentials. The console's unchanged `form-action 'self'` blocks that
  POST, and a credential-writing GET is not an existing console read.
- **Current decision**: `DES-BROWSER-FIRST-RUN-SETUP` does not implement that flow or admit a forge token form
  or host-login mutation. GitHub is an optional setup step backed by published doctor status, Connections and
  the complete host `setup github --webhook-url <url>` or `--no-webhook` command. The wizard asks which shape.
  The existing terminal manifest flow is UNCHANGED, checked; a setup card's proposed browser choices are not
  evidence of shipped capabilities. The three other #774 authority decisions are settled, not blocked here.
- **What closes it**: a separately reviewed protocol that specifies manifest submission, callback origin/state
  binding, expiring single-use code handling, an explicit confirmed credential write, failure recovery, secret
  custody and any justified CSP/header change, with browser and hostile-callback counterexamples. Merely allowing
  an external form or writing on GET is not that decision. `REQ-CONSOLE-SECURITY`, `DES-OPERATOR-CONSOLE` and the
  relevant interfaces must change in that same decision before implementation.

## OQ-055: Dispatcher input adapters and their read credentials

- **Status**: **PROPOSED, OPEN, spec only** (2026-11-02, issue #776). This question grants no new input kind.
- **Question**: which authenticated read-only adapters should feed dispatchers, with what identities, replay
  bounds and credential custody? Existing signed findings and file/journald/Loki collection are precedents.
  Existing issue/comment/pull-request deliveries do not imply push, merged-commit, deployment, organization,
  advisory or CloudWatch collection. The cards' EventBridge/CloudWatch and git-change fixtures are proposals,
  not a claim that receiver filters or pull readers already support them.
- **Current decision**: `REQ-DISPATCHERS` admits only explicitly reviewed readers and structured projections.
  Input adapters run deterministically on the host, not in a resident agent. Forge read credentials remain
  host-held and repository-scoped for each read where the forge supports it; cloud read credentials remain
  host-held, least-privileged to declared resources and renewed there. No adapter hands its credential to a
  decision or LLM container. Provider keys are the separate job credential path. An event's signature or a
  merged commit proves neither the event author's write authority nor permission to start a forge job.
- **What closes an adapter's part**: a build specifies and tests its exact event vocabulary, projection and
  canonical target/source/event identity; payload signature or authenticated polling; pagination and bounded
  backfill; cursor fencing and replay retention; late/out-of-order events, deletion/rotation and a missing
  cursor; count/byte/rate/age ceilings; source fact expiry; and the credential's permission scope, holder,
  lifetime, refresh and revocation behavior. Forge reader roles must be verified against that forge's source
  or API behavior rather than assumed to be read-only from their names. CloudWatch must name the concrete
  read API/resources or signed ingress route before choosing SDK/credentials. Unknown/expired credentials or
  an ambiguous cursor stop that source loudly; no credential expansion or reset-and-replay fallback is allowed.
  The future dispatcher interfaces and the proposed entry are amended in the same build.
- **Traces**: `REQ-DISPATCHERS`, `DES-DISPATCHER-ADMISSION`, `CONST-TOKEN-SCOPED-PER-JOB`,
  `CONST-HMAC-OVER-RAW-BODY`, `INT-WATCH-EVENT-CONTRACT`, `OQ-052`.

## OQ-056: Long-lived LLM dispatchers, reservations and credential lifetime

- **Pointer (2026-12-05, #789)**: workflow mode (`DES-DISPATCHER-WORKFLOWS`) answers the lifetime part for
  dispatchers: a workflow lives for days while no container, reservation or credential outlives its step; each step
  holds its own cap and its credentials only for its job. The question stays open for what it asks beyond that.

- **CORRECTED 2026-11-29 (#1136), stale citations**: the question below asked about living beyond `REQ-JOB-TIMEOUT-30M`,
  which is SUPERSEDED by `REQ-JOB-ACTIVITY-LIMITS` (issue #888): a job its activity watch covers has no 30-minute bound,
  while one no watch covers, or one holding an expiring credential nothing renews, keeps the 30-minute wall clock as a
  fallback (`WALL_CLOCK_FALLBACK_MS` in `worker/src/job-limit-rules.mjs`, `keepWallClock`); and on a venue that binds
  its folders, with an image declaring `credentialRefresh`, a job renews its GitHub App token and subscription snapshots
  while it runs (`INT-CREDENTIAL-DROP`). So "no rolling in-container credential refresh is admitted" below is true of
  dispatchers, by their own choice, and no longer of jobs; the dispatchers' 30-minute bound on their LLM helper jobs
  stays, deliberately (`DES-DISPATCHER-LLM-ENGINE`). The question is otherwise unchanged and still OPEN for dispatchers.
- **Pointer (2026-11-29, #1136, PROPOSED, spec only)**: this entry has no resident part. Resident services
  (`REQ-RESIDENT-SERVICES`) are a separate kind, for operator code, and answer this entry's closing list for residents
  only, item by item, in that entry's table; their residuals are `OQ-062`. A dispatcher never becomes a resident, and
  "The resident Jev model container is rejected" below stands.
- **Status**: **PROPOSED, OPEN, spec only** (2026-11-02, issue #776). Deciding long LLM runs is a separate issue.
- **Question**: should an LLM dispatcher ever remain alive beyond its helper jobs' 30-minute bound (CORRECTED
  2026-11-29, #1136: it cited `REQ-JOB-TIMEOUT-30M`, superseded), and if so how are isolation, paid exposure,
  cancellation, resource fairness and credentials bounded throughout its life?
- **Current decision**: `DES-DISPATCHER-LLM-ENGINE` uses ordinary fresh read-only jobs of at most thirty minutes.
  Waiting for a later event happens in deterministic host collection, not inside a paid container. No hourly
  hold, rolling in-container credential refresh or reusable model session is admitted. The resident Jev model
  container is rejected by the selected architecture, not left implicitly enabled by this question.
- **What closes it**: a separate justified lifetime decision must specify the wall-clock limit and stop path,
  per-phase spend bound and atomic hold renewal, accounting across UTC/window boundaries and crashes, fair
  worker/scoped resource use, credential expiry/rotation/revocation and custody on every supported venue,
  event/intent replay semantics and what state may cross trust populations. It must amend the affected
  `REQ-`, `DES-`, `INT-` entries and any constitutional constraint it actually relaxes, with paid-boundary,
  hostile-input, cancellation and restart counterexamples. Merely naming a timeout per trigger, one hour's
  budget or refreshing tokens does not establish those properties. Until then the contrary card details are
  blocked proposals, not implementation requirements of #776.
- **Traces**: `REQ-DISPATCHERS`, `DES-DISPATCHER-LLM-ENGINE`, `REQ-JOB-ACTIVITY-LIMITS`,
  `CONST-ISOLATION-CONTAINER-PER-JOB`, `CONST-BUDGET-BEFORE-TOKENS`, `CONST-TOKEN-SCOPED-PER-JOB`,
  `REQ-RESIDENT-SERVICES`, `OQ-062`.

## OQ-057: Dispatcher authority beyond read-only local jobs and person adoption

- **Pointer (2026-12-07, #1254; IN FORCE 2026-12-08)**: a project's roadmap drive has one narrow door of its own, the
  "Roadmap drive exception" of `CONST-TRIGGER-AUTHOR-GATE`, in force since the owner accepted it on PR #1280 (8 Dec),
  with that day's widening: what a job or a resident of the project puts in Now counts, and the switch opens at its
  bar to anyone. It answers this
  entry's list for the roadmap alone (who authorizes each target and flow and how it is checked again, opt-in, spend
  before spending, provenance, audit, the stop, and counterexamples for self-widening, target switching and replay).
  Dispatchers gain nothing from it.

- **FIRST HALF CLOSED (2026-12-26, #1268; the owner's decision)**: a dispatcher may start a forge or code-changing job with no
  admitted human actor, by the "Dispatcher exception" of `CONST-TRIGGER-AUTHOR-GATE` and by nothing else: from a list a person
  wrote, on the issue its watch rule keeps, in shadow until nine of the newest ten were right by a person's word and a person
  switched it on. That entry answers this one's list (authorization and how it is checked again, opt-in, spend, provenance, audit,
  the stop, and the counterexamples for self-widening, target switching and replay). **The second half stays open**: a trigger
  proposal is adopted by a person alone (`DES-DISPATCHER-TRIGGER-PROPOSALS`), and no switch changes that. What stays measured:
  the marks on each start in shadow are the failure rate this entry asked for.

- **Pointer (2026-12-05, #789)**: a workflow dispatcher's step gains no authority: it is a read-only local job whose
  one output is a wait, a finish or a stop for a person (`INT-DISPATCHER-WAIT-FILE`). Child jobs and proposals stay
  open here.

- **Status**: first half **CLOSED** 2026-12-26 (issue #1268), second half **OPEN** (2026-11-02, issue #776).
- **Question**: may a dispatcher ever start a forge/code-changing job without an admitted human actor, or apply
  a trigger proposal without a person's confirmation? These are separate powers requiring separate decisions;
  accepting one must not imply the other.
- **The decision until 2026-12-26**: dispatchers request only listed local read-only jobs. They write no code, forge comment,
  label or issue and never acquire a write token (still true of a step: a job it starts has that automation's own). A person adopts trigger proposals through current validated
  authority or edits the reviewed file by hand; no hand-written switch enables autonomous adoption. The
  `review-router` card's machine-started forge reviews and its contrary adoption language are rejected for this
  proposal. #766's agent role/delegation remains unchanged and is not a token a dispatcher receives. `OQ-051`'s
  unanswered question about autonomous parked answers is separate and remains open.
- **What closes either part**: explicitly amend `CONST-TRIGGER-AUTHOR-GATE` for the new door, identify who
  authorizes each target and flow and how current authorization is rechecked, and specify pre-agent flow
  opt-in, pre-spend list/cap enforcement, provenance marked as machine authority, immutable audit and operator
  stop/revocation semantics. Automatic rule application also needs protected-field and future-fire gates that
  cannot remove a person's narrowing, as #766's deferred agent-added-trigger work requires. Measure failure
  rates on both honest mistakes and attacker-controlled events/text, with counterexamples for self-widening,
  target switching and replay. Human review of the proposed authority amendment is necessary; a successful
  classifier probability is not authorization. Dispatchers get no merge power regardless: `CONST-MERGE-NEVER-AUTOMATIC`'s
  only exception is a person's merge grant on one trigger (#834), and no dispatcher can write or widen one.
- **Traces**: `REQ-DISPATCHERS`, `DES-DISPATCHER-TRIGGER-PROPOSALS`, `CONST-TRIGGER-AUTHOR-GATE`,
  `CONST-MERGE-NEVER-AUTOMATIC`, `REQ-AI-TRIGGERED-RUNS`, `OQ-051`, `OQ-052`.

## OQ-058: Adding another browser from a signed-in browser

- **Status**: **OPEN** (issue #849). Not admitted.
- **Question**: may a person signed in on one browser sign in, or remember, a second browser from the console itself
  (a link or a code the first browser shows), without the host?
- **Current decision**: no. A browser is remembered only within 10 minutes of a credential the host gave (a token, or a
  link a host command minted), and a second browser needs the host again: `./pi-dispatch console`, `pi-dispatch-console
  link`, or a token. A session near its twelfth hour that could mint another session would never end, and with
  remembered browsers that becomes a foothold that renews itself. A default-bound console's browsers are already on the
  host or hold an SSH login, so the cost today is one command. Viewer invitations (`setup-viewer-add`) are the one
  browser-made link, and they make a viewer session that cannot be remembered.
- **What closes it**: a design in which a browser-made sign-in is bounded by the session that made it (it ends no later,
  and Sign everyone out and the maker's sign-out end it), is always audited as the maker's, cannot be remembered or can be
  only with a fresh credential, and has a threat model for a copied session cookie making one; or a decision that the
  host step stays.
- **Traces**: `REQ-CONSOLE-SECURITY`, `DES-OPERATOR-CONSOLE` ("Remembered devices"), `INT-CONSOLE-SETUP-HOST`,
  `INT-CONSOLE-DEVICES-STORE`.

## OQ-059: Who may answer an owner question

- **Status**: **ACCEPTED RISK** (issue #917).
- **Question**: a question a skill asks with the cue `owner-decision` is meant for the repository's owner. Should only the
  owner, or a named list of people, be able to answer it on the forge?
- **Current decision**: anyone the comment trigger's author gate admits may answer (`CONST-TRIGGER-AUTHOR-GATE`), as
  anyone it admits may start that trigger's work today. No per-trigger answerer list: the answer starts a new run of the
  asking trigger, which that same author could start, and with `approve-decline` only `/approve` or `/decline` binds.
  The console's answer is person-only and audited.
  AMENDED 2026-12-31 (#1736): a session under a person's grant withdraws such a question only where that person ticked owner's decisions, and answers it only there too (its second half).
- **What closes it**: a per-trigger answerer list (forge ids, or a role the forge reports), checked at binding before any
  spend, or a decision that the author gate is the right bound.
- **Traces**: `REQ-QUESTION-LIFECYCLE`, `CONST-TRIGGER-AUTHOR-GATE`, `INT-QUESTION-STATE-CONTRACT`.

## OQ-060: An Azure work item's close is not seen by the question sweep

- **Status**: **OPEN** (issue #917).
- **Question**: the sweep closes a question whose item merged, closed or is gone, by one read of the item. On Azure
  DevOps a pull request says `completed` or `abandoned`, but a work item's closed states are its process template's own
  words (Done, Closed, Removed, or a custom one), which the host cannot know.
- **Current decision**: a work item's question is not read (`readItem` answers `state: null` for one) and waits for an
  answer, a withdraw or its 30-day expiry. A 404 is not read either, since no read is made.
- **AMENDED 2026-12-13 (#1309), a waiting job**: the same holds at pickup. A job on a work item that closed while it
  waited starts and is logged `item_state_unknown` with `no-state`, where on the other forges it ends `item-closed`
  (`DES-ITEM-CLOSED-AT-PICKUP`). One that is gone starts too: a 404 drops a job only where a look read the item before,
  and no look reads a work item.
- **What closes it**: reading the work item type's state categories (`Completed`, `Removed`) from the project's process
  and mapping a state to them, with one more read per check, or a decision that expiry is enough.
- **Traces**: `REQ-QUESTION-LIFECYCLE`, `INT-QUESTION-STATE-CONTRACT`, `REQ-WORK-ITEMS`.

## OQ-061: Model-chosen question keys are bounded only by the cap

- **Status**: **ACCEPTED RISK** (issue #917).
- **Question**: a question's key is chosen by the model, within a grammar (`^[a-z][a-z0-9-]{0,47}$`). A skill that names
  a new key on every run would open a new record each time.
- **Current decision**: the cap bounds it: three open questions per item and flow (a fourth key supersedes the oldest)
  and eight per item, every terminal record expiring a day past a forge job's retention. The key never reaches a run
  record, a log or a console (only the record's id, a digest), so a model cannot write words onto a surface through it.
- **What closes it**: keys declared by the trigger (`run.questionKeys`), refused at the runner when outside the list, or a
  decision that the cap is enough.
- **AMENDED 2026-12-05 (#1166), a resident's keys**: a resident's question keys are chosen by its own code (often a
  model) on its living page, so the same risk holds there, and three questions a page kept it small until the cap rose
  to 50. The cap alone no longer bounds it: a page that names 50 new keys on every minute's read would make 50 records a
  minute, each kept 32 days once dropped (about 114 GB per resident at steady state with the longest text, measured in
  review at a cap of 200). Bounded now by four things together: at most 50 open (`QUESTION_CAP_PER_RESIDENT`), at most
  100 opened an hour (`QUESTION_RESIDENT_OPENS_MAX`, refused `question-rate` before anything is written), a question
  that ended unanswered as its block left kept a day (`QUESTION_RESIDENT_DROPPED_TTL_MS`), and no scan of the
  resident's records below its cap; so at most about 2,400 dropped records per resident at any time (about 30 MB at the
  longest text). As for a skill, a key never reaches a run record, a log or a viewer's console. Still ACCEPTED RISK.
- **Traces**: `REQ-QUESTION-LIFECYCLE`, `INT-QUESTION-STATE-CONTRACT`.

## OQ-062: Resident services: residuals

- **Status**: **OPEN** (2026-11-29, issue #1136). The supervisor's build (residents that hold no credential: the
  supervisor, its lease and boot sweep, the container, the feed copy, the residents' egress rules, the host budget's
  reservations and doctor's lines) is LANDED, so the rows on the lease, the sweep, the proxy and the stop are now about
  built code, and each says what was measured (where, and what) or that it is unmeasured. The spend and credentials
  build (2026-11-30) is LANDED too, so the rows on the key, the forged line, a writer's token and subscriptions are about
  built code, and its own rows below say what it measured and what it did not. Each row is a residual the resident
  design (`REQ-RESIDENT-SERVICES`, `DES-RESIDENT-SUPERVISOR`) accepts or leaves open.
- **A starter's desk (2026-12-05, #1193)**: its pi-durable turn is metered by the runner's own runtime (`DES-DESK-RESIDENT`); the residual is pi-durable itself, experimental and moving with pi, held by the desk smoke and the pinned test, and a provider reached by `getProvider()` outside `Models`, which pi-durable does not do in 1.8.0 (measured: `streamSimple` alone).
- **Question**: which of these does a later decision close, and which does the deployment accept?
  - **Residue within one population.** A resident keeps state in `/state` across restarts and days, so what one issue
    author's text left there is the next author's starting condition, inside the one population its entry's `reads`
    names (`CONST-ISOLATION-CONTAINER-PER-JOB`, the fourth shape). That is the concession, bounded by the operator's
    choice of `reads`; pi-dispatch cannot tell what in the folder came from whom.
  - **The key in the container, and `OQ-003`'s adversarial half for days.** A model-side resident's provider key is in
    its container's environment, and its code runs inside the runner's process, so it can call the provider outside
    the meter with that key, or forge an exit line that under-reports what it spent. For those two the provider
    account's own limit is the only bound: the segment's cap judges only the calls made through the runtime it meters,
    and a forged line verifies like a true one. The cap bounds the meter's own calls, and the settlement at the
    reservation a container that writes no verified line. The host-side model hop that would close it was rejected for
    its own failure modes (`DES-RESIDENT-SUPERVISOR`, Rejected). Built (2026-11-30): the key is resolved at each start
    and is a bare `-e NAME`, the cap is the segment's reservation, and the settlement is `residentSettlement`'s; the
    residual is unchanged. A listed provider the entry declares no key for takes the worker's own key for it (the job
    rule), which then sits in that container as well; declaring `secrets` for every listed provider keeps the worker's
    own keys out.
  - **A crashed worker.** Its next boot's resident sweep lists every resident container and network on its runtime,
    before any lease and whether or not an entry still names it, and stops each one whose lease is not held by another
    process on the same host, recording its open segment `crashed` (with spend, that segment will settle at its
    reservation and pay its whole hold). One whose lease another process on this host holds is left until that lease
    is gone or another host's (the twin exception, below), and a container of a resident's name still there right after
    its lease is taken is stopped before the resident starts. So no resident is left running unsupervised past that boot
    once its listing succeeds; a listing that fails is asked again every tick, and nothing starts on that venue
    meanwhile. A worker that dies and does not come back leaves its container running until the runner's own backstop
    ends it a minute past the next 00:00:00 UTC, within its cap; a writer's token, no longer renewed, expires within 65
    minutes.
    If a second worker carries the same name, it may take the lease 30 seconds after the dead one stopped renewing and
    start a second copy while the orphan still runs, until that backstop. Unique worker names are the operator's
    obligation here, as `DES-CONCURRENCY-3`'s one worker per daemon already is.
  - **The either/or rule is judged on declarations.** The loader refuses an entry that DECLARES a model credential and
    a forge credential. It cannot see what a resolver returns: a writer's profile or file secret that holds a provider
    key, or a model side's secret that holds a forge token, is the operator's to prevent.
  - **A writer's token scope.** It is the operator's own App installation's, which pi-dispatch can check for expiry and
    host but cannot narrow to the entry's `reads` (`CONST-TOKEN-SCOPED-PER-JOB`, Acceptance (b) and (c)).
  - **Feeds are per host.** A resident reads only its own host's lifecycle feed, so a job that ran on another host is
    invisible to it unless that host's lines reach it some other way, which pi-dispatch does not provide. A compose
    receiver that does not run as the host account's uid with the host's `lifecycle/` folder mounted writes none of its
    lines to the host's feed (they land in its own container, or nowhere), a removal made from a console on another
    host is on that host's feed, and a line whose target is too long to fit carries none, so a resident filtering on it
    misses that line (`INT-JOB-LIFECYCLE-FEED`).
  - **Unmeasured venues.** OpenShell is refused; OrbStack (`OQ-037`) and Docker Desktop are unmeasured for residents
    (`piresident.slice`, a day-long attached client, `/state` ownership).
  - **The exchange directory is a channel.** It carries what a model-influenced resident wrote to the operator code of
    its partner, which may hold a forge write token. pi-dispatch mounts it and reads nothing in it; whether a line in it
    is acted on is the partner's code's decision, and that code is where the injection boundary sits.
  - **Delegated labels.** A label the operator's own App applies is approval delegated by its installer
    (`CONST-TRIGGER-AUTHOR-GATE`), so a writer resident that labels issues starts jobs with that authority, behind every
    existing gate. A resident misled into labelling spends inside the caps; it cannot merge
    (`CONST-MERGE-NEVER-AUTOMATIC`).
  - **Subscriptions are refused** for residents: a subscription's quota admission, lease and renewal are per job
    (`DES-HOST-OWNED-SUBSCRIPTION-AUTH`), and a day-long holder of one is not designed. Built (2026-11-30): an OAuth
    token variable is never a resident's key, so a provider whose only credential on the host is a subscription login,
    or a declared key holding a subscription token, refuses the start as `provider-unconfigured`.
  - **The lease against the stop.** Bounded by arithmetic: the self-fence starts at most 15 s plus one 5-second tick
    after the last successful renew and stops the container with a 5-second grace, so it is gone 25 s after that renew,
    inside the lease's 30 s (pinned by a test). Measured once (Docker 27.5 in a dind, a resident that ignores SIGTERM,
    its holder cut off from Valkey): the fence fired 16 s after the last renew, under the 30-second grace it then had.
    Not measured with the 5-second grace, nor with a runtime slower to stop than its grace. A writer's withdrawal leads
    the fence's stop and waits at most 2 s for its revocations, so the bound is 27 s, still inside the 30 s (2026-11-30).
    The renew and the fence run on their own 5-second timer and never wait for a resident's step, so the 27 s hold
    whatever a step does (tested with a settlement and a status write that never answer; not measured on a runtime).
  - **The grant helper's load.** MEASURED 2026-12-22 and 23 (#1416) on Docker on macOS arm64 and rootless Podman 6.2.1 nested in
    it, for the helper that is asked on every request (`DES-EGRESS-LISTS-IN-THE-GRANT` has the method and what was
    rejected). Median / p99 through the proxy at 200 requests a second: Docker 0.9 / 8.8 ms before and 0.9 / 8.7 now, Podman 2.4 /
    16.9 before and 3.0 / 21.0 now. CPU a question: 351 to 371 microseconds before, 24 to 137 now. `queue-size=64` refused 51 to 63
    of 100 allowed requests of a burst of 200; at 1024 none in 48 bursts of up to 1,000. A read of the refusal log: 77 ms on
    Docker, 321 ms on Podman. STILL OPEN, not measured: a real Linux host, SELinux, a Quadlet unit, amd64, Podman 4.9 and 5.8
    (`podman-conformance` checks the order of the lists and the log there, not the time), and what OpenShell refuses.
  - **The refusal log and two workers.** Two workers on one host that share a proxy each take the lines the other has not read
    yet, or both count them, and count the other's jobs' refusals without a host. A secret a job cuts into pieces under eight characters, or changes in
    a way of its own, is not found in a refused name, which only an operator reads. A proxy that is attached again to a running
    job's network has everyone's lists alone until the worker has written that job's file at the new address: a project's
    block does not hold in that moment.
  - **The hosts a question asks for, on OpenShell.** Those venues hand the worker no value of a job's credentials, so a name there is held against the
    redactor and the known token shapes alone (#1416, 2026-12-25). The name is an operator's to read.
  - **The rule order and squid's syntax.** Measured (the pinned proxy image, Docker 27.5 in a dind): `squid -k parse`
    exits 0 on the include with nothing declared and with endpoints declared; from a resident's network only a CONNECT
    to 443 of its own hosts passes, in any letter case; a CONNECT to another allowlisted host or an unlisted one, a
    CONNECT on port 80 and every plain port 80 request are refused; and a job's network on the same proxy still reaches
    an allowlisted host on 443 and on port 80, unchanged.
  - **Podman's log options and slice.** Unmeasured: a Podman resident keeps the account's default log driver, and
    `piresident.slice` under user Podman is not measured. Docker's `piresident.slice` is measured, with the log flags
    the builder sets (`cpu.max 50000 100000` for a resident of 0.5 CPUs).
  - **The proxy re-attach.** Measured on Docker 27.5: a recreated proxy was joined to the resident's network again in
    28 s, and none of 2,650 port 80 requests across it passed. The re-attach after a Podman Quadlet proxy restart is
    unmeasured. Each tick also compares the grant at each proxy address with the resident's own, so a proxy restarted
    at another address is granted again there.
  - **The worker's stop against several residents.** One resident's stop at a worker stop measured 0.4 s on Docker 27.5;
    several residents' stops (10-second grace each, side by side) against the unit's `TimeoutStopSec=30` are
    unmeasured.
  - **A helper error or timeout reads as "not a resident".** The residents' lines deny only when the helper says the
    request came from a resident's network; a helper that errors, is overloaded or does not answer in time answers no,
    so a resident's request then falls to the allowlist a job gets (any allowlisted host on 443, and plain port 80).
    It fails open to the job allowlist and is bounded by it. NARROWED 2026-12-23 (#1416): every request is asked first whether
    it is clear, and no answer refuses it, so a helper that is down or overloaded refuses a resident's request too; what is left is
    a helper that answers the first question and not the second.
  - **The reload gap.** The worker reads the include file the proxy mounts, not what squid has loaded: between
    `pi-dispatch egress render` and squid's reload the file holds the residents' lines while squid still runs the old
    include, and a resident started in that gap has a job's reach until the reload. The docs say to reload right after
    the render, before adding a resident.
  - **The twin exception of the boot sweep.** A container lives on one host's runtime, so the sweep leaves a name whose
    lease another process on the same host holds: a second worker carrying the same name there, or this host's own
    dead process whose lease lapses within 30 s. A live twin that keeps renewing is never touched, so its container
    runs on beside this worker for as long as it does; unique worker names are the operator's obligation, as
    `DES-CONCURRENCY-3`'s one worker per daemon already is.
  - **The spend and credentials build: measured** (2026-11-30). The cost guard's per-call bound for a chat call and for
    `classify` on `openrouter/nace-ai/drex-max` (input only), and its refusal before the call is sent, through the real
    runner and the pinned pi 1.7.0 against a loopback provider stub; a spent hold ending the segment on its own signed
    line; the settlement's arithmetic and the day's ledger against live Valkey, with a day's rollover on an injected
    clock; the withdrawal ahead of the stop on every stop path, with the drop's `forge: null` written before the
    revocation, through an injected transport. Measured on Docker 27.5 in a dind: the image check's resident
    case (`image/verify-image.sh`) against a built image passed, its refused call metered 0 with both bounds and its
    priced call under a small cap ending `resident-hold-spent`, exit 2; real 401s from api.anthropic.com and
    openrouter.ai for fake keys were metered and settled by the rule, a refused chat call owing its bound and a failed
    classify charged its own (C 502, U 10707, I 0 under a reservation of 50000 settled at 11209, which is
    max(502, min(50000, 502 + 10707 + 0))); and GitHub answered `DELETE /installation/token` for fake `ghs_` tokens.
  - **The spend and credentials build: not measured** (2026-11-30). Revoking a real GitHub installation token with
    itself, and its effect on a token a process already holds. The keyless rest of a spent day as built here (the day's
    `spent` mark read by a fresh worker, and the runner going on past each refused call under `PI_RESIDENT_KEYLESS`)
    is tested against live Valkey and the real runner, not measured on a runtime.
  - **A crashed worker's first token.** A writer's first token is in its container's environment only and never on
    disk, so a worker that died and comes back withdraws the drop it finds and revokes the renewed token in it, but
    cannot revoke the first one, nor an earlier renewed one still alive: each runs out on its own within 65 minutes of
    being issued. The sweep's withdrawal row says `token-unknown` when the drop held none.
  - **A revocation past its wait.** A withdrawal waits for its revocations at most 2 s, so the self-fence keeps its
    container gone inside the lease. A request still out then goes on, and its end is logged; a worker that exits first
    (its own stop) cuts it, and that token runs out on its own within the hour.
  - **A renewable resolver that reads pi-dispatch's App key itself.** Its environment holds none of pi-dispatch's own
    forge credentials, and an answer equal to one of them, or minted by the worker's own App auth, is refused; a script
    that reads the App's key file from disk and mints from pi-dispatch's App is not caught. Which App a resolver uses is
    the operator's obligation (`CONST-TOKEN-SCOPED-PER-JOB`, Acceptance (b)).
  - **The outbox is unsigned** (2026-12-09, #1266). A resident sends and answers by writing `/pages/outbox.json`, which
    nothing signs, so a message "from X" means "from inside X's container": X's own code, or anything that runs there,
    a pi child or an extension X loaded. The worker reads it behind X's lease and records the sender as X; it cannot
    tell which process wrote it.
  - **A declared pair carries one population's text into another** (2026-12-09, #1266). A message from B is text B's
    population influenced (its feed's items, its own state), and it reaches A's operator code, and through it A's
    model, which is the point of declaring the pair. As with an exchange, the injection boundary is the receiving
    code; the entries both naming the pair is the operator's review of it, and nothing in pi-dispatch judges a
    message's meaning. A reply goes back to its asker, so a declared pair carries text both ways, once per message.
  - **An item's text is the item as it is now** (2026-12-09, #1263). The worker reads an item when a resident asks, so the
    text is the item at the read, not at the event that named it: an author who edits an issue after the event changes
    what the resident reads, and a deleted item reads as gone.
  - **GitLab, Forgejo and Azure DevOps tokens cannot be narrowed to read** (2026-12-09, #1263). The worker reads an item
    with its own forge credential, which on those forges is the same token that writes, where on GitHub an installation
    token can be minted for one repository with read permissions alone. The container never holds it, so the residual
    is the worker's own reach, not the resident's. As built (2026-12-10, #1263): unchanged; a GitHub read mints
    `{ issues: "read", pull_requests: "read", metadata: "read" }` for the one repository under the App source, and a
    `gh` or personal token is what it is.
  - **What each forge's read leaves out, and what was not measured** (2026-12-10, #1263; measured 2026-12-24, #1383). Every forge's
    comments past the newest 20 are left out. **Measured live** with the worker's own readers, an issue and a pull request
    each with more than 20 comments, comments on code, system lines between them, one edited and one deleted comment:
    github.com, GitLab CE 19.6.2 and Forgejo 14.0.5. Corrected by it: GitHub and Forgejo keep a pull request's comments on
    code and its reviews' words outside its conversation, and both are read now; Forgejo writes a comment on code again at
    every push, so its time of change is not used. Forgejo 14.0.5 answers a comment list whole whatever page is asked, and
    its reviews whole; of a server that pages its reviews, the first page and the last (with the one before a short one) are read. GitLab's people's comments filter (`activity_filter=only_comments`) is newer than some self-managed
    instances; on one that ignores it the worker skips `system` notes itself and reads at most 3 pages of 100 (measured
    with the filter taken out: 110 system notes on top of the comments left all 20), so a run of about 280 system notes or
    more can leave fewer than 20. **Not measured**: Azure DevOps, whose work item comments (`7.1-preview.4`, `order=desc`)
    and pull request threads are read by their documented shapes. A forge whose answer is not a list answers `unreadable`.
    Azure DevOps gives its text as HTML, handed on as it is. The text is
    the forge's own and may hold
    anything its writers typed; its frame and fence are the boundary, as for an issue's text in a job. Every forge's
    read of a pull request includes the comments on its code.
  - **The item file holds the raw fields beside its frame** (2026-12-10, #1263). As a message's file holds `text` beside
    `framed`, an item's holds its title, body and comments beside `framed`. The desk and `item_text` hand a model the
    frame alone, but a resident whose own code, or its own pi with a file-reading tool, hands its model the file's raw
    text gives it the forge's words with no frame and no fence. The file is the resident's own and read-only; what its
    code does with it is the operator's code's, as for any data its own extension reads.
  - **An item's text may leave through a resident's own page** (2026-12-10, #1263, found by the end-to-end lab). A page
    is the resident's own words, and nothing checks it for an item's text: the lab's desk model copied an issue's body
    and comments into its `page.json`, so they sat in `resident:page:<name>` and on the resident's page as the
    resident's own words, unmarked. The desk's prompt now tells it an item's text is for its decision and never to be
    copied into its page or replies (name the item, say what it decided in its own words), which a model may still not
    follow. What bounds it: the page is an operator's read (a viewer sees its tone, time and questions' fixed words, an
    agent token its counts), and the fleet chat reads a page only through `dispatch_page`, whose `text` marks the answer
    as outside text (`holdsOutsideText`, admin/src/chat-service.mjs), after which its writes wait for the person's
    confirm. A message a desk sends carries the same risk, framed at its recipient as a message from outside.
  - **What the trim may still take** (2026-12-09, #1266). A thread keeps its newest 200, never a message still owed (one
    queued for delivery, or a person's open message), and refusals count toward their sender's hour, so nothing owed is
    lost to a flood. What it does take: a resident's message already delivered, and every closed record, once 200 newer
    ones are on every thread that holds it, after which an answer to it is refused `unknown` and the console no longer
    shows it (its file stays in `/inbox/messages`). A thread grows past 200 only by what it is owed, at most 16 from
    people and, from residents, what their hourly caps let in while the resident does not take delivery, for up to the
    35 days a record lives. An attempt refused past its sender's hour is kept nowhere: only its worker's audit row says
    it happened.
  - **Message text rests in Valkey for 35 days** (2026-12-09, #1266). A person's or a resident's message is kept, with
    its text, 35 days from its last write, in no file and no run record, so nothing but a copy of the Valkey volume
    backs it up, and such a copy keeps the text as long as the copy is kept (docs/backup.md says so). A thread keeps
    its newest 200; a lost volume loses every message not yet delivered.
- **What closes each**: a measured accounting channel the code in the runner's process cannot write (the key and the
  forged line); a cross-host feed with its own trust story (feeds per host); measurements on each venue (unmeasured
  venues); a subscription design for long holders (subscriptions); and, for the rest, a decision that the stated bound
  is enough. A row that is closed or accepted changes `REQ-RESIDENT-SERVICES` and `DES-RESIDENT-SUPERVISOR` in the
  same PR.
- **Traces**: `REQ-RESIDENT-SERVICES`, `DES-RESIDENT-SUPERVISOR`, `CONST-ISOLATION-CONTAINER-PER-JOB`,
  `CONST-BUDGET-BEFORE-TOKENS`, `CONST-TOKEN-SCOPED-PER-JOB`, `CONST-TRIGGER-AUTHOR-GATE`, `INT-JOB-LIFECYCLE-FEED`,
  `OQ-003`, `OQ-037`, `OQ-056`.

## OQ-063: A writer of Valkey and the host requests

- **Status**: **OPEN** (2026-12-09, issue #1293), accepted for now by the owner's decision of that day: write access to
  Valkey is the trust boundary for host requests (`DES-BROWSER-MANAGED-DEPLOYMENT`). Nothing of it is built yet; the
  residuals below are those of `INT-HOST-REQUESTS` (PR 3 onward) and `INT-HOST-SEAL-KEY` (PR 5) as designed. AMENDED
  2026-12-10 (#1293, PR 3): the queue is built, with four operations, so the first residual is real for them: a writer
  of Valkey can ask any host that has not opted out to run doctor, restart its worker (drained or now) or its receiver,
  or start its egress proxy. Each is bounded by the host's own plan and checks, a restart by `PI_SERVICE_MANAGED`, and
  none writes a setting or reaches a secret; the host logs one `host_request` line per request with who it names, which
  a forged request also names falsely. Unchanged: no request is signed, and the seal key (PR 5) does not exist yet.
  AMENDED 2026-12-10 (#1293, PR 5): the seal key is built (`INT-HOST-SEAL-KEY`), so the second residual is real: a writer
  of Valkey can publish its own `sealKey` and `sealKeyId` in a host's row (the reader checks only that the id is the
  key's own) and read what the console then seals to that host. UNCHANGED as a residual; what the build does to narrow
  it: the console pins each host's key id the first time a preview reads it (in the console's memory, for the life of its
  process) and a preview that reads another says so on its own line, with both ids and what a deleted key file explains,
  behind a danger confirm; a value is sealed only to the key id its own preview showed (`seal-key-changed`, nothing sent,
  where the row changed between the preview and the confirm); the preview names the key id, and the worker logs its own
  at every start (`host_seal_key`), so a person can hold one to the other on the host; and the host's plan binds its key
  id, so an apply that reaches a host with another key is `plan-stale`. A pin that survives the console's restart, and a
  key the host itself vouches for, are what would close it (below). A swapped key also gets no value the person did not
  type or generate in that preview: the plan carries none, and a key sealed to is never one the console made.
  AMENDED 2026-12-10 (#1293, PR 6b, the security review): the pin survives a restart. It is kept on disk beside the console
  tokens file (`console-seal-pins.json`, `INT-HOST-SEAL-KEY`), so trust on first sight now covers only the first contact a
  console EVER has with a host's key: after a restart a swapped key is said on its own line behind a danger confirm, and
  only a person's confirm moves the pin, in that confirm's audit row. The residual that stays is that first contact, and
  a person who confirms past the line. A sign-in adds a reason it matters: a swapped key would also catch what a person
  pastes into a sign-in (a callback address carrying an authorization code), and a writer of Valkey can rewrite the
  session's record (`host:login:<host>:<session>`) with its own sign-in link on a real provider's origin, so a person who
  follows it and pastes back hands over a refreshable subscription. The pin closes that after the first contact (the
  answer is sealed only to the key the session started under, which its preview showed against the pin); a key the host
  vouches for is still what would close the first contact. AMENDED
  2026-12-10 (#1293, PR 8): `upgrade` is built, so a writer of Valkey can also ask a host that has not opted out to
  install a published release of pi-dispatch newer than its own, from the registry the host's own `.env` names (never
  one the request names), and restart onto it; or, where the host's record names them, put back the exact versions its
  last upgrade replaced. It cannot name a package, a registry, a path or an older release, and the host refuses a
  folder that is not an npm install, a release the registry lacks and an entry its group could change.
  AMENDED 2026-12-10 (#1322, #1293 PR 11): `backup` and `restore` are built, so a writer of Valkey can also ask a host
  that has not opted out to back itself up (its services stopped while it copies, into a new folder under the
  `PI_BACKUP_DIR` its own `.env` names), or to restore a backup that host lists itself, which puts its `.env`, its files
  and, on the Valkey host, the whole Valkey back to that backup's time. It cannot name a folder or a path (a restore's id
  is judged against the host's own list, folders of its account that no other account can change), nor move
  `PI_BACKUP_DIR` (a `local` key), and the run's record names whoever the request says asked, which a forged request
  names falsely. A restore of an old backup is the sharpest thing on the list now; the signed requests below would
  close it with the rest.
  AMENDED 2026-12-20 (#1359 row 11): four more are built, so a writer of Valkey can also ask a host that has not opted out to
  (1) write a triggers file of its choosing over the host's own (`triggers-copy`): only while the host's file is the one a plan
  of that same writer just read (the plan's digest binds it), under the file's lock, and only where the host's own loader takes
  it, which bounds what the file may hold to what an operator could write there by hand, never a cap above the host's own; the
  host keeps the file it replaced beside it (`<file>.before-copy-<16 hex>-<16 hex>`, bound to the copy, the newest four); (2)
  put a kept file back (`triggers-restore`), only while the host's file is still the copy the request names and only the file
  that copy kept, so a forged pair or the `putBack` registry field can ask no older file back; (3) start a run of a schedule the host
  serves (`cron-fire`), held to every gate a Fire now on the host's own console meets: its own run roots, a clean repository,
  its flow's `ai-trigger: allow` at the folder's commit and one of this hour's `dispatch_run` starts, so no more runs an hour
  than the host's own allowance, each paid within the host's own caps at pickup; (4) read the end of an always-on automation's
  log on the host (`resident-log`), which may hold issue text, and which the host's answer keeps in Valkey for the request's two
  minutes (`host:req:result:<host>:<id>`) and never in the queue's events stream. Each is logged on the host as `host_request`
  with whoever the request names. A writer of Valkey can already read every job's data and run record; the log is the one text
  these add, and the signed requests below would close all four with the rest.
- **Question**: should a host act only on a request a console it knows signed, and seal only to a key the console has
  reason to trust, rather than on whatever a writer of Valkey puts in its queue and its registry row?
- **Why it matters**: every worker acts on a well-formed request it finds in its own `pi-host-requests@<host>` queue,
  and the console seals a secret value to whatever public key the host's registry row publishes. So whoever can write
  Valkey (a leaked `VALKEY_PASSWORD`, a compromised host of the same fleet, anything else that reaches it with a write)
  can:
  - **ask any host for any operation of the closed list**: restart a worker or the receiver, set or unset a `remote`
    env key, remove a leftover, update pi, start an upgrade or a backup. It is bounded by the list and its fields, the
    registry of keys (a `local` or `never` key is refused on the queue), the host's own plan and checks, and
    `PI_HOST_REQUESTS=0` on a host that opts out. The console's audit log records only what a console asked, so such a
    request has no audit row, and a host's result names no person;
  - **swap a host's published seal key** and read every secret value the console seals to that host until the row is
    refreshed: a value sealed for one request, host, key and operation, but to the writer's key.

  AMENDED 2026-12-23 (#1416): `egress-lists` is built, so a writer of Valkey can also ask a host that has not opted out to add names to
  or take them off everyone's two lists: a host opened to every job there, or a block taken away. Names alone, each judged by the
  host's own rule, no port and no private address. What was refused is a count of its own making as easily, so no list is ever written
  from it without a person's Confirm.

  AMENDED 2026-12-23 (#1361): eight operations of a machine about itself are built. Their apply carries what a person's Confirm makes, which is no
  signature: a writer of Valkey can write it. What it gains with each, on a host that has not opted out:
  - `rename`: another name for a machine nothing is bound to, never on Valkey's machine. Work that names the old one
    then waits or is refused. It can already empty any queue itself. **Two machines under one name** (AMENDED 2026-12-24) is what is made hard, not
    impossible: a name is taken in Valkey, and looked at again at the start. A writer can remove the reservation and a row, but not that a live worker
    is connected to its queue, and that is looked at too. What stays open: a machine that is switched off is seen by nobody, so its name can be taken, and
    it comes back beside the new one; a reservation ends a day after the machine that made it was last up; and a worker that lost its connection for the 20 seconds
    of the look is not seen. A writer that keeps taking the reservation, or stands under the name as a worker, keeps a machine whose rename went on once from
    taking any job (AMENDED 2026-12-24): it waits in words rather than read a queue that may be another's. Doctor and the console then show one row whose facts change with each beat. Give one of the two another name in its `.env`.
  - `retire`: the worker's service, proxy, timer and queue of a machine gone, never Valkey's machine, never with a job ended, and its folder left. This is the
    most one request can do. A person installs the service again on that machine. A writer can also take the mark of a machine that changes away
    (`host:changing:<host>`), so a fleet upgrade begins beside it: the upgrade then stops at that machine, with the queues paused and its reason said.
  - `image-pull`: an official image of a published release, not older than the machine's own but for one it had. Disk and a different, genuine image;
    never a name of its choosing.
  - `proxy-reload`: nothing. `proxy-rules`: the running jobs' connections cut, and the rules of the installed release, never its own, and never over a line an operator
    took out, changed or moved.
  - `service-log`: at most 100 scrubbed lines of the worker's log, which it may not read otherwise. It may hold issue text and repository names. A secret that is
    none of this deployment's own values and has no known shape is not recognised, on that page as in every other scrubbed text.
  - `venue-check`: a small container started and removed, one at a time.
  - `agent-try` (ADDED 2026-12-30, #1320): about 400 MB of disk, one fetch of a fixed file from its maker, and a container without a network that ends within ten minutes, one at a time. It may
    write a trial's record itself as well: that opens no job, for nothing reads one to decide.
  - `issue-writers` (ADDED 2027-01-01, #1876): whether a repository is public, for at most 16 of its choosing at a time, as the machine's own forge access sees it. So it can learn that a private repository of that forge exists, and nothing in it.
  - `metrics-timer`: a timer that runs one fixed command and writes one fixed file, or none.
  - `settings-read`, `global-files` (AMENDED 2026-12-25, #1362): how a machine is set up and what its jobs are told, no secret among them. `bundle-try`: the names of a
    project's secrets, and one call of the resolver. `updates-look`: one look at the npm registry.
  - `global-write`: what every job of that machine is told from then on, or the address its own model providers are asked at. Such a writer can already put a job of its own on the queue, with a
    task of its choosing; this one lasts, and the next Read shows it.
  - `forge-connect`: a forge of its own in place of yours, whose webhooks then start what your automations start. It needs a token that forge knows, so it is no more than
    `env-set` of the same keys, one after another, could do before.

  The fleet upgrade's record (`fleet:upgrade`) starts nothing by itself: a console drives only what its own file names, and drops that file once the upgrade stands
  still. A writer can stop one, make a console think a step is done, or write that a refused run was run again already, so it is left out. Each request it could ask, it could ask directly.
  Retiring a machine that is gone is no request: a console does it, after a person's Confirm. Valkey's own listen address (`PI_VALKEY_LISTEN`) is no request
  either: the setup child of a console on that machine changes it, and once it is open, whoever has the password on that network is a writer too.

  Neither reaches the setup child, a model, or a key the registry classes `local` or `never`, but for the name a `rename` writes.
- **What would close it**: requests signed with a console key the hosts pin. An Ed25519 key made when the console is set
  up, its public half written into each host's own `.env` by that host's `up` or by `INT-CONSOLE-SETUP-HOST`'s child,
  never through the queue; a host refuses an unsigned request, one signed by another key, and a replayed id. And a seal
  key the console pins per host (on first sight, or from that host's own signed answer), so a key swapped in the
  registry is refused rather than sealed to. Measured by planting a request and a key on a live Valkey and seeing both
  refused. A decision that accepts the residual instead says so here and in `REQ-CONSOLE-SECURITY`.
- **Traces**: `DES-BROWSER-MANAGED-DEPLOYMENT`, `INT-HOST-REQUESTS`, `INT-HOST-SEAL-KEY`, `INT-CONSOLE-SETUP-HOST`,
  `INT-HOST-REGISTRY-CONTRACT`, `REQ-CONSOLE-SECURITY`, `DES-HOST-REGISTRY`, `OQ-008`.
- **AMENDED 2026-12-30 (#1762)**, still OPEN: a machine can have a password of its own (`INT-VALKEY-MACHINES`). It narrows who is a writer of Valkey, since one machine can be taken off
  without the others. It does not narrow what a writer can do: such a machine still writes every key, so it can ask any host for any operation and publish another's seal key, as with the shared password.

## OQ-064: What only a live Google AI Ultra account shows

- **Status**: **OPEN** (2026-12-10, issue #1397). No live Google AI Ultra account is available to this project (the
  owner's decision of 10 Dec), so the plan's sign-in and renewal (`DES-HOST-OWNED-SUBSCRIPTION-AUTH`, "The Google AI
  Ultra connection") run against pi 1.9.0's pinned protocol code and a stub of Google's token endpoint
  (`worker/test/helpers/google-stub.mjs`) alone. The stub answers as Google's docs and pi's code say Google answers;
  each item below is what a real account would show and nothing here has measured.
- **Question**: does each of these hold against Google as the code assumes, and where it does not, what changes?
  - **The 7-day grant.** Google is said to end a plan's grant 7 days after the sign-in, after which a refresh answers
    `invalid_grant` and the connection needs a sign-in (`auth-reauth-required`). Not measured: whether it is 7 days
    from the sign-in or from the last refresh, whether the answer is `invalid_grant` or something else, and whether a
    refresh inside the week ever extends it. Connections shows an estimate of seven days from `grantStartedAt`, not
    a date Google reported. Compare that estimate to the first refused renewal on a live account, including one
    renewed shortly before the week ends. No admission or renewal decision uses the estimate.
    **AMENDED 2026-12-30 (#1756), measured on one live account**: every renewal carried `refresh_token_expires_in`, which counted down to
    one instant, 75 minutes after the sign-in, and no renewal moved it. The access token's `expires_in` never passed that instant. Six
    seconds after it a renewal answered HTTP 400 `invalid_grant`, "Token has been expired or revoked.", which is `auth-reauth-required` as
    built. So the week is a guess, and the named end is kept as `said`. Still not measured: why it was 75 minutes, whether another sign-in
    gets a week, and whether the answer to a sign-in itself names the end (only renewals were read).
  - **The DPoP nonce exchange.** pi sends no nonce on the first refresh after a sign-in, expects `use_dpop_nonce` with a
    `DPoP-Nonce` header, retries once, and keeps the newest nonce. Not measured: whether Google asks for a nonce at all,
    how long one lives, whether it changes on every answer, and whether a clock skew past Google's 10 seconds is
    answered `invalid_dpop_proof` with a usable `Date` header.
  - **Real error bodies.** The renewal reads pi's outcome only (`invalid_grant` and `unauthorized_client` mean sign in
    again; every other refusal is transient). Not measured: the bodies Google sends for a revoked grant, a disabled
    client, an account that left the plan, or rate limiting on the token endpoint, and whether any of them should end
    the connection rather than keep it.
  - **Quota ids and Retry-After (AMENDED 2026-12-10, #1397, the quota evidence).** A model call over the monthly
    allowance, and one on a model outside the plan, are read from Google's structured answer as pi 1.9.0's own
    classifier reads it (`INT-RUNNER-EXIT-CODE-PROTOCOL`, "The Google AI Ultra plan's quota details"): a QuotaFailure
    limit of 0 is a model outside the plan, a quota id naming a month, 30 days, a week or a day is the allowance, and a
    `Retry-After` of 300 seconds or more is a reset. AMENDED 2026-12-20. Live terminal evidence showed
    the monthly third-party allowance sentence alongside a short retry time and no recognized allowance id.
    The body was not retained. Reproduced with stubbed responses against pi 1.10.0 and covered by
    `image/runner/test/provider-failure-plan.test.mjs`. Still unmeasured:
    the quota ids Google names (the stubs use ids such as `GenerateRequestsPerMonthPerUser`, which match pi's pattern
    and are not Google's known ids), whether a zero limit is how Google answers a model outside the plan, whether a
    `Retry-After` comes with the allowance and how far ahead (with none, one job retests the connection every six
    hours until the month turns), whether the error event of a 200 stream ever
    carries the allowance, and what a per-minute limit looks like beside the monthly one (a per-minute answer with a
    `Retry-After` of 300 seconds or more is read as a rate limit on the model, never as the allowance).
    **Measured on a live account whose month was used up (2026-12-30, #1778)**: status 429 with `{"error":{"message","code":"too_many_requests"}}`, the sentence above first in `message`, no `details`, no `status`, no quota id, and
    `Retry-After: 30`, 39 hours before the reset. So the sentence alone tells it from a rate limit, and the reset is only in the answer about the month's use. It is a test now (`image/runner/test/provider-failure-plan.test.mjs`).
    **Still not measured**: a model outside the plan, a per-minute limit, and an error event in a 200 stream.
  - **The access token's format.** The route's token shape (`google-bearer`) refuses only what a bearer cannot be
    (whitespace, non-ASCII, under 20 or over 4096 characters, a Gemini API key's `AIza` start). Not measured: whether
    the plan's tokens are today's `ya29.` tokens, and their lifetime (pi assumes 3599 seconds when Google names none).
    **Measured (2026-12-30, #1778)**: one token of pi's own sign-in starts with `ya29.` and passes this shape.
  - **Whether Google accepts pi's client for pi-dispatch.** pi says Google approved its Desktop client for pi only and
    that other apps register their own. pi-dispatch runs pi, and a row may name `"client": "pi"`, but whether Google
    treats that as pi, refuses it, or later revokes it is not known; the docs recommend an operator's own client.
  - **The bearer from a job (AMENDED 2026-12-10, #1397, the job path).** Measured against pi 1.9.0's code only: the
    plan's api sends the access token as a plain `Authorization: Bearer`, with no DPoP proof on a model call, and the
    runner sends it from the job's network, not from the owner host that renewed it. Not measured: whether Google
    accepts a plan access token from another address than the one that renewed it, whether the access token is bound
    to the DPoP key after all (a `token_type` of `DPoP` would need a proof on every call, which pi does not send and
    the runner could not make without the key), and whether several jobs on one connection may use one token at once.
  - **A token near its expiry (AMENDED 2026-12-10, #1397, the job path).** The runner refuses a call at its lease's
    deadline or within one minute of the token's expiry, and pi never renews the runner's stand-in, so a job stops
    before it sends an expired token. Not measured: Google's answer to a call whose token expires while it streams, and
    whether a token renewed mid-call invalidates the one in flight (the host renews only after the lease asks, so the
    two overlap by design).
  - **The allowance at list price (AMENDED 2026-12-10, #1397, the job path; AMENDED again the same day, the plan's
    calls at the Gemini API list price).** pi prices the plan's models at $0, so a plan call is counted at the Gemini API
    list price of the same model id (`DES-DOLLAR-RESERVE-AND-SETTLE`, "The notional twin"), applied to the counts the
    plan's answer reports (`total_input_tokens`, `total_cached_tokens`, `total_output_tokens`, `total_thought_tokens`),
    and `run.maxSubscriptionUsd` and a resident's day hold hold the plan by it. Not measured: whether the plan's `usage`
    counts match the Gemini API's for the same request (a plan that reports fewer tokens, or none for its thinking,
    would make the figure low), and whether Google's per-model prices for the plan's ids move apart from the Gemini
    API's, which pi's catalog would then show only at a pi bump.
  - **How full the month is (AMENDED 2026-12-29, #1746).** The address `v1alpha:getUsagePerUserQuota` and the fields of its answer
    (`remainingPercentage`, `resetTime`, `modelUsages`) are from the public code of two tools that use them and from Google's page about the plan in
    other apps. Not measured: that the plan's token is accepted there, that the fields come as read, that a missing `remainingPercentage` beside a
    reset is nothing left, how fine the number is, and whether each model's part adds up to the whole. Until then the number is shown and acted on by
    nothing (`DES-PLAN-USE-SHOWN`), and another shape shows as not known, a share above 0 and up to 1 too, since nobody could ask whether it is a fraction.
    **Measured on a live account whose month was used up (2026-12-30, #1778)**: a token of pi's own sign-in is accepted there, and the answer has these three fields and no other: `remainingPercentage` 0, sent and not left out,
    `resetTime` 1 January 08:00 UTC, and `modelUsages` with one model at 100. pi's question right after was refused with status 429 as the monthly allowance, before any token was counted. Antigravity, signed in for the same
    test, had 99% of its five hours left, so the month is a limit of its own. **Still not measured**: a month that is partly used, so whether a small share is a fraction, and whether each model's part adds up.
    **Measured on the same account as its next month began (2027-01-01, #1778, #1874)**: a minute after its reset `remainingPercentage` was 100, with `resetTime` 1 February 08:00 UTC and no `modelUsages`. One question with pi was answered (611 tokens, `gemini-4-neon`, no price on it). Five and twenty-five seconds later the answer had not
    changed. Seven minutes later `modelUsages` had that model at 100, and `remainingPercentage` was still 100. So the part of a model is a part of what was used, not of the month, and use shows some minutes late. No key was there, so nothing else could pay. **Still not measured**: a number between 1 and 99, so how fine it is and whether a small share is a fraction.
  - **No account subject is kept.** The ID token's `sub` is checked as pi checks it and dropped (since #1756 with a mark of it that only that login's row can compare). So two connections
    signed in to one Google account are two accounts here: each keeps its own quota record and its own allowance, while
    Google counts one. Whether that matters depends on how Google counts the allowance, which only a live account shows.
- **What would close it**: a sign-in, a week of renewals and a monthly allowance used up on a real Google AI Ultra
  account, through `pi-dispatch auth login` and a job on the plan, with each answer's status,
  error, headers and timing recorded; each item then becomes a test against a recorded fixture, or a change.
- **Traces**: `DES-HOST-OWNED-SUBSCRIPTION-AUTH`, `INT-AUTH-CONNECTIONS-FILE-CONTRACT`,
  `INT-SUBSCRIPTION-CREDENTIAL-STORE`, `REQ-SUBSCRIPTION-AUTHENTICATION`.

## OQ-065: What only a live sign-in at Claude and ChatGPT shows

- **Status**: **OPEN** (2026-12-29, issue #1756). Signing in again was built and tested against recorded and made-up answers. No live sign-in was made for it.
- **Question**: does each of these hold, and where it does not, what changes?
  - **The day Anthropic names.** Its documentation says that a sign-in has a last day and warns three days before. It does not say in which field the token answer names that day. The code reads
    `refresh_token_expires_in`, in seconds, at a sign-in and at each renewal. Where it is absent the page says 30 days after the sign-in, and calls it expected.
  - **Whose account it is.** The code reads `account.uuid` of the same answer. Where it is absent, another account cannot be told apart, and takes the login's place as before.
  - **A renewal does not move the last day** of a Claude sign-in. Where it did, the page would name too early a day until the provider's own arrives.
  - **Two sign-ins side by side.** That a new sign-in does not end the old one at Anthropic, OpenAI or Google while a job still works with it. Where it does, that job takes over the new one at its next renewal, and a call in
    between can fail.
  - **ChatGPT's 30 days** count from the last renewal, and a weekly renewal keeps it going without a person.
- **What would close it**: one sign-in and one renewal of each plan by its owner, with the names of the fields in the answer (never their values), a second sign-in while a job runs, one with another account, and a
  ChatGPT login that nothing used for two weeks.
- **Traces**: `REQ-WORK-LOGINS`, `INT-SUBSCRIPTION-CREDENTIAL-STORE`, `DES-HOST-OWNED-SUBSCRIPTION-AUTH`.

## OQ-066: Whether an agent's sign-in can be kept from what it runs

- **Status**: **RESOLVED** (2026-12-31, issue #1842), for a sign-in made up for the trial. OPEN for two things that only a real account shows, below.
- **Answer**: yes. The agent runs as a user of its own beside the job (`DES-AGENT-APART`), and works with pi-dispatch's tools alone. In the trial no command finds the sign-in, not in a file, a variable or the memory of a program; none reaches the agent's server,
  starts the program or changes the kept talk; and nothing asked the model behind what the agent told, but for the requests in which it is stopped or gives up, which it says by `atLeast` (`DES-AGENT-TRIAL`). With the agent as the job's own user the same probes find it, and with its folder below `/tmp` too: a job could then leave a hook there for the agent's next start (`DES-AGENT-APART`). Seen with 1.6.5 and 1.6.7, on arm64 and amd64, on Docker and on rootless Podman.
- **What a real account still has to show**: that a renewed sign-in is written into the same closed folder, as the talk is that the program writes while it runs, that its account lets it load pi-dispatch's tools, rules and skills, for that is a flag of Google's (`DES-AGENT-TRIAL`), and that the agent stops at a full limit without going on with paid credits. AMENDED 2027-01-01 (#1843): jobs can run with it before these are seen, by the owner's decision of 2026-12-31. Each start is refused where the limit is full, the agent's own settings say "no paid credits", and `docs/agents.md` says that it is still to be seen.
- **The question was**: Antigravity 1.6.5 keeps its sign-in in a file of the job's own user where there is no keyring, and each command it runs is that user. The trial plants a made-up one and a command
  finds it. Can a job have a sign-in that a repository's code, run by the agent, can't read?
- **Measured** (offline, with a made-up sign-in): with the file removed after the start, the program went on, and no file held it. A command can also ask the program's own local server, with the
  address and the token it is given, and none of the reading methods tried gave the sign-in. That is no proof for a method nobody tried, or for the moment a sign-in is renewed.
- **Beside it, the same door** (measured with the stand-in): with that address and token a command can ask the model directly and start a conversation of its own. The event lines hold neither, so no limit counts them.
  It can also start the program once more by itself, with the sign-in or key it was given and without that address or token, and nothing here sees that one at all.
  An answer to this question that leaves that server open to a command, or lets a command start the program with a sign-in, answers half of it.
- **And the talk it keeps**: a file of the same user, so a command can change what the next run reads. pi's is no different, so this alone is no reason against it, and the same two users would close it.
- **How full it is** (2026-12-30): signed out and offline, `agy login --status` and `agy usage --json` both end with 1 and open nothing. Signed in on Google AI Ultra, 1.6.6 answers with a group of models, its limits, the share that
  is left and the reset (`INT-AGENT-USE-KEY`), names no account, and counts 0 turns and 0 tokens for the question. Two questions 23 seconds apart moved nothing but the reset of the limits nobody had used. One short question to a Gemini model (12,378 tokens, nearly all of them the program's own words) took 0.025% of
  the five hours and 0.006% of the week, set both resets for good, and moved nothing of the group of other makers' models. Five minutes later 1% of the five hours and 0.6% of the week were used,
  with no other request in this program's own logs on that machine: why is not known, so a reading right after a run can be lower than what Google counts. **Not seen**: a limit that is full, and a plan other than Ultra.
- **What a real sign-in does was measured in part** (2027-01-01, #1843): with a certificate of the lab and a stand-in for Google, 1.6.7 asks `oauth2.googleapis.com` for a token, `www.googleapis.com` whose it is, and `daily-cloudcode-pa.googleapis.com` for its models. It stops without any of the three, and works on where `play.googleapis.com` is refused. `login --status` ends with 1 both signed out and where Google did not answer.
- **One real job on a real account** (2027-01-01, #1843, Google AI Ultra, 1.6.7, arm64, Docker): signed in by the button alone. Asked to repair a sum that took the numbers from each other, it read the issue, changed the one sign, ran the tests and ended by itself, in 98 seconds and with 8 questions to its model. It loaded pi-dispatch's
  tools and the repository's skill, so that account's flag lets it. Its two readings gave 0.15% of the five hours and 0.03% of the week; a minute later 1% and 0.4%, and two minutes after that 0.15% and 0.04% again. So Google's number moves both ways for a while, and what a run says it used is an estimate. `play.googleapis.com` was refused and nothing missed it.
  The account's Google AI credits were the same after it, by its owner's own look. The sign-in was not renewed in those ten minutes. **Not seen yet**: a renewal, and a limit that is full.
- **pi's sign-ins** are not touched by this: they never reach the job's user as a file
  (`DES-HOST-OWNED-SUBSCRIPTION-AUTH`).
- **What was asked of an answer**: a relay on the machine that holds the sign-in and lends the job none, or the agent and its commands as two users where the commands get no address and no token of it and can't start it with a sign-in, each measured by the trial's own probe with a yes that has a control.
- **Traces**: `REQ-AGENT-TRIAL`, `DES-AGENT-APART`, `INT-AGENT-APART`, `DES-AGENT-TRIAL`, `DES-DISPATCH-TOOLS-MCP`.

## Revision History

| Date | Change |
|---|---|
| 2027-01-01 (#1876, any site for one project) | **`OQ-026` AMENDED**: the switch gives up the list for one project and closes nothing. What a writer to Valkey can ask of a machine has one look more, `issue-writers` |
| 2026-12-29 (#1746, how full each plan is) | **`OQ-064` AMENDED**, one item more: the address and the answer that say how much of a Google AI Ultra plan's month is used. It stays open. |
| 2026-12-22 (#1563, pi 1.11.0) | `OQ-005` gains its pi 1.11.0 re-check bullet. No status changes. |
| 2026-12-12 (#1403, pi 1.10.0) | `OQ-005` records review of 1.9.1 and 1.10.0 against their published artifacts. `OQ-018` UNCHANGED, checked: the package-path and enablement mirrors still match the pinned artifact. |
| 2026-12-08 (#1254, drive in force) | **`OQ-057`**: the pointer now says the "Roadmap drive exception" is in force (accepted on PR #1280) with that day's widening (a job's and a resident's item in Now counts; the switch opens at its bar to anyone). Dispatchers still gain nothing: both questions stay open for them. |
| 2026-12-07 (#1254, drive, PROPOSED) | **`OQ-057`**: a pointer to the proposed "Roadmap drive exception" of `CONST-TRIGGER-AUTHOR-GATE`, the roadmap's own door; the entry stays open for dispatchers. |
| 2026-12-05 (#1166, the question cap) | **`OQ-061` AMENDED**, a dated bullet "a resident's keys": its claim that the cap bounds model-chosen keys did not hold for a resident once its cap rose from three, since a page that names new keys on every read made records faster than they expired; bounded now by its cap of 50 open, 100 opened an hour, a day's keep of one that ended unanswered as its block left, and no scan below the cap. Status UNCHANGED, ACCEPTED RISK. UNCHANGED, checked: `OQ-059`, `OQ-060` (a skill's questions as they were), `OQ-062` (a resident's residuals: none of them is about its questions). **Code evidence**: worker/src/question-record.mjs -> QUESTION_CAP_PER_RESIDENT, QUESTION_RESIDENT_OPENS_MAX, QUESTION_RESIDENT_DROPPED_TTL_MS. |
| 2026-12-05 (#789) | **`OQ-056` AMENDED**, a pointer: workflow mode answers the lifetime part for dispatchers; still open. **`OQ-057` AMENDED**, a pointer: a step gains no authority; still open. |
| 2026-12-05 (#1193, the desk) | **`OQ-062` AMENDED**, NEW bullet "A starter's desk": the residual of pi-durable itself. |
| 2026-12-05 (#834, merging for real) | **`OQ-057` REWORDED**: "stays unchanged regardless" now says what still holds after #834's exception: dispatchers get no merge power, and no dispatcher can write or widen a merge grant. Its question is otherwise unchanged. |
| 2026-12-04 (#1097) | `OQ-055`, `OQ-056` and `OQ-057` UNCHANGED, checked against the shadow-mode build: a dispatcher's only input is its file's watch rules (other inputs still wait for `OQ-055`), each decision is a fresh container and nothing is resident (`OQ-056`), and nothing is proposed or applied (`OQ-057`). |
| 2026-11-25 (#1094, pi 1.6.1) | `OQ-055`, `OQ-056` and `OQ-057` UNCHANGED, checked against pi 1.6.1's decision models (GitHub Copilot's Luna Decisions, Radius's `pi-decision` models, a provider `responseId` on every answer): none adds an input adapter, a reason to keep a decision or LLM container alive, or an authority. A dispatcher, when built, still makes one fresh decision container per admitted event, and the resident Jev container stays rejected until `OQ-056` is decided in its own issue. |
| 2026-11-11 (#849, part 6) | **NEW `OQ-058`**: adding another browser from a signed-in browser stays a host step; what would close it. Every other entry: UNCHANGED, checked. |
| 2026-11-04 (#809) | What a 503 means for each forge. **`OQ-013` CORRECTED**, two sentences: an indeterminate GitLab lookup fails loudly with a 503 that GitLab does not resend on its own, so the delivery waits for a hand resend, where it said redelivered; and the failure mode of a broken or revoked token is that nothing runs, every delivery shows failed in the hook's Recent events, and after 4 failures in a row GitLab disables the hook (for a while, growing to a day; for good after 40 from GitLab 17.11; on gitlab.com and for a group hook anywhere, and for a project hook on a self-managed instance only where the `auto_disabling_web_hooks` feature flag is on), where it said GitLab keeps retrying. The Connections page now warns on each forge's 503 answers. The risk itself, a gate with a moving part, is UNCHANGED, checked. **Code evidence**: receiver/src/receiver.mjs -> makeGitLabHandler, answerEnqueueFailed; admin/src/console/panels/connections.mjs -> receiverWarnings. |
| 2026-11-02 (#754, #792, #793; approved extension) | OQ-050 amended before implementation for the approved maintained-library tabs/splits workbench, run Workspace/context and opt-in read-only observer threat model. Container isolation, credentials, money/run slots, retries, exit protocol, native opener/monitor/End, preparation admission, retention policy, run-record schema, fork/answer authority, console CSP/origin/cookie and OQ-051 UNCHANGED, checked. Ordinary state/event framing is unchanged; narrowly scoped private operator projections/queries are documented by the amended gateway contract. |
| 2026-11-03 (#761, tolerant readers) | **`OQ-039` AMENDED**: the residual of a writer from before the fleet horizon gains its count trim: such a writer cuts the shared run index at a fixed 5,000 runs without recording it, which the reader catches by starting the mirror at the oldest run of an index at its cap, and since that cap became `PI_RUN_MIRROR_MAX_RUNS` a reader told one above 5,000 misses that cut, so its time reads as idle. Its status and its other residuals UNCHANGED, checked. **Code evidence**: worker/src/capacity-records.mjs -> readMirrorWindow (`indexMax`); worker/src/retention.mjs -> runMirrorMaxRunsOf. |
| 2026-11-02 (#776) | NEW PROPOSED OPEN `OQ-055` (input adapters and exact host-held read-credential/replay contracts), `OQ-056` (long LLM jobs, a separate lifetime/reservation/credential decision) and `OQ-057` (machine-started forge/code-changing jobs or autonomous rule adoption, separate authority decisions). No question grants a runtime feature. `OQ-008` and `OQ-009` UNCHANGED, checked: dispatcher pause state adds only a denial to current file authority, resume cannot re-arm removed/disabled configuration, and the reviewed producer does not widen generic same-folder/local-parent outbox chaining. `OQ-053` UNCHANGED, checked: first decisions remain fresh metered containers, no host model client or resident decision agent; its board/probability/retention residuals stand. `OQ-052` UNCHANGED, checked: authenticated findings still have no human author and source/cardinality limits still bind. `OQ-051` UNCHANGED, checked: autonomous parked answers are not admitted by dispatcher proposals; #766's bounded delegation is not broadened. `OQ-054` UNCHANGED, checked: console GitHub App setup remains its own open CSP/callback question, which is why numbering starts at 055. |
| 2026-11-01 (#774, implementation) | `OQ-054` remains OPEN, checked after #774 implementation: browser GitHub App creation still needs a separate CSP/state/side-effect decision. The setup page shows valid terminal webhook/polling instructions and Connections status; it offers no manifest or credential-writing GET. Other open questions UNCHANGED, checked. |
| 2026-10-31 (#774, prerequisite specs) | NEW `OQ-054` (OPEN): GitHub App manifest submission and credential-writing callback from the browser need a separate origin/state/confirmation/CSP decision; #774 keeps the complete terminal setup command and webhook-shape choice. The local host, provider-key and viewer-invitation authority questions are decided in `DES-BROWSER-FIRST-RUN-SETUP`, not blocked by this question. Existing open questions and current CSP/side-effect-free GET contracts UNCHANGED, checked. |
| 2026-10-29 (#735, #743) | NEW `OQ-052` and `OQ-053`: collectors have no human authors, fingerprint cardinality remains attacker-controlled, first decisions run in fresh metered containers, shadow is the default, boards require operator adoption and probability/retention residuals are explicit. Existing retry, credential-custody and session-retention questions UNCHANGED, checked; a watch never resumes a transcript or silently grants write authority. |
| 2026-08-30 | Issue #57. **NEW `OQ-031`**: a local folder PATH is not an identity, so two hosts sharing one working tree over a network mount both serve it and the one-job-per-folder mutex spans neither. Recorded as a pre-existing multi-host hazard this issue makes REACHABLE rather than one the design introduces, since routing neither concentrates nor scatters such a job. What would close it is a filesystem identity rather than a path, which is a design decision; what bounds it meanwhile is that the registry can SEE it, and detecting two hosts publishing one folder key is the cheap first move. **NEW `OQ-032`**: forge jobs binding `run.secretsProfile` or `run.waitFor` profiles are host-affine and still unrouted, because routing happens at enqueue and forge deliveries are enqueued by the RECEIVER, which makes it a receiver release. The worker-side half is done and is the majority of the risk. The row also records why `run.resume` is deliberately never routed: a session key is a guessable preimage of a repository and branch, so publishing keys would disclose more than everything else in the registry combined. **`OQ-008` UNCHANGED, checked**: both rows describe work not done rather than state added. **`OQ-017` UNCHANGED, checked**, and not as a formality: `OQ-031`'s failure is the shared-working-tree race `run.replicas` is refused for, reached by another route. |
| 2026-08-30 | Issue #57, the shared-bounds slice. **`OQ-030` AMENDED**: the capacity arithmetic it publishes was silently PER WORKER, and is now what it says. Before this, a three-host fleet had roughly 0.3 checks per second and a break-even near N = 270 without anyone having decided that; `PI_WAIT_CHECK_SLOTS` is a fleet-wide ceiling when a name is declared, so capacity is about 0.1 checks per second for the whole deployment and N is counted across it. That is a TIGHTENING an operator can be surprised by, which is why it is written here rather than left to be derived from a log line -- anyone relying on the accidental multiplication must now raise the knob deliberately. The exit-code half of the row is untouched. **`OQ-008` AMENDED, not reversed**: the two fleet leases are not the Redis-held claim this row refuses, and the two halves earn that differently rather than by one argument. A check lease claims no container, so every clause of the refusal -- what a stale claim costs, what contradicts it, how long it can be wrong -- inverts. A scope claim DOES claim a container, and the answer is that the boot reaper owns it: the reaper establishes at boot that this host holds none, so deleting a claim naming this host is the same source of truth writing down what it just established, not a second one. The precondition is checked rather than assumed -- on `reaper_skipped` nothing was enumerated, so the sweep is skipped, because freeing those slots would let another host start containers alongside ones that may still be running. **`OQ-002` UNCHANGED, checked**: `PI_CONCURRENCY`'s unmeasured RAM input is untouched, though the knob now bounds a machine across two queues rather than one. **`OQ-012` UNCHANGED, checked**: nothing about image conformance moves. **Code evidence**: worker/src/fleet-lease.mjs -> makeFleetLease, makeScopeClaimSweeper; worker/src/index.mjs -> makeProcessor. |
| 2026-08-30 | Issue #57, the identity slice. **`OQ-008` UNCHANGED, checked, and the check is the load-bearing one**: the new `host:` keyspace is not the Redis-side state this row refuses, and the test that separates them is stated in `DES-HOST-REGISTRY` rather than asserted here -- delete the whole keyspace while the fleet runs and every host behaves exactly as before, because absence is read as "no peers", which is the single-host behaviour. A Redis-side toggle fails that test: deleting it loses the operator's edit. The registry holds no schedule, no trigger and no toggle; it holds each host's self-description, and its only verb is to let a host be SEEN. **`OQ-012` AMENDED**, one sentence in what detection ships: the job image's `{{.Id}}` is now surfaced on the boot line and in the registry, having been fetched on every job and discarded since the inspect grew a fourth field. It is an IDENTITY and not a conformance verdict -- two hosts agreeing on a digest run the same bytes, which says nothing about whether those bytes conform -- and the row's "presence, and only presence" verdict is unchanged. The comparison also has a caveat worth recording before anyone builds a red light on it: `.Id` is the local image id, so two independent local builds of one Dockerfile differ, and under Docker's containerd image store it is the manifest digest rather than the config digest, which makes a mixed-store fleet disagree about identical content. Any surface built on this must warn, never fail. **`OQ-002` UNCHANGED, checked**: `PI_CONCURRENCY`'s unmeasured RAM input is untouched; this slice adds no concurrency axis. **`OQ-007` UNCHANGED, checked**: retention is untouched, and the record gained a field rather than a file. **Code evidence**: worker/src/host-registry.mjs -> makeHostRegistry; worker/src/image-preflight.mjs -> parseLabels; worker/src/start.mjs -> startWorker. |
| 2026-08-30 | Issue #230, the doctor and docs slice. **`OQ-030` UNCHANGED, checked**: doctor reports the load-time half of the wait-profile contract and classifies no exit code, so the unenforceable-convention residual is untouched -- though the operator-facing half of it is now written down, since `docs/wait-for.md` states the 2-against-1 distinction as the thing that costs a delivery rather than leaving it to be inferred from a table. **`OQ-029` UNCHANGED, checked**: the SHA-drift residual is documented for operators (a held job's commit is chosen when it starts) and closed by nothing here. **`OQ-008` UNCHANGED, checked**, with one **CORRECTION** to this file's own record: the row for the enforcement slice ended "There is deliberately no index SET", which stopped being true one slice later and reads here as a standing decision rather than the moment in a sequence it was. `wait:held` exists, and the reversal's reasoning is in `INT-WAIT-PROFILES-CONTRACT`'s panel-slice row -- a set cannot expire its members, but the alternative was a whole-keyspace SCAN every second that walked hardest precisely when nothing was held, so the bounded leak is taken and the READER prunes it. The row is corrected here rather than rewritten there because a revision history that edits its own past entries stops being one. **`OQ-017` UNCHANGED, checked**: `run.replicas` is still refused beside `run.waitFor` at load. **Code evidence**: worker/src/doctor.mjs -> collectChecks (the wait block), readTriggerFacts; worker/src/wait-state.mjs -> makeWaitState (hold, release); admin/src/read-model.mjs -> readHeldJobs. |
| 2026-08-30 | Issue #230. **NEW `OQ-029`**: a held job's WAKE has no authorizing actor. `CONST-TRIGGER-AUTHOR-GATE` gates the enqueue and nothing gates the moment, so a Jira user with no repository permission can choose when an authorized job begins — and because the default-branch SHA is resolved fresh at run, choosing the instant chooses the commit. Recorded as a risk rather than a defect because what a third party supplies is a moment and not a job, bounded by the maximum hold, and closed by pinning the SHA at enqueue, which `queue.mjs` refuses today for a reason that is true of a seconds-long queue and inverted for a day-long hold. **NEW `OQ-030`**: `OQ-027`'s twin one participant over, now across four codes rather than three. The mapping is safe by accident in the operator's favour — the naive one-liner exits `1`, which reads as could-not-tell and therefore holds, exactly as a correct `3` would — and the difference from `OQ-027` is the fault bound: without it a permanently broken check would cost a full maximum hold and a message blaming the condition rather than the script. **`OQ-027` UNCHANGED, checked**: the secret resolver's three codes and its unenforceable convention are untouched; the new row is a sibling, not a replacement. **`OQ-008` UNCHANGED, checked**: the `wait:` keyspace is not the two-sources-of-truth failure that row refuses — it describes DELAYED JOBS, which Redis already persists, rather than claiming a container the reaper may have killed, every key is TTL'd to the hold it names, and the supersede path verifies the holder is still queued before it refuses anyone -- a review found that claim ahead of the code and the liveness probe now backs it. There is deliberately no index SET: a set cannot expire its members, so it would be the one structure here that leaks permanently. **`OQ-017` UNCHANGED, checked**: `run.waitFor` is refused beside `run.replicas`, so the replica residual gains no case. **`OQ-030` AMENDED in the polled slice**: it now carries the CAPACITY residual as well as the exit-code one, with the arithmetic stated -- about 0.1 checks per second of capacity at the defaults against N/900 of demand, so demand overtakes capacity near N=90 -- rather than left for an operator to derive from a log line. **Code evidence**: worker/src/wait-state.mjs -> makeWaitState (claim, the supersede lease and its liveness check; noteThrottle, the capacity signal). |
| 2026-08-29 | Issue #242, enforcement slice. **`OQ-017` AMENDED, narrowed not closed**: "replicas often serialise — which is luck, not a control" is no longer the whole truth — a `concurrent: 1` scoped-limit row on the repo now serialises a same-repo replica set as a control, by deferral (`REQ-SCOPED-LIMITS`); the row's residual stands (serialisation orders pushes, it does not make two replicas on one human head branch sound, and no forge scope is limited by default). **`OQ-008` UNCHANGED, checked**: the scoped-limits file has ONE author (the admin console) and the worker only reads it — no second write authority, no Redis state the boot would fight; the in-flight count is process memory precisely to honor this row's two-sources-of-truth refusal. **`OQ-002` UNCHANGED, checked**: `PI_CONCURRENCY`'s own value and its unmeasured RAM input are untouched; the new axis bounds WHERE jobs run, not how many. |
| 2026-08-28 | Issue #231, second slice (writer). **`OQ-008` AMENDED, not reversed**: "the file is the single write target" holds and is strengthened (the one-shot disarm writes the same file, no second store); "no LLM tool reaches `writeTriggers`" was already superseded by the confirm-gated `dispatch_trigger_*` tools and is corrected in place; "writes stay operator-typed" is widened -- the worker is a second author whose authority is monotonically disarming (may only add `on.disarmed` to an operator-armed entry, verified against the matched item number), so no machine path can ARM anything. **`OQ-004`, `OQ-022` UNCHANGED, checked**: neither the egress posture nor chain refusal vocabulary is touched by a host-side file write. |
| 2026-08-28 | Issue #224 (the exit line lost to one un-newlined write). **`OQ-003` AMENDED, status stays `OPEN`** -- the residual's accidental half is CLOSED on both edges: both runner writers newline-DELIMIT (a leading `\n` closes whatever un-newlined write another process left dangling), and every exit-line parser repairs a glued line by re-anchoring on the writers' own first-key bytes (`{"event":"`), collision-free because JSON.stringify escapes every quote inside a string value. The no-race forgery closes with it, since the glued genuine line now parses and the backward scan finds it before any earlier forged line. The adversarial half stays OPEN, and the entry now records why the cheap candidate is rejected rather than leaving it looking untried: a take-only-the-final-line reader closes nothing (the container runs under `--init`, so the runner is not PID 1 and an agent subprocess can forge a line then kill the runner before the genuine one exists, leaving the forged line final) and converts trailing teardown noise the backward scan deliberately tolerates into lost telemetry. On a shared channel no reader policy distinguishes the runner's bytes from an imitation; only an accounting channel the agent cannot write closes that half. **`OQ-014` UNCHANGED, checked**: its detection bullet leans on `session.{resumed, reason}` reaching the record, which the repair makes more reliable while moving nothing about what the row accepts or what would close it. **`OQ-028` UNCHANGED, checked**: the exit line travels stdout, not argv, and no env value moves. |
| 2026-08-26 | **NEW `OQ-027`** (a resolver's exit code is a convention we cannot enforce) and **NEW `OQ-028`** (every container env value is in the HOST's argv, pre-existing and named because issue #225 makes it matter more). **`OQ-011` UNCHANGED, checked**: its secrets-injecting proxy is what would close `OQ-028`, and is now cross-referenced from it. **`OQ-026` UNCHANGED, checked**: its mid-run-refusal cost is the argument for resolving pre-spend rather than in the container, and this feature takes the pre-spend side of it. |
| 2026-08-26 | Issue #186 (resume eligibility bounds). **`OQ-003` AMENDED, status stays `OPEN`** -- a new bullet recording what ships against it and, more importantly, what that does NOT answer. `PI_SESSION_MAX_CONTEXT_PCT` can stop a lineage BEFORE it reaches pi's compaction threshold rather than after, which reduces how often a resumed job is past the point where this row matters; it measures nothing about whether the prefix survives compaction byte-identically, which is the actual question, so the row is neither closed nor narrowed. Two properties of the bound are recorded there rather than left in the code: it is a SEPARATE line from pi's own threshold and reads none of pi's settings, because pi's is settable in a serviced repo's `.pi/settings.json` and a host bound deriving itself from a repo-movable number would inherit that movability; and the measurement is CONTAINER-REPORTED, at the same trust level as `turns` and `tokens`, so an agent able to forge an exit line could under-report occupancy and keep its own lineage resumable. That residual is not closable from the host and the entry says so rather than implying a mitigation exists: the only other candidate numerator is the transcript, which the agent also writes, and a bytes-derived estimate has no calibration here and over-reads precisely past the compaction point the bound exists for. An adversarial pass then corrected the residual itself, twice, and both corrections are in the entry: forging that line needs **no race**, because every parser scans backwards for the last PARSEABLE line and one un-newlined byte before the runner's genuine line glues the two together so an earlier forged line wins uncontested; and it was never scoped to occupancy, since the same line carries `turns`, `tokens`, `usage` and `session`. The accidental half matters as much as the adversarial one: an un-newlined write from anything sharing the container's stdout loses all five values at once, silently. The entry also now records what #186 did about it, which is not a fix but a design consequence -- the resume chain deliberately does not read that line at all. **`OQ-014` UNCHANGED, checked**, and the check is the substantive one: its *"What would close it"* bullet already said the honest improvements were narrower, *"shorten `PI_SESSIONS_TTL_DAYS`, and keep the refusals loud"*, and all three bounds are exactly that -- narrower knobs and louder refusals -- so they move nothing about what the row accepts or what would close it. Its detection bullet naming `session.{resumed, reason, bytes}` is now more true than it was, since a refused gate finally reaches that `reason`. **`OQ-007` UNCHANGED, checked**: its session-store half was answered by the age gate running at OPEN as well as at boot, and the conversation-age bound runs at OPEN in exactly the same place, so it adds a second clock at that gate without moving what was decided about the first. |
| 2026-08-26 | Issue #187 (`run.replicas` on every forge). **`OQ-017` AMENDED, status stays `WATCH`** — a scope note, not a reopening, because widening tripled the blast radius and changed none of the argument. Two corrections the widening surfaced, both wrong before this issue. Its Position framed the hazard as reached through a `pull_request` TRIGGER; a **comment** trigger routes to a merge/pull-request target as well, and the loader allows at most one comment rule per forge, so arming `replicas` there arms the bounded and unbounded paths together with no way to separate them. And its "what bounds it" cited `HARD_RULES` rule 3 as the source of the `--force-with-lease` permission, which rule 3 scopes to *"your own `pi/issue-*` branch"* — a pull_request-target replica pushes to a human's branch, which is not that, so read literally the rule forbids the push rather than bounding it. The lease stays mechanically real; the attribution was false. Scope now covers a GitLab MR source branch, a Forgejo PR head branch and an Azure PR source branch, and a forge-specific report reopens it for that forge alone. **`OQ-013` UNCHANGED, checked**: GitLab's approval gate decides whether a trigger fires, not which branch a replica pushes to. **`OQ-012` UNCHANGED, checked**: the `replicas` capability grep is forge-neutral, so a non-GitHub replica changes nothing about what an operator-built image escapes. **`OQ-004`/`OQ-026` UNCHANGED, checked**: the per-job egress network follows the container name, which already ends `-r<i>`, so N replicas get N `--internal` networks rather than sharing one. **`OQ-018` UNCHANGED, checked**: nothing here touches the host-pi mirrors. |
| 2026-08-25 | Issue #202 (the default flip, and the close). **OQ-004 CLOSED** -- graduated to `CONST-EGRESS-POLICY-IN-THE-ARGV`, on the criterion the row itself set: an allowlist proxy on a dedicated Docker network, applied by the worker's argv, **on by default**. The Answer states plainly what closing does NOT mean, because a row titled "egress is unrestricted in v1" closing while an operator can still open it would be exactly the quiet divergence this register exists to prevent: `PI_EGRESS=0` still exists, the forge is on the allowlist by necessity, and `CONST-TOKEN-SCOPED-PER-JOB` remains what actually bounds the damage. The superseded status is kept rather than deleted, because the answer is the durable half. **NEW `OQ-026`** -- an allowlist cannot enumerate what a flow reaches: the successor to this row's residual, opened by closing it. A job that reaches an unlisted host is refused by the proxy **mid-run**, not pre-spend, so it is the one egress failure that still costs a budget slot, and a browsing flow is the case most likely to find it. Recorded as an ACCEPTED RISK rather than a constraint on this register's own principle: "which hosts do your flows need" is not a question a worker can ask, and a constraint promising the allowlist is complete would ship unenforced. **OQ-011 CORRECTED, and this is the substance of the row.** It claimed TLS termination was "the same mechanism `OQ-004` names" and that it therefore closes **with** `OQ-004`. That was false and had been since `OQ-004` was ratified: that row's close condition was a **hostname allowlist**, `docs/sandbox.md` said in terms that such a proxy never terminates TLS, and `OQ-004` itself warned the two must not be conflated. It entered this register in #199's own pass, whose revision row records the coupling standing "byte-unchanged" while the sibling row three lines up was rewritten around it. The coupling is struck; what the graduation actually bought this row is recorded in both directions (nothing on the accounting axis, because a subprocess spends against the provider host which is on the allowlist by necessity; a materially cheaper close, because the terminating variant is now a mode change on components that already exist). Its `Needs` **stays** -- ratification is a maintainer's act on evidence and this issue produces none for it. One argument is added because it is the strongest case for the eventual mechanism and nobody had written it: a header cannot be injected into a `CONNECT` tunnel without terminating it either, so the secrets-injecting proxy is necessarily the same one. **OQ-012, OQ-013, OQ-014, OQ-015 UNCHANGED, checked** -- `OQ-014`'s in particular is not a formality: an allowlist does not narrow a resumed session's exfiltration reach, because the forge is on the list and a transcript pushed to a branch is exfiltration through an allowed host. |
| 2026-08-25 | Issue #202 (the graduation `OQ-004` named). **OQ-004 AMENDED, not yet closed.** The mechanism its close condition names has landed -- an allowlist proxy on a dedicated Docker network (`REQ-EGRESS-ALLOWLIST`, `INT-EGRESS-POLICY-CONTRACT`, `DES-EGRESS-DENY-ON-A-DEDICATED-NETWORK`) -- and it ships **off**, so the row's Position is still literally true and closing it here would be the quiet divergence this register exists to prevent. It closes with the release that makes it the default. **The first of its two design findings is REFUTED**, and recording that is the substance of this row. `OQ-004:95-97` and `docs/sandbox.md` held that the runner's provider call does not follow `HTTPS_PROXY` even with `NODE_USE_ENV_PROXY=1`, and concluded the provider needed a network-layer rule by address. The observation was real and the cause was not pi: `@anthropic-ai/sdk` resolves `globalThis.fetch` at construction, pi-ai passes it no dispatcher, and the pinned image's Node 22.23.1 installs a proxy-aware one when that flag is set -- measured, the same client follows a dead proxy to `ECONNREFUSED` with it and goes to DNS without it. What actually happened is two paragraphs above the trap the doc recorded: the container env is a **closed allowlist**, and the recipe's own `PI_FORWARD_ENV` line named three variables, not four, so the flag was set on the host and never reached the runner. A proxy therefore CAN carry provider traffic, the provider is an ordinary hostname entry, and there is no address rule anywhere -- which is a better answer than the row asked for. The second finding stands and is why the shipped control refuses pre-spend. **OQ-011 UNCHANGED in substance, checked, and it gains NOTHING here** -- worth stating because the naive reading is the opposite: a subprocess `pi` spends against the provider host, which is on the allowlist by necessity, so the allowlist cannot bound whether it spends, how much, or record that it did, and the Linux-only child sampler is still the only detection. Its `Needs` stays: ratification is a maintainer's act on evidence and this issue produces none for that row. **OQ-012 UNCHANGED, checked**: an operator-built image inherits the network from the worker's argv, so its residual does not widen. **OQ-014 UNCHANGED, checked, and not a formality**: an allowlist does not narrow a resumed session's exfiltration reach, because the forge is on the list and a transcript pushed to a branch is exfiltration through an allowed host. **OQ-013, OQ-015 UNCHANGED, checked** -- neither is downstream of egress. |
| 2026-08-25 | Issue #199 (the egress recipe `SECURITY.md` promised, and the ratification it was waiting on). **OQ-004 RATIFIED, and SCOPED** — accepted as the default posture on the condition that the operator-applied policy is documented rather than derived, which `docs/sandbox.md` now satisfies with a recipe that was run in both directions. Per the `OQ-014` precedent the `Needs` field is replaced by **what would REOPEN it**, and the entry gains a scoped-verdict field, the external corroboration (v1.0.0 review, which asks for the *secrets-injecting* proxy and therefore points at `OQ-011`, not at this row's allowlist), and the two findings from running the recipe that constrain any future default: the runner's provider call does not follow `HTTPS_PROXY` (so a proxy-only design cannot carry provider traffic), and a too-tight allowlist spends two job-count slots per job and refunds neither (so a shipped default must refuse pre-spend). Graduation to a `CONST-` is unchanged as the close condition and is now owned by issue #202. **OQ-011 AMENDED**, one clause: its `Related risk` gloss records that `OQ-004` is ratified while this row is not, because a recipe applied around the container accounts for nothing; the closes-**with**-`OQ-004` coupling stands byte-unchanged. `INT-CONTAINER-RUNTIME-CONTRACT` **UNCHANGED, checked** — no flag was added to the job argv, which is what makes the recipe an operator control rather than a shipped one. **OQ-012, OQ-013 and OQ-015 UNCHANGED, checked** — all three still want explicit ratification, and none is downstream of egress. |
| 2026-08-13 | Issue #188 (topology tier resolution). Added **OQ-025** (ACCEPTED, itemised): the six display-side residuals of probing skill tiers from the host — dir-basename naming (false soft possible, false hit impossible), deployment-pointer blindness to `PI_GLOBAL_PI_DIR` (wizard sessions soften rather than lie red; widening the allowlist is a reviewed policy edit, deliberately not done here), overlay/staged `ai-trigger: allow` unbadged (existence-only readers; the closed flag vocabulary stays closed and the tier tips carry the categorical truth), forge flows in non-repo tiers staying unverified (the remote repo outranks every readable tier), malformed stage manifest reading as nothing-staged where the job path keeps last-known-good, and the pre-existing repo-tier truncation false-red (banner-covered; the three new tiers soften on truncation instead). Each bounded by the runner's exact `flow_not_loaded` layer. **OQ-022 AMENDED** (prose correction): doctor's warn is no longer "the only thing that would have told them" — the topology badges `injected-ai-trigger` since issue #54, and since #188 the config edge itself lands on the injected node with its never-AI-reachable tip. **OQ-008 UNCHANGED, checked** — the graph still re-reads the live triggers file per build; tier reads added no cache. **OQ-009 UNCHANGED, checked** — tier nodes join config edges only; no chain edge gained a source or crossed a folder. |
| 2026-08-13 | Issue #189 (closing pass). **OQ-019 AMENDED**: deferral (b) partially closed -- in-container prompt templates get the skills treatment (overlay channel, enforced precedence, per-root counting; commands counted post-session), themes stay count-only with the no-failure-mode-to-prevent reason stated, and the host-side ENABLEMENT mirror half of (b) still stands on OQ-018's argument. **OQ-018 UNCHANGED, checked** -- no new pi internal is mirrored; the enforcement rides declared loader seams. **OQ-022 UNCHANGED, checked**. |
| 2026-08-13 | Issue #189 (Gap 2, producer half: `run.command`). **OQ-022 AMENDED**: the command asymmetry joins the row as the built-not-fallen-out sibling — a `run.command` trigger is trigger-reachable and never AI-reachable, refused at both model-reachable producers (`chain-command-refused` before the charset check; `dispatch_run` structurally incapable, its params `{folder, flow, task}` and a slash-leading flow refusing with a readable message) rather than falling out of an object-store miss, because a command has no committed artifact a gate could read: its dispatch line is BUILT from the reviewed `triggers.json`, so default-deny cannot be a frontmatter read and must be a refusal. The row's closing shape ("an explicit allowlist in the reviewed `triggers.json`") is unchanged in spirit and now covers both asymmetries. **OQ-008 UNCHANGED, checked** — command triggers reach the file through the same operator-typed, `parseTriggers`-validated, live-reloaded write path its resolution rests on, and no LLM tool gained a write (`dispatch_trigger_add`/`_edit` carry no `command` parameter). **OQ-019 UNCHANGED, checked, and its (b) stays open** — extension enablement mirroring is untouched by commands: a package the operator disabled registers no command, which now surfaces as the runner's pre-spend `command-unregistered` refusal instead of a job silently modelling the line as prose, so the row's cost/benefit call is if anything cheaper to leave; the skills/prompts/themes half remains deferred on its own terms. **OQ-009 UNCHANGED, checked** — a forge command job gets no `/outbox`, exactly as no forge job does; commands changed what a parent may BE, never who may chain. |
| 2026-08-12 | Issue #181. **OQ-024 RESCOPED** from the graph export to the insights export: `graph html` is gone (REQ-GRAPH-HTML-EXPORT superseded into REQ-INSIGHTS-HTML-EXPORT) and the bare `/dispatch insights` is now the one command carrying the browser spawn; the question, the WATCH posture, the bounds (`--no-open`, the SSH/display skip, the printed URL as the contract) and what-would-close-it are all unchanged — only the surface name moved. |
| 2026-08-11 | Issue #54 (`REQ-GRAPH-HTML-EXPORT`). Added **OQ-024** (`WATCH`, the `OQ-016` shape): the graph export's browser spawn is verified by reading and by the pinned per-platform argv table, not by a desktop CI on three platforms this project will not buy for a convenience spawn; the printed `file://` URL is the contract and the failure mode is one manual click. **OQ-008 and OQ-009 pointers already in place from the earlier #54 slices, UNCHANGED, checked**: the export re-reads the triggers file per run like every other graph consumer, and draws no forge-parent or cross-folder chain edge because the model it renders cannot contain one. |
| 2026-08-09 | Follow-up audit after issue #60. Added **`OQ-023`**: a prepare-stage refusal posts no comment on the issue, so a requester sees a label applied and then nothing. True of `sha-gone` since it shipped and now true of six reasons, because #60 added five. Recorded rather than fixed, and recorded as NOTICED rather than designed: the ordering that makes these refusals free is what puts them past the point the processor's `comment` seam is wired for, so the silence is a consequence of `CONST-BUDGET-BEFORE-TOKENS` rather than a judgement about what is worth saying. What bounds it is that every one is in the run record with its own reason token and that `doctor` reports the `skills-dir-*` causes before anything fires. What would close it is threading the `comment` seam into the policy branch, which carries one real question: a repo over a cap would then comment on every delivery, so it wants the dedup the spend refusals already have. This entry exists because the #60 plan said it was worth an OQ and then did not write one. |
| 2026-08-09 | Issue #60 (Gap 2). Added **`OQ-022`**: injected skills are deliberately not AI-reachable, because `DES-AI-TRIGGER-FLOW-GATE` reads the target repo's committed `.pi/skills` at a pinned sha and an injected skill is not there. Recorded as ACCEPTED rather than as a risk row, because it is the fail-CLOSED direction and the residual is an operator SURPRISE rather than a hole: an injected `SKILL.md` carrying `ai-trigger: allow` is never read, so the opt-in is written and nothing honours it, which is why `doctor` now warns. Records what would NOT be an acceptable close -- reading the frontmatter out of the injected tree, since that opt-in is meaningful in a repo only because a merge gated it, and in a runtime-editable directory it would put the authorization inside the content being authorized. `OQ-012` **UNCHANGED, checked**: an operator-built image is unaffected, since the injected root is a worker-side copy into `/job` and needs nothing of the image. `OQ-004` **UNCHANGED in kind**: the injected tier adds instructions, not egress. |
| 2026-08-08 | Issue #66 (ingest `pull_request_review`). Added **`OQ-020`** (`ACCEPTED RISK`): a review trigger is the first GitHub trigger with no second gate — a comment needs its phrase and a label needs its label, both typed on purpose, while a review needs only that the reviewer clears `author_association` — and the sharper half is that the bot-loop guard compares `sender.id` against **our own** identity alone, so a third-party review bot holding `MEMBER` sits outside it and, if it reviews every push while the armed flow pushes, forms a recursion neither party's guard can see. Accepted rather than closed because the obvious fix (refuse any `sender.type: "Bot"`) needs a new subset field and a new constitutional clause, would refuse an operator whose own review bot is *meant* to start jobs, and is one narrow instrument for the general problem of a spend loop between two automated actors; what bounds it meanwhile is the spend caps, dedup, and the fact that the trigger is opt-in. Added **`OQ-021`** (`ACCEPTED RISK`): a Comment-type review of inline comments only arrives with an empty body and is refused as `no-review-body`, indistinguishable inside a pure filter from a genuinely empty review, because the line comments ride `pull_request_review_comment` (not ingested) and the payload carries no count of them — the narrower fix would need an API call from inside the gate and cost the purity that makes the security decision testable offline. Both rows are named in `SECURITY.md` so an operator meets them before arming rather than on the bill. **`OQ-017` UNCHANGED, checked** — a review-triggered replica set shares the PR head branch exactly as any other pull_request-typed target does, so the row's scope is unchanged by a new way of reaching it. **`OQ-013` UNCHANGED, checked** — GitLab's approval gate is an API lookup and is untouched by GitHub gaining a review action. |
| 2026-08-07 | Issue #102 (auto-import pi packages from the global pi setup). Added **`OQ-018`** (`ACCEPTED RISK`): `worker/src/host-pi.mjs` reimplements two internals pi does not export — the user-scope install-path lookup with its managed-before-global precedence, and the `-` beats `+` beats `!` enablement grammar. Recorded rather than left as an implementation detail because the failure mode is not a crash: if pi changes the grammar the mirror keeps answering confidently and `import-pi` silently stages a package the operator turned off, which is the silent-no-op class this project refuses, reached from a direction no runtime assertion sees. What bounds it is two pins at deliberately different distances (a contract test against the resolved artifact, a canary against `latest`) sharing one needle list so they cannot drift, plus a mirror built to admit ignorance — a glob returns a third state and is printed, never guessed. Added **`OQ-019`** (`WATCH`): discovery reaches npm packages only and the enablement mirror reaches extensions only, with git-sourced staging, skills/prompts/themes enablement and project-local (`pi install -l`) installs each deferred **for a different reason** — a spec amendment about whether a sha is a pin, a cost/benefit call that leans on `OQ-018`, and a path that sits one character from a *serviced* repo's `.pi/` respectively. That row also carries the reconciliation nothing else stated in one place: a repo's declared packages are never installed while its `.pi/extensions` do load, and that is not a contradiction because `/workspace` is the default-branch sha. Neither row got a GitHub issue, per this file's own header: an issue schedules work, a row records the answer, and these are scoping decisions rather than scheduled work. **`OQ-005` UNCHANGED, checked** — it is the same species as `OQ-018` (upstream drift) but concerns an API the runner *calls*, not one it reimplements. **`OQ-011` UNCHANGED, checked** — a staged package spawning an unmetered `pi` subprocess is unaffected by where the package came from. |
| 2026-08-01 | Added **`OQ-017`** (`WATCH`, issue #56 / `REQ-REPLICA-RUNS`): two replicas on a **pull_request**-typed target share the pull request's head branch, and the harness bounds nothing — only the prompt asks. The asymmetry is the row's point: an **issue**-typed target is fully bounded, because the host mints `pi/issue-<n>-r1`/`-r2` and each replica is told to push only to its own; a pull_request target has no branch to mint, since the head branch belongs to a human and every replica sees the same one. It is allowed rather than refused because the common case is a **review** flow that writes nothing at all, and refusing the whole target type would remove the safest use of the feature to guard against its least common one. What bounds it meanwhile is stated honestly as three things that are not boundaries: the replica paragraph in the prompt, `--force-with-lease` (which genuinely **refuses** when a sibling has pushed, so a collision surfaces as a failed push rather than as lost work), and the fact that replicas share `PI_CONCURRENCY` with every other job and so often serialise — which is luck, not a control, and is recorded as such. |
| 2026-08-01 | Added **`OQ-016`** (`WATCH`) — the admin panel's `tui.stop()` → spawn → `tui.start()` handoff for `REQ-RESURRECTABLE-SANDBOX` is verified by reading the pinned pi and by pi's own `$EDITOR` use of the same pair, **not** by having been run. Recorded rather than left implicit because the mechanism reaches past the extension API (which has no terminal handoff) into the `TUI` object the `custom` factory happens to hand over, so it is exactly the class of assumption `REQ-UPSTREAM-CONTRACT-TESTS` exists to catch — with the difference, stated in the row, that this one fails cosmetically and recoverably rather than silently. |
| 2026-07-15 | Initial. Replaces `DESIGN.md` v0.1 §10. Collapsed from ~10 checklist items to 5 rows: source-verification at `earendil-works/pi @ 5e336cf` answered most of them. The register's value inverted in the process — from "holds ten unknowns" to "holds one known-incoming breaking change" (`OQ-005`). |
| 2026-07-16 | `OQ-005` **retracted and re-corrected** to `WATCH — NOT IN THE PIN`. The 2026-07-15 "correction" below was itself wrong: it read `sdk.ts` at `5e336cf` (**HEAD**) to describe npm `0.80.7` (**the pin**), concluded `modelRuntime` had already landed, and declared the changelog unreliable. `ModelRuntime` does not exist in `0.80.7` — no `model-runtime` in its `dist/`, not exported from `dist/index.js`. The changelog said `[Unreleased]` and was exactly right. The runner was written against the phantom API, the image built cleanly, and every job would have died on a missing export; CI caught it on the first real container run. `constitution.md`'s evidence convention now requires verification against the **published artifact**, and `pinned-api.test.mjs` asserts `ModelRuntime` is absent so the real migration fails a test instead of a job. |
| 2026-07-15 | ~~`OQ-005` corrected to **WATCH — PARTIALLY LANDED**~~ — **this entry was wrong; see above.** It claimed `modelRuntime` was already in `CreateAgentSessionOptions` at the pinned sha and that the changelog was not a reliable signal. Both false: the sha was HEAD, not the pin. Kept rather than deleted, because a spec that hides having been wrong teaches the next reader to trust it more than it deserves. |
| 2026-07-17 | Added OQ-006 recording the GitHub-auth-mechanism decision (default gh/fine-grained PAT single-owner; App mandatory multi-tenant), closed by this plan + the E1 CONST-TOKEN-SCOPED-PER-JOB amendment. |
| 2026-07-21 | Added OQ-007 (run-history retention: periodic sweep). |
| 2026-07-21 | Added OQ-008 (runtime trigger editing — cron toggle, label→flow — deferred; the admin extension ships triggers display-only). |
| 2026-07-22 | Added OQ-009 (chaining from a GitHub-job parent, and cross-folder chaining, deferred; this slice ships same-folder, local-parent-only chaining). |
| 2026-07-22 | Added OQ-010 — spike #21 closed **YES**: pinned pi `0.80.7` emits per-turn token usage on the `subscribe()` stream (nested `event.message.usage`), verified against the npm artifact. Records the lagging-control constraint and unblocks a follow-up for the token-cap chain. |
| 2026-07-28 | Issue #58. **OQ-010 scope-corrected in place** (kept, not rewritten): its CLOSED answer was **root-session-scoped** and never said so — `subscribe()` delivers one instance's events, `CreateAgentSessionOptions` has no parent/shared-bus option, and no event carries a `sessionId`, so a subagent fanout emits nothing on the parent's bus and registers as ~one turn. The answer to the question asked is unchanged; the gap was the question's reach. Accounting moved to pi-ai's module-level api-provider registry with the bus sum kept as the fallback, and `REQ-RUNNER-TURN-BUDGET` is now explicitly bounded to root-session turns by the same fact. Added **OQ-011** (`ACCEPTED RISK — wants explicit ratification`): a staged package that spawns a **`pi` subprocess** is invisible to any in-process hook — pi's own SDK example does exactly that — so its tokens miss the exit line and the daily counter. Records what detection ships today (Linux `/proc` child sampling, diagnostic only, logged at teardown), what bounds it meanwhile, and that it closes **with** `OQ-004`, because reading usage off a subprocess needs TLS termination and therefore the same container-level proxy. |
| 2026-07-22 | OQ-010 **Unblocks** retargeted: the #25 follow-up landed as `REQ-TOKEN-ACCOUNTING-AND-CAPS` (per-job token/cost accounting + optional in-run per-job token budget + optional check-after daily token cap). The recorded lagging-control constraint is what shapes that REQ's asymmetry with `CONST-BUDGET-BEFORE-TOKENS`. |
| 2026-07-29 | Issue #41. Added **OQ-012** (`ACCEPTED RISK — wants explicit ratification`): an operator-built job image named by a trigger's `run.image` is outside `REQ-UPSTREAM-CONTRACT-TESTS` — its own pi version, its own runner and exit codes, its own guardrails floor, its own **per-image** loader posture — and nothing in this repo can gate it. Records what bounds it (the isolation surface is the worker's argv, not the image's, so a non-conformant image is a **worse agent**, not a wider blast radius; an operator-only edit path; preflight + `--pull=never` mean only locally-present images run), what detection ships (presence of every named image in the preflight and `doctor`, plus an entrypoint **warning** — **not** conformance), and why the cheap close does not work: an OCI label proves intent, not conformance, and only running the assertions is non-lying. `OQ-004` and `OQ-011` unchanged, and noted as now additionally per-image. |
| 2026-07-29 | Issue #42. Added **OQ-013** (`ACCEPTED RISK — wants explicit ratification`): GitLab's approval gate is weaker in kind than GitHub's, three ways. It is a **network call rather than a signed payload field**, so authority is established by asking and asking can fail — closed for a determinate 404, loudly (503, redelivered) for an indeterminate answer, but a gate with a moving part is not the same object as one without. The **role table is not fixed** across versions or editions, and Ultimate custom roles can grant label management at any level, so `>= 30` is a claim about a number whose permissions are the operator's to know. And a **Guest can label an issue at creation**, which is the fact that forced the whole design: a stranger can open an issue already carrying the trigger label, so on GitLab a label proves nothing about who approved anything, and the access gate covers label triggers where on GitHub the label carries that weight itself. Records what bounds it (`>= 30` not `> 0`, so the population that can start a paid run is the population that could push the branch itself; `members/all` so group-inherited access is not mistaken for absence; the bot-loop guard ordered BEFORE the access gate, since the harness's own token IS a project member; verification before the lookup, so an unauthenticated flood cannot make this project call GitLab), what detection ships (`gitlab_access_lookup_failed` + 503, so a revoked token fails as "nothing runs" and never as "everything runs"; `doctor` naming the `api`-scope trade), and what would close it — a GitLab-side `author_association` equivalent inside the signed body, which does not exist and is not announced. `OQ-004` unchanged and now per-forge; `OQ-009` (chaining from a forge parent) inherited verbatim, since a gitlab job gets no `/outbox` for the same adversarial-text reason a github one does not. |
| 2026-07-31 | Issue #48. **NEW `OQ-014`** (`ACCEPTED RISK — wants ratification`): a resumed session is state crossing jobs, and its key is a name the base repo's push population can choose. Four parts stated rather than averaged: the key is a name and not an identity; the population is one step wider than the one already trusted; the transcript is a durable capture of everything the agent saw and is strictly more PII-bearing than the raw job log that `REQ-DURABLE-RUN-HISTORY` made opt-in for that reason; and replay is a placement class `CONST-ISSUE-TEXT-IS-DATA` has never described. Records what bounds it, what detection ships, what ships UNDETECTED (the content of a transcript — nothing scans it and nothing will), and that a **transcript redactor is explicitly not the answer**, since content-filtering is not a boundary by this project's own doctrine and a scrubber would corrupt the artifact. `OQ-003` **AMENDED — its mitigating factor is STRUCK, not rewritten** (the `OQ-010` precedent): *"jobs are short-lived and single-purpose, so compaction may never trigger in practice"* is exactly what resume deletes, and pi's own docs supply the threshold it now triggers at. It also gains the question it was never asked — past that threshold a resumed job replays a **model-generated summary** written while that model was reading attacker text — which makes it a safety row and not only an economics one. `OQ-007` **UNCHANGED, and answered for this store rather than deferred**: the age gate runs at OPEN as well as at boot, because a stale transcript is a live input to a future job rather than debris; its own question (a periodic sweep for the logs) stays open. `OQ-004` **UNCHANGED in kind and WIDER in reach**, said here rather than left implied: exfiltration was bounded to one job's own view and is now bounded to a key's accumulated history, retrievable in one request. `OQ-001` **UNCHANGED, checked**: its reopener is *"abandoning container-per-job. Nothing else"* — still true, and its concern was two sessions in one process, where this is two jobs on one file, answered by the lock. `OQ-009` **UNCHANGED, checked** — see `DES-JOB-OUTBOX-CHAINING`. `OQ-012` **UNCHANGED, checked**: an operator image that ignores `PI_SESSION_FILE` or omits the pi-version LABEL produces jobs that never resume; the LABEL case is the safe direction, the runner case is not, and both are named in the conformance checklist. |
| 2026-07-31 | `OQ-014` **RATIFIED, and SCOPED rather than blanket** — the scoping is the substance of the decision, not a hedge on it. Every part of the residual is a function of **who holds push access to the serviced repository**, which is a property of the deployment and not of this code, so a single unqualified "accepted" would have been a claim about repositories this project has never seen. Accepted for a deployment whose serviced repos' push-access population the operator controls or trusts with a transcript's contents; a **multi-tenant** deployment must not arm `run.resume`. That is the **third** instance of a split this register already makes twice — `CONST-NO-CONTEXT-FILES-MANDATORY` (accepted single-tenant, reversed multi-tenant) and `CONST-TOKEN-SCOPED-PER-JOB` (App mandatory for multi-tenant, fine-grained PAT sufficient for single-owner). What settles the in-scope case is a **comparison rather than an assurance**: the 2026-07-28 reversal deliberately granted the default-branch population arbitrary code execution in job containers with the job token and open egress; this grants a slightly wider population **read access to a transcript**. Wider population, dramatically narrower capability, and that population can already push code the agent will run — so refusing them a transcript would be a bound in the wrong place. **This is a smaller concession than one already made on purpose.** The cost of the scope condition is stated rather than glossed: it is **doctrine, not a mechanism**, because "do you control who can push to the repositories you service" is not a question a worker can ask — enforced only by being written in the constitution, `SECURITY.md`, `docs/sessions.md` and a `doctor` warning, exactly as its two precedents are. The `Needs` field is replaced by **what would REOPEN it**: a mechanism that could distinguish the two deployment shapes; a transcript reaching an account the operator did not expect (which would mean the push-access framing is wrong rather than merely wide); or `run.resume` becoming settable by anything other than an edit to the reviewed triggers file — the model-callable write path's exclusion is **load-bearing for this verdict**, not incidental to it. |
| 2026-07-31 | Issues #43 + #61. Added **OQ-015** -- Azure DevOps deliveries are authenticated by a bearer secret that covers no bytes, dedup keys off the body that secret cannot vouch for, and there is no signed timestamp and therefore no replay window as a second line. Recorded as an ACCEPTED RISK wanting ratification rather than as a constraint, on the `OQ-004`/`OQ-012`/`OQ-013` principle that a constraint promising what cannot be enforced is worse than an honest risk row: the mechanism does not exist for us to enforce, and Microsoft would have to add it. What bounds it is written out (mandatory HTTPS, a per-endpoint operator-held secret, and -- the part that is easy to miss -- the author gate still runs, so holding the secret does not let a stranger name themselves a project member), as is what would close it and what this project can only advise rather than verify. `OQ-013` **amended**: its subject was "GitLab's approval gate is weaker in kind than GitHub's, and depends on a lookup that can fail". That is now true of **three** forges, and Azure's lookup is *two* calls -- actor to descriptor, descriptor to membership -- so the indeterminate surface is genuinely wider rather than merely repeated. `OQ-012` **amended by one sentence**: an operator-built image may now also decline to declare `dev.pi-dispatch.forges`, which reads as "no claim" and admits every forge -- the compatible direction, and the one that means an operator image is never refused for a label it never knew to add. `OQ-003`, `OQ-004`, `OQ-007`, `OQ-009`, `OQ-014` **UNCHANGED, checked**: `OQ-004`'s exfiltration surface is unchanged in kind by a fourth forge (the same container, the same egress), and `OQ-014`'s scoping -- accepted where the operator controls or trusts the push-access population -- transfers to Forgejo and Azure without amendment, because it was written about a population rather than about a forge. |
| 2026-08-30 | Issue #57, corrections after an adversarial pass. **NEW `OQ-033`**: `pi-dispatch:sched-stalls` is keyed by `schedulerId` alone with no host or queue namespace, so two hosts running one cron trigger share a counter and an `hdel` -- they can trip a threshold neither crossed, and one host's success can clear a count the other earned. Unreachable while there was one worker, reachable now. NOT fixed in this slice deliberately: the field name is the counter's identity, so changing it resets every live count on upgrade, which is a defensible deliberate act and a bad drive-by. Bounded meanwhile because both error directions are loud and neither spends. **`OQ-008` UNCHANGED, checked**: the kill switch now reads BullMQ's own meta keyspace alongside the registry, which moves a decision OFF Redis-held state that can go stale and back onto the queues themselves, so it strengthens rather than tests this row -- deleting the whole `host:*` keyspace once again changes nothing any surface decides. **`OQ-031` UNCHANGED, checked**: folder identity is untouched. **`OQ-032` UNCHANGED, checked**: forge routing is still the receiver's, and nothing here moved it. **Code evidence**: worker/src/queue.mjs -> discoverHostQueues, unionQueueNames, fleetQueueNames; worker/src/cron.mjs -> reconcileGated; worker/src/schedules.mjs -> authoredCron; admin/src/read-model.mjs -> readFleetQueues; admin/src/dashboard.ts -> createDashboardDeps. |
| 2026-08-31 | Issue #57. **`OQ-032` CLOSED**: forge deliveries binding `run.secretsProfile` or a `run.waitFor` profile are routed at enqueue by the receiver, which is where the decision has to be made -- a delayed job is promoted on each worker's own clock, so the fastest clock wins every attempt and the job cannot be handed from a host that will not serve it to one that will. Workers publish the profile NAMES they declare on their registry row; paths never leave the host, since a resolver path is operator topology everywhere and carries the account name on Windows. The rule lives in one module shared by both services so the worker's refusal and the receiver's routing cannot drift, and it abstains in four cases that each land on the previous behaviour, so the recommended deployment (the same profiles declared everywhere) is byte-identical. **`OQ-031` UNCHANGED, checked**: folder identity is untouched, and a folder is still not a routable capability -- a path hash cannot tell a shared mount from two same-path directories. **`OQ-033` UNCHANGED, checked**: the stall counter is cron-only and no forge job reaches it. **`OQ-008` UNCHANGED, checked**: `caps` is a self-description refreshed per beat, not configuration held in Redis; delete the whole `host:*` keyspace and every delivery goes to the shared queue, which is what this receiver did before any of it existed. **Code evidence**: worker/src/capabilities.mjs -> capabilityTokens, jobNeeds, routeForgeJob; receiver/src/route.mjs -> makeForgeRouter; worker/src/start.mjs -> the registry `caps` thunk. |
| 2026-08-31 | Issue #267. **`OQ-033` CLOSED**, and both of its supporting claims corrected as false: the panel indexed the hash directly rather than summing it, and the "resets every live count on upgrade" objection was moot because the guard had never counted anything -- `start.mjs` invoked `guard.onStalled(...)` on a factory that returns the listener itself, so every stall threw a `TypeError` from the day the feature was wired. The row's proposed `<schedulerId>@<host>` field is still refused for the reason recorded when it was declined standalone: the counter's subject is the scheduler, both workers on one queue drain ONE scheduler, and host-namespacing would double the paid re-runs before the backstop fires. The real defect was the WINDOW -- a single `EXPIRE` on the whole hash, so any scheduler's stall refreshed every other scheduler's count and the guard degraded from "sustained stalling inside one window" to "cumulative stalling ever". Now one key per scheduler with its own expiry. **`OQ-002` UNCHANGED, checked**: concurrency is untouched. **`OQ-031` UNCHANGED, checked**: folder identity is untouched, and a shared working tree still puts one scheduler id on two host queues -- with per-scheduler keys those two now share one counter across hosts, which is the same pooling this row's closure argues is correct. |
| 2026-09-07 | Issue #295. **`OQ-008` UNCHANGED, checked**: its two-sources-of-truth refusal is about WHERE live-editable operator config lives, and nothing moved -- the reviewed file remains the only source, no state migrates to Redis, and the keep-last-good-on-a-bad-edit posture it argues for is untouched on all three watched files. What changed is when the watch stops, which `OQ-008` never spoke to. No new open question is minted: the two residuals this slice leaves, that a reload can still fire once during the worker's drain and that the receiver's own watch is still never closed because its shutdown exits the process, are recorded as decisions with their reasons in `DES-WATCHERS-CLOSE-WITH-THE-WORKER`, not as questions -- an open question is for a choice not yet made, and both of these were made. |
| 2026-09-07 | Issue #292. **`OQ-007` RESOLVED, and WIDENED from one store to three.** The row asked about `logs/<jobId>.{json,log}` and is answered for the sandbox root and the session store as well, because the two later stores were each given a boot sweep on this row's own reasoning without the row being updated -- answering only the logs half would have left two stores holding the identical unanswered question and no register entry naming them. The resolution is one daily `.unref()`'d interval armed at the end of boot, running the three reaper closures boot already built rather than rebuilding them, so one configuration read serves boot and every tick after it and the two cannot drift. `PI_SWEEP_INTERVAL_HOURS` (default 24, refused above 168 because `setInterval` clamps a delay past 2^31-1 ms to 1ms, and a hot loop over the filesystem is a worse failure than a slow sweep) sets the cadence, and `0` restores boot-only by NOT CONSTRUCTING the sweep at all -- proven by a test asserting zero constructions and an unchanged `extraClosers` count, rather than asserted by counting effects. Two things went on the record because a later reader would get them wrong. The window becomes a FLOOR rather than a ceiling: a file dies on the first sweep AFTER its window closes, so the effective ceiling is window plus interval, up to 48 hours for a sandbox at both defaults -- stated in `.env.example` and `docs/sandbox.md` rather than left to be derived. And the timer is an `extraClosers` entry rather than resting on its unref, on `DES-WATCHERS-CLOSE-WITH-THE-WORKER`'s finding that UNREF'D IS NOT CLEANED UP: this handle holds an `rmSync`, and the suite's own shut-down canary waits 600ms, so a leaked DAILY timer would have been invisible in the suite and real in production. **`OQ-014` AMENDED**, one clause: its "the age gate runs at OPEN as well as at boot" was load-bearing precisely because the boot half could never fire on a worker that does not restart, and the open gate no longer carries `PI_SESSIONS_TTL_DAYS` alone. The residual that row records is untouched -- a sweep bounds how long a transcript survives, never who can name one. **`OQ-008` UNCHANGED, checked**: no state moves to Redis, the cadence is one environment variable read once at boot like every other, and there is no second write authority. **`OQ-003` UNCHANGED, checked**: nothing here reads or writes a run record's contents. **Code evidence**: worker/src/retention-sweep.mjs -> makeRetentionSweep (start, sweepOnce, close); worker/src/start.mjs -> startWorker (the two hoisted closures, the arm beside the watches); worker/src/config.mjs -> sweepIntervalHours. |
| 2026-09-09 | Issue #301. **`OQ-008` UNCHANGED, checked**: closing the receiver's watch moves no coordination into Redis and adds no toggle, so the question's boundary is untouched. The 2026-09-07 row on this table named two residuals recorded as decisions in `DES-WATCHERS-CLOSE-WITH-THE-WORKER`; the second, that the receiver's own watch is never closed because its shutdown exits the process, is now closed by that entry's own mechanism, and the first, one reload during the worker's drain, stands unchanged. No new question is minted: a residual that graduates into a fix is the decision log's job to record, and it has. |
| 2026-09-09 | Issue #291. **`OQ-005` AMENDED (Action on bump)**: `createAgentSession`'s option surface is now load-bearing beyond the auth pair -- on a bump, re-verify `excludeTools` (with its `string[]` type), `core/tools`' `allToolNames` against the hand-written `EXCLUDABLE_TOOL_NAMES`, and the fact that pi still IGNORES unknown exclusion names silently, all in the NEW tarball; if a bump makes pi throw on unknown names, the belt-and-braces validation split is re-argued rather than merely re-pinned. The firing bolts are named in the row (`pinned-api.test.mjs`'s sdk.d.ts pins, `worker/test/exclude-tools.pinned.test.mjs`) so a bump failure reads as a checklist. Every other row UNCHANGED, checked -- in particular `OQ-022` (nothing model-callable gains a parameter here) and `OQ-012` (operator-built images without the new token refuse only jobs that carry exclusions, which is the inclusion-list polarity that row already accepts). |
| 2026-09-09 | Issue #281. **`OQ-015` RATIFIED** -- Status moves from `ACCEPTED RISK -- wants explicit ratification` to `ACCEPTED RISK -- RATIFIED 2026-09-09`, on the `OQ-014` precedent end to end: the verdict's why is a new field (deciding down was the row's own offered alternative and lost on the record -- a shipped, bounded, documented arm is not deleted to settle a paperwork debt; the accretion evidence is #187 widening replicas onto Azure while the row asked), the existing bounds are named as the ratification's TERMS, and the `Needs` field is REPLACED by what would REOPEN it (an HMAC option shipping on Service Hooks; the author gate weakening on Azure; dedup leaving the body-carried id). The ratifying act is `requirements.md`'s Scope sentence, whose revision row of the same date records it, and the acceptance discipline is generalized by the Scope pin test: a new forge cannot ship without the sentence naming it. Every other row UNCHANGED, checked -- `OQ-013` in particular is untouched, and one attribution is stated precisely because the review caught it loose: the Azure two-call-lookup detail rides `OQ-015`'s OWN Related-risks bullet, not `OQ-013`'s body, whose 2026-07-31 "now true of three forges" amendment never reached its Position text -- a pre-existing gap this ratification neither widens nor quietly fixes. |
| 2026-09-09 | Issue #288. **NEW `OQ-034`**: the failure hook's exit code and delivery are conventions we cannot enforce -- OQ-027/OQ-030's residual at the third operator-command seam, with the at-most-once boundary stated and the reopen condition being any ask for delivery guarantees (the moment a convention becomes a transport). **`OQ-023` UNCHANGED, checked, and the boundary is the point**: #288 comments the POST-SPEND terminals only; the prepare-policy passthrough (`sha-gone`, the `.pi/` caps) stays silent exactly as that row ratified, because its own hazard -- a repo whose `.pi/` breaches a cap commenting on EVERY delivery -- wants the dedup the spend refusals have and this slice does not build. **`OQ-027`/`OQ-030` UNCHANGED, checked**: the new row is a sibling, not a replacement. |
| 2026-09-09 | Issue #289. **NEW `OQ-035`**: failedReason is a bounded string channel, not a classified one -- the panel's belt (control-byte strip, 120 cap) and the same-slice source fixes (branch.mjs de-payloaded to a type, prepare-local basenamed) hold the no-payload property by inventory plus bound, not by type; the close is #310's classifier generalized, deferred until a regression is actually caught. **`OQ-024` UNCHANGED, checked** (the insights page's surface is untouched). |
| 2026-09-14 | Issue #278, part 2: `doctor --live`. **`OQ-012` AMENDED**: a bullet recording that the argv-not-image bound can now be read back off a container of `PI_JOB_IMAGE` (`INT-LIVE-PROBE-CONTRACT`), and precisely what that is not -- a gate, a check of trigger-named images, a check of an image's contents, or a read of a remote venue; the detection paragraph gains a pointer to it. **Status UNCHANGED: ACCEPTED RISK**, checked: nothing here runs at job start or reaches a trigger-named image. |
| 2026-09-14 | Issue #341, part 1: the job image works under any non-root uid. **`OQ-012` AMENDED**: an `anyUid` bullet -- the image's USER stops being the whole story of who runs it on a daemon that enforces bind-mount ownership, so an operator-built image can now also silently lack the capability to run as the worker's uid; the detection is a label plus a verify arm, the `replicas` shape, and the status stays ACCEPTED RISK. **`OQ-004` UNCHANGED, checked**: no network surface moved. |
| 2026-09-14 | Issue #341, part 2. **NEW `OQ-036`** (ACCEPTED RISK, wants ratification): a job run as the worker's own uid has the worker's reach if it escapes. The row records that files it creates carry the worker's uid and group (setuid and setgid included), that the worker's `0600` files in a mounted folder become readable, that rootless daemons are refused (keep-id Podman included, since it reads like plain rootless), and that rootful Podman's default subscription mounts reach every job without an empty mounts.conf; plus the bounds (dedicated account, root worker refused, the gid rows, nothing trigger-settable moves the uid) and what would close it. **`OQ-012` UNCHANGED, checked**: its `anyUid` bullet from part 1 now has a reader, and the status stays. **`OQ-004` UNCHANGED, checked**: no network surface moved. |
| 2026-09-15 | Issue #344. **`OQ-012` AMENDED**, one sentence: the read-back now covers `ephemeral` and, with the egress policy armed, `jobToJobIsolation`, off short-lived containers rather than one. Its limits (not a gate, `PI_JOB_IMAGE` only, not the image's contents, not a remote venue) and the status are UNCHANGED, checked. |
| 2026-09-15 | Issue #345. **`OQ-036` AMENDED**, one sentence under its Podman subscription-mounts bullet: the risk is now observed (`runtimeAddsNoMounts` degrades `mountSet`, a floor refuses, `doctor --live` reads mountinfo) rather than only documented. Its status and every other bullet are UNCHANGED, checked. |
| 2026-09-21 | Issue #345, the Podman route. **NEW `OQ-037`** (OPEN): rootless Podman (closes with a native `podman` backend using keep-id, issue #354); SELinux enforcing, netavark's nftables driver and systemd health checks, which need a real host (issue #355); `podman machine` and Podman Desktop; OrbStack and Colima; and a rootful Podman with `userns = "auto"`, where the two possible outcomes cost a job differently. Each carries its close condition, and the entry states what bounds them meanwhile. |
| 2026-09-21 | Issue #337, item 1. **`OQ-007` AMENDED**, and it is that row's own stated property that constrained the naming: the sandbox reaper now sweeps a second kind of object, and its per-network outcomes are `reaped_sandbox_network` and `sandbox_network_not_reaped` rather than a third `*_reaper_skipped`. Only the sweep's FAULT keeps `sandbox_reaper_skipped`, because that name means this pass established nothing, which is what an operator greps for across boot and every tick, and a network left behind is a verdict from a pass that ran. **`OQ-016` UNCHANGED, checked**: the panel's suspend-and-hand-over pair is untouched, and nothing here runs while a shell is open. **Code evidence**: worker/src/sandbox-store.mjs -> makeSandboxReaper; worker/src/sandbox.mjs -> makeSandboxNetworkSweeper. |
| 2026-09-21 | Issue #337, items 2, 3 and 4. **NEW `OQ-038`** (WATCH): the panel resolves every sandbox setting from the environment pi was started in and cannot see the deployment's. The egress posture is now SAID on the line, which is what the issue asked for, and this row records the rest rather than letting one fixed instance imply the whole thing is answered: the retention window it reports, the idle timeout the shell gets, which directory of retained runs it can see, and `DOCKER_HOST`, which is the sharpest and did NOT get a line -- a Podman deployment points it at Podman's socket, so a panel reading it from its own process opens the sandbox on a DIFFERENT DAEMON than the worker's jobs ran on, and that fails as a missing image rather than visibly. Widening the deployment pointer is not the answer for the capability-shaped keys (`INT-DEPLOYMENT-POINTER-CONTRACT` and `POINTER_ENV_ALLOWLIST`: paths and URLs, never capability grants), while `PI_SANDBOX_DIR` is an ordinary path the allowlist could carry and the row says so rather than borrowing the capability argument for it, so the resolution named is a deployment-owned answer the panel can read without a grant. The launcher being hard-wired to the docker CLI belongs to `#354` and is named as out of scope rather than omitted. **`OQ-035` AMENDED**: its belt is no longer `failedReason`-only, and the reason it gave for leaving the record's own fields alone (a fixed enum written by the worker) is still true and is still why the wider scrub is belt-and-braces rather than a boundary. **`OQ-016` UNCHANGED, checked**: the suspend-and-hand-over pair is untouched; what changed is that a failed hand-over now stops before the redraw. **`OQ-025` UNCHANGED, checked**, and NOT cited for the pointer's policy, which it does not state: the doctrine quoted is `INT-DEPLOYMENT-POINTER-CONTRACT`'s and `deployment-pointer.mjs`'s own. **`INT-DEPLOYMENT-POINTER-CONTRACT` UNCHANGED, checked, and cited**: its allowlist is why three of the keys cannot reach the panel that way, and why the fourth could. |
| 2026-09-21 | Issue #336. **`OQ-037` UNCHANGED, checked**: rootless Podman is still refused, and nothing here changes what would close it. `INT-SESSION-STORE-CONTRACT` now states which transcript OWNERSHIP the store's lock, its staleness takeover and its reaper assume, and names the one file the worker does not own -- the per-job `/session/current.jsonl`, written by the job user inside the container and only ever READ host-side -- together with the fact that under rootless Podman without `--userns=keep-id` that assumption may not hold, that this has NOT been measured, and that the symptom would be a bounded, named promotion refusal rather than a corrupt store. **`OQ-031` UNCHANGED, checked, and now more reachable**: the takeover compares a filesystem mtime against a process clock, which is the second such comparison in the tree after `triggers-file.mjs`, and a shared `PI_SESSIONS_DIR` is exactly the two-hosts-one-tree shape that entry records. The skew analysis is carried across from the first rather than re-derived, both signs and all. **`OQ-014` UNCHANGED, checked**: nothing about who may be handed a transcript moves. |
| 2026-09-22 | Issue #367. **`OQ-038` AMENDED**, three rows, all of them measurements this round took rather than questions it opened. The two genuine pre-start refusals that exit **1** and are therefore silent (`-i -t` with no TTY -- BOTH flags, since either alone exits 0, which is the argv the sandbox passes -- and a `DOCKER_CONTEXT` that does not resolve, where the `DOCKER_HOST` spelling of the same mistake exits 125 and IS covered), with the reason widening the code table is NOT the answer and what would be: pre-launch refusals on the model `sandbox-cli.mjs` already uses for a missing TTY. The fixed 2.5 s pause a healthy shell buys when its last command was a typo, since `--entrypoint bash -i` makes `docker run` return bash's 127, which is the stated trade for not letting a real `exec bash failed` go silent. And the fourth manifest-only refusal, `decideSandboxJobUser`, which is deliberately not folded into `sandboxSyncRefusal`: measured across twelve platform strings, one malformed stamp refuses on every one of them EXCEPT darwin and win32, so folding it in would make the panel's `b` depend on the operator's own OS for an identical run. That is the whole argument: "it is async and asks the daemon" is true of the function and NOT of this refusal, which is reached with zero calls to the endpoint resolver, the facts reader and the image preflight. **`OQ-035` AMENDED**, not "unchanged": its text said the belt is what RUN_DETAIL applies, and the reach is now every pane that prints a record, framed and plain, through one `cellOf` in the panel and one `cell` in the plain renderers. #337 recorded the identical widening as an amendment and this row first called it unchanged, which is the same mistake one surface over. The reason it gives for leaving the record's own enum fields alone is untouched and still why this is belt-and-braces rather than a boundary. **`OQ-016` UNCHANGED, checked**: nothing in the suspend-and-hand-over pair moves. |
| 2026-09-22 | Issue #375. **`OQ-007` AMENDED** with one event name and one shape that MOVED between the two greps, and it is the naming rule from #337 applied rather than an exception to it: the session reaper now leaves an entry that is not a real directory and says `session_not_reaped {key, reason}`, a VERDICT from a look that succeeded, where `session_reaper_skipped` stays what it has been, the name for something a pass could not establish. Its sibling `sandbox_network_not_reaped` is the shape this follows. Worth the row on its own: a stray FILE in the store used to reach the per-entry catch as an ENOTDIR and appear under `session_reaper_skipped` on every pass, so this narrows that grep as well as widening the verdict one. **`OQ-037` UNCHANGED, checked**: rootless Podman is unaffected, since every file in a key directory is still worker-written. **Code evidence**: `worker/src/session-store.mjs` -> `reapSessions`. |
| 2026-09-23 | Issue #382. **`OQ-035` AMENDED**, in its Position bullet: the control-byte class is written ONCE, in `admin/src/panel.mjs`, and every renderer substitutes through it -- `scrubReason` included. The bullet said "stripped" where the operation is a SUBSTITUTION, which is the distinction the whole issue turns on: `clip` deletes and the record cells substitute, so a pane composing with `clip` clipped one column narrower than its twin for the same record. `clip` still deletes, deliberately and for a pinned reason (`LINE_INPUT_CURSOR`'s sentinels are in the same class), and `clipData` is the composition data paths use. What the belt is no longer asked to do alone: a GATE now runs over every finished pane line, so a field that reaches a pane without a belt is still substituted before it is printed. The validator question this could have been read as raising is settled in `DES-ONE-SHOT-DISARM-IN-THE-FILE` rather than here, because a refusal at that writer leaves a one-shot armed and costs a second paid run. |
| 2026-09-24 | Issue #402. **`OQ-035` AMENDED**, in the same Position bullet issue #382 corrected: the renderer's control-byte class is no longer C0 + DEL + C1. It draws its line at INTERPRETED against COMPOSING, so the bidi controls, the invisible break characters (U+200B, U+2060 and the word joiner range, U+FEFF, U+00AD, U+180E) and the line and paragraph separators are in it, while U+200D, U+200C and the variation selectors are deliberately out because they compose the character beside them. **The `failedReason` belt moves with it, and that is why this row exists**: `scrubReason` shares the class, exactly as #382 recorded, so widening the renderer widened this belt again. Nothing observable moves for the same reason as last time -- a `failedReason` is a worker throw's message decoded as UTF-8 and this project produces none carrying a bidi control -- but a contract that moves without a row is the gap this rule exists to close. **The validator is UNCHANGED, checked**: `triggers.mjs` still refuses on C0 + DEL, and widening it was rejected for the reason `DES-ONE-SHOT-DISARM-IN-THE-FILE` already records, that a refusal at that writer leaves a one-shot armed and costs a second paid run. **Code evidence**: admin/src/panel.mjs -> interpreted, mapInterpreted, scrubControls, hasControls; admin/test/control-bytes.test.mjs. |
| 2026-09-25 | Issue #355. **`OQ-037` AMENDED, narrowed not closed, status stays `OPEN`**: its SELinux, nftables and systemd bullet is MEASURED on a real Fedora 44 host (kernel 6.19.10, SELinux enforcing, container-selinux 2.247.0, systemd 259.5, cgroup v2, rootful Podman 5.8.1, netavark 1.17.2 on its nftables driver, aardvark-dns 1.17.0, crun 1.27, conmon 2.2.1, docker-cli 29.7.2 and compose 5.5.1 from Fedora, worker uid 1234). nftables and health checks under systemd hold with nothing changed (`doctor --live` read `egress` and `jobToJobIsolation` back; the compose proxy went `healthy` in about 35 s on its own transient timer). SELinux did NOT hold: every unlabelled bind source was denied, `:ro` or not, so every job on the supported route stopped at `/job` before spending and the compose proxy crash-looped on its own config; the argv changed (`:Z` on the worker's own per-job mounts, on Podman only; `:ro,z` on the compose config mounts) and an operator's folder or overlay gets doctor's `semanage fcontext` fix and a pre-spend runner refusal instead of a relabel. **What stays in the bullet** is Docker Engine with `selinux-enabled`, out of scope and unmeasured, with its own close condition. The entry's other bullets (rootless Podman and issue #354, `podman machine` and Podman Desktop, OrbStack and Colima, `userns = "auto"`) are **UNCHANGED, checked**, and **What bounds it meanwhile** gains the runner's `/workspace` read check. **`OQ-036` UNCHANGED, checked**: `:Z` changes a label on the worker's own per-job directories, not the uid a job runs as, so nothing that entry's residual rests on moves. |
| 2026-09-25 | Issue #354, part 2 (the `podman` venue). **`OQ-037` AMENDED, one bullet CLOSED, status stays `OPEN`**: its rootless Podman bullet is closed by the native `podman` venue, which passes `--userns=keep-id` with the worker's own `--user` on every job's argv, refuses a rootful or remote Podman, a root worker and a non-Linux host by name, and is read back by `.github/scripts/podman-conformance.mjs`, which runs the conformance harness against the real bundle and fails on any of the eight read-back properties it could not read. The bullet carries that run's result. Through the Docker API rootless Podman is still refused, for the reasons the bullet always gave. The other bullets (Docker Engine with `selinux-enabled`, `podman machine`, OrbStack and Colima, `userns = "auto"`) are untouched. **`OQ-036` AMENDED**: its rootless bullet now says rootless Podman is served by the native venue and runs as the worker's own uid there too, so everything the entry concedes applies unchanged; and "Neither is built" is kept with the reason the native venue is not the second closure it expected: keep-id maps the worker's OWN uid into the container, not a dedicated one. Status unchanged. |
| 2026-09-25 | Issue #427. **`OQ-004` AMENDED**, an update under the #202 refutation: that refutation measured the SDK and `fetch` without pi loaded, and loading the pinned pi's npm `undici` replaces the flag's dispatcher, so the original observation was right about the outcome for a third cause. The runner now restores the proxy itself, and the row's status is UNCHANGED, checked. |
| 2026-09-26 | Issue #429. **`OQ-038` AMENDED**, two bullets, status stays `WATCH`: the panel now also reads `PI_BACKENDS` and `PI_BACKEND_FLOOR` from its own environment (through `sandboxVenuePolicy`, the worker's own parsers), both capability-shaped and pointer-ineligible like `PI_EGRESS`, and the row records why that is SAFE without being informed: a panel without `PI_BACKENDS` sees `local` alone, so a `podman` run is neither offered nor launched under docker, and a malformed value refuses. The out-of-scope bullet is updated rather than deleted: the launcher is no longer docker-only, and a `podman` session reads no `DOCKER_HOST`. What would resolve the row is unchanged. **`OQ-037` UNCHANGED, checked**: nothing about the rootful and Docker API routes moves. **`OQ-036` UNCHANGED, checked**: a podman sandbox runs as the opening account, which is the worker's own, on the same footing as a job. |
| 2026-09-26 | Issue #429, review round 1. **CORRECTION** to the previous row's `OQ-036` clause: "a podman sandbox runs as the opening account, which is the worker's own" holds only for a run whose manifest carries a job-user stamp, which the sandbox compares with the opening account and refuses on a mismatch; a run with no stamp opens as whichever account runs the command. `OQ-036` itself stays UNCHANGED, checked: nothing it rests on moves. **`OQ-038` UNCHANGED, checked**, and the reason is now sharper than it was: the retention sweep no longer depends on the panel's or the CLI's `PI_BACKENDS` agreeing with the worker's, since it asks the runtime each retained run recorded. |
| 2026-09-27 | Issue #429, review round 2. **`OQ-038` UNCHANGED, checked**, with one note: the podman store is a third input the panel reads from its own process (the `podman` it runs uses the store its own HOME and XDG_DATA_HOME name), and it is SAFE for the same reason as the rest: a run that recorded its store refuses under another (`podman-store-mismatch`). **`OQ-007` UNCHANGED, checked**: every new hold is a `sandbox_reaper_skipped` line with a fixed reason token. |
| 2026-09-27 | Issue #446, folding its PR #457 gate rounds 1 to 3 into this one row. **`OQ-007` AMENDED**, one bullet, status stays RESOLVED: the sandbox sweep's tombstone added outcomes, and each is placed by the one-grep rule. `rename-failed`, `tombstone-stuck` (rate-limited to once a day per tombstone, because each pass retries it), `tombstone-pinned` (a tombstone holding a live pin, never deleted), `tombstone-foreign` (a young tombstone of another live process, also once a day), `opened-during-pass` and `runtime-unanswered` (the re-ask right before the rename) are holds, so they are `sandbox_reaper_skipped`; a removed leftover is a verdict, `reaped_sandbox` with reason `tombstone`; a pin seen through the tombstone keeps `manifest-changed`. Boot and every tick share them. **`OQ-038` AMENDED**, two places, status stays `WATCH`: `PI_SANDBOX_RETENTION_HOURS` still sets the window the panel reports, now as the earlier of it and the run's `retainUntil`, so a longer panel window no longer overstates what is left; and a new bullet records that the panel has no pin, so it neither offers nor opens a run past its window (nor one whose directory holds another id's run), pointing at the CLI's `--pin`, with the one case it cannot see (a worker window lowered below the panel's) held by the sweep's re-ask and otherwise reported after launch, and that the re-ask sees only the worker's runtime endpoint, so the panel and the worker must share one. **`OQ-014` UNCHANGED, checked**: no session-store path moved. **`OQ-008` UNCHANGED, checked**: the deadline is a field in a host file, not Redis-side state. |
| 2026-09-28 | Issue #471. **`OQ-038` AMENDED**, one bullet, status stays `WATCH`: the panel now reads the path and number keys this row named (`PI_SANDBOX_DIR`, `PI_SANDBOX_RETENTION_HOURS`, `PI_SANDBOX_IDLE_MINUTES`) and the rest of `resolvePaths`'s from the deployment's own `.env` where pi's environment does not set them, from the pointer's folder only (not a cwd carrying init's scaffold, which a repository can commit, gate round 1) and only from a file this account owns and nobody else can write, which closes the run-history-beside-own-sandbox-dir defect for a deployment whose `.env` names its sandbox directory. The five capability-shaped keys stay the panel's own on purpose. The other questions UNCHANGED, checked. |
| 2026-09-30 | Issue #509, the pi 0.80.7 -> 0.99.1 bump. **`OQ-005` CLOSED**: the modelRuntime migration landed at the 0.99.1 pin and the runner uses it; the Action on bump was carried out against the tarball (the option set, `excludeTools` as `string[]`, eight built-in tools, unknown exclusion names still ignored silently); the rest of the row is kept as the record. **`OQ-010` AMENDED**, one parenthetical, status stays CLOSED: its pointer to the meter's choke point now names ModelRuntime.prototype. **`OQ-018` AMENDED**, status stays `ACCEPTED RISK`: pi 0.99.1's `builtin:<name>` entries in the `extensions` list are dropped by the mirror before any verdict, pinned by two new needles; the file grammar did not move. |
| 2026-10-02 | Issue #501, parts 3 and 4. **`OQ-010` AMENDED**, in "Why it mattered": "the only $ ceiling today is provider-side" is no longer true. A paragraph names the three dollar ceilings now in place (the provider's, the per-job cost cap the runner enforces before each call, and the deployment dollar windows reserved before the container and settled after it) and says why a dollar ceiling can be check-before where a token cap could not: the per-job cap is judged against a bound of the next call, so the reservation is a true bound. The lagging-control constraint is UNCHANGED, checked: it describes the token caps, which did not change. Status and answer UNCHANGED. |
| 2026-10-03 | Issue #545. **`OQ-003` AMENDED**: the adversarial half of the forged exit line is closed on an image declaring `exitAuth` by a line the agent cannot sign (a per-run key on stdin, an exec-only runner node, a worker that reads only verified lines), measured on Docker Desktop, rootful Docker and rootless Podman 4.9 and 5.8. It stays open on an image without `exitAuth` and for code inside the runner process. Status UNCHANGED: the row's own question (whether the prefix survives compaction) is not answered by this. |
| 2026-10-03 | Issue #501, part 7. **`OQ-010` AMENDED**, its final wording, in "Why it mattered": the dollar ceilings are four and all in place (the per-job cap with its long-context tier and `longContext` floor, the deployment windows, the scoped and per-model windows, and the provider's own limit), the operator surfaces and `docs/costs.md` are named, and spend outside the meter (`OQ-011`) is said to stay outside every ceiling. Written as prose rather than a numbered list, which rendered with the following paragraph run into its last item, and "a true bound" became "bounds what the runner meters" (PR #550's review); the long-context tier is named by its two apis. The lagging-control constraint is UNCHANGED, checked: it describes the token caps. Status and answer UNCHANGED. **`OQ-011` UNCHANGED, checked**: a `pi` subprocess is still unmetered (issue #500), now also listed in `docs/costs.md`. |
| 2026-10-03 | Issue #500, part 1 (measurements and pins, no behaviour change). **`OQ-011` CORRECTED in three sentences, each refuted by a measurement, and AMENDED with what was measured.** The stock subagent example does not spawn `pi` in a job: it spawns `runner-node run-job.mjs`, a second runner that re-runs the whole job prompt (M1). "No in-process hook can close it, in any language" is true of the runner's process and false of the child's: a `NODE_OPTIONS` preload runs in every Node child, and an extension spliced in front of a pi CLI child's arguments loads first and reaches that child's own `ModelRuntime` (M3). The child sampler's counts were never logged. The row also records what the design still has to answer: pi-subagents 0.73.1's background child is not a pi CLI at all but a detached Node runner using pi's SDK in process (M2), so a route that recognises only the CLI and the runner would neither meter nor detect it. Decided here and nowhere else yet: the detector's grace is 10 s from the preload's `starting` write to the child meter's install at factory time, because a `pi -p` child with an open stdin waits before `session_start` without spending (M5); and no `-ne` (M6). The re-decision of the row itself lands with the rest of #500. **`REQ-TOKEN-ACCOUNTING-AND-CAPS` UNCHANGED, checked**: its compaction sentence (`otherTotal`, a fresh session id per summary call) is now pinned by a behavioural test and by source needles at the pin. |
| 2026-10-03 | Issue #500, part 1, after review. **`OQ-011` AMENDED, its measurement notes narrowed to the evidence.** M3 and M4 now name the two rpc entry points (`./rpc-entry` and `dist/rpc-entry.js`, title `pi-rpc`) that the preload and the detector must also cover, and the guard a preload needs because `module.registerHooks` is absent before Node 22.15. M4 says the cmdline after `setupCli` is `pi` padded with NUL bytes. M7 says three subcommands were run and five read from the code. M3 says which CLI variants each run covered. No decision moves. |
| 2026-10-03 | Issue #500, part 1, second review. **`OQ-011` AMENDED, wording only**: M4 says the `pi-rpc` title is read from the code and seen on macOS, not yet read from a Linux `/proc`; the corrected and measured paragraphs are rewrapped. No fact or decision moves. |
| 2026-10-03 | Issue #500, part D. **`OQ-011` AMENDED**, one note under M1: the nested runner no longer re-runs the job. It runs as the pi CLI, metered into the job runner's ledger directory, and exits 2 when that directory is missing. Status stays ACCEPTED RISK until the rest of #500 re-decides the row. |
| 2026-10-03 | Issue #500, part E. **`OQ-011` CORRECTED**, its What detection ships today bullet: the diagnostic sampler it described is replaced by the runner's children hook, which folds child ledgers and, on Linux, counts a pi child with no ledger as unmetered and stops a job under any policy, so "can never fail a job" no longer holds. Status UNCHANGED; the row is re-decided in part F. |
| 2026-10-03 | Issue #500, part F (closes #500). **`OQ-011` RE-DECIDED: RESOLVED** for the cooperative path, with the residual kept as an accepted risk that wants ratification. New Status and Decision bullets (the preload, the child meter, the ledgers, the parent's fold and stops, the `/proc` detector, the nested runner, and the worker and panel of part F); a What stays an accepted risk bullet (a child that hides from both, a renamed copy of pi, a non-pi client, a direct API call, a forged small ledger, overshoot by a tick of headroom, no detector off Linux, the overlay `models.json` for children, #503); the risk-not-constraint bullet narrowed to the runner's own process; What would close it becomes What would close the rest; the graduation bullet's sampler sentence marked superseded; What bounds it, Related risk and Needs rewritten for the residual. The heading keeps its wording so links to it still work. The measurements M1 to M10 and the earlier corrections are UNCHANGED, checked, apart from their header sentence, which now points at the decision. |
| 2026-10-03 | Issue #500, part F, PR #570's review. **`OQ-011` AMENDED**, its What stays an accepted risk bullet, worded as the DES residuals are: a pi CLI child whose spawner scrubs the environment and leaves no marker in its command line, a library-mode child whose spawner clears `NODE_OPTIONS` (clearing that alone hides it), and a meterless child that ends before either `starting` grace and before teardown. **`OQ-012` AMENDED, wording only**: its comparison to `OQ-011`'s child-process sampler (gone with issue #500) is marked as such, and its related-risk note says a `pi` subprocess is metered since issue #500 with a residual. |
| 2026-10-05 | Issue #587 (pi 1.0.3). **`OQ-005` AMENDED** (still CLOSED): re-checked against the 1.0.3 tarball (option set, `excludeTools`, the eight tools, the silent ignore, and a resumed transcript's pending tools filtered by the exclusion); the checklist gains the sibling-package overrides and lockfile check, the lookup by identity instead of a nested path, the content hashes that replace version literals, and the two new needles (sampling fields, Azure deployment callers). **`OQ-018` AMENDED**: the host-pi canary is its own job, `host-pi mirrors survive latest pi (canary)`, not part of the admin canary's, and it is not required; re-checked at 1.0.3, every needle holds. Still ACCEPTED RISK. |
| 2026-10-05 | Issue #587 (every new pi release as a draft pull request). **`OQ-005`**: the Action on bump is now the review checklist in the body of every pull request the pi bump workflow opens. Status UNCHANGED (closed). |
| 2026-10-06 | Issue #587, the pi 1.0.4 bump (pull request #594). **`OQ-011` AMENDED** in M6: pi 1.0.4's `--no-mcp` drops only `builtin:mcp` from what a child loads, so every `-e` path, the meter's included, stays. Re-checked in the 1.0.4 tarball and run against the bundle. The row's decision (no `-ne`) is UNCHANGED, checked. |
| 2026-10-06 | Issue #587, the pi 1.0.4 bump (pull request #594). **`OQ-005` AMENDED** (still CLOSED): re-checked against the 1.0.4 tarball. The option set is unchanged and `excludeTools` is still `string[]`, but its entries are now exact names or `*` patterns. An unknown exact name still matches nothing, silently, so the membership validation stands, and it refuses a pattern as an unknown name. `tools` now keeps MCP tools unless an entry starts with `mcp__`; the runner passes no `tools` and a job loads no built-in extension, so nothing in a job moves. |
| 2026-10-06 | Issue #596, phase 0 (measure). **`OQ-002` AMENDED, not closed**: the RAM footprint per job is now measured on every run (`resources.memPeak` in the run record, from the container's own `memory.peak`, readable on all five venues the lab measured), so the row's answer will come from recorded peaks rather than the 1.5 to 2.5 GB estimate; it stays open until a representative set of real runs has recorded them. A job killed for memory is now recorded `oom-killed` and not retried. **`OQ-012` UNCHANGED, checked**: image conformance gains no capability token (the supervisor is a property of this repo's runner, checked by the image job, not of the portable checklist). |
| 2026-10-06 | Issue #596, phase 0, the executing review. **`OQ-002` AMENDED (wording)**: the measured keys name `swapPeak` (`memory.swap.peak`), which the record now carries because `memPeak` does not count swap. Still open. |
| 2026-10-08 | The pi 1.1.0 bump (pull request #604). **`OQ-005` AMENDED** (still CLOSED): re-checked against the 1.1.0 tarball. `excludeTools` is still `string[]` and `allToolNames` is still the eight. `tools` now takes a list of only `+name` and `-name` entries as changes to the default selection; the runner never passes `tools`, so no job sees it. |
| 2026-10-08 | Issue #599, phase 1 (capacity records). **NEW `OQ-039`**, what the capacity report cannot see: a retry overwrites its earlier attempt's record, so that slot time reads as idle; an unnamed or offline worker's history is not shared (a live one is named and counted as missing, one that is not live is absent); `resources` is produced by the job and only advisory; a machine busy with other work reads as idle, and a job running now is not counted until it ends. |
| 2026-10-08 | Issue #599, phase 1, corrections. **`OQ-039` AMENDED**: a new residual, a writer from before the fleet horizon trims the shared run index without recording it; the retry residual now says the report counts retried runs and adds no wait for them. |
| 2026-10-08 | Issue #599, phase 1, second corrections. **`OQ-039` AMENDED**: the retry residual narrows (a retry now carries its earlier attempts' slot intervals; only an attempt whose record could not be read, or beyond the 4 kept, is lost), and a new residual names a stalled pickup's slot time, which no record holds and the report counts and says. |
| 2026-10-08 | Issue #599, phase 1, last correction. **`OQ-039` AMENDED**: a stall of a later attempt is a named residual. `stalledCounter` never resets, so only a stall of the first attempt is counted as `stalledRepick`; a later attempt that stalled wrote no record, its slot time is counted nowhere, and the run that follows reads as an ordinary retry. |
| 2026-10-08 | Issue #599, phase 2. **`OQ-039` AMENDED**: "a job running now is not in the history until it ends" is gone, since the host rows now list running jobs; in its place, a running job is counted only as far as its row vouches for it (to now on a fresh row, to its last beat on one older than 30 s, not at all when its row does not list it or its host's history is not shared, counted in `liveNotCounted`), and an orphaned container's time after its failed stop is in no record and reads as idle, though it is named (`orphans`). The Position no longer counts its items (it said four and listed six). |
| 2026-10-09 | Issue #599, the run mirror's start. **`OQ-039` AMENDED**: residuals of `runs:since`, the first three reachable only beside a worker from before it or by a hand on the keys: a run that ended before a loss and whose older writer's mirror write landed just after it reads as idle from its end to the loss; a start lost on its own beside a slow older run; a retry of exactly the vouching job id that an older writer mirrors into an index it recreated, which makes the stale start trusted again; and a failed mirror write, which is never retried and reads as idle to a peer. |
| 2026-10-12 | No issue: MCP in a job's pi children. **`OQ-011` AMENDED** (M6): every pi CLI child gets `--no-mcp` beside its injected meter, since a child otherwise connects the MCP servers named by its agent dir's `mcp.json` and, when it trusts the project, the repo's `.pi/mcp.json`. The flag turns off pi's built-in MCP only; the residuals are a `pi mcp` subcommand, pi's MCP extension loaded as an ordinary extension, a process that imports pi's `main`, and a child the preload does not reach. |
| 2026-10-12 | No issue: the forge's own MCP server. **NEW `OQ-040`** (`WATCH`): `forge` in `run.mcp` is github and gitlab only until a Forgejo or Azure DevOps forge MCP server is read, pinned and wrapped the same way. |
| 2026-10-12 | Issue #622. **NEW `OQ-041`** (`WATCH`): jobs stay on `pi-coding-agent`; a durable harness for jobs is reopened by a published coding agent that depends on pi-durable, by pi-durable leaving experimental with a minor release free of breaking changes, or by recorded spend lost to infrastructure deaths mid-run. |
| 2026-10-12 | Issue #625. **NEW `OQ-042`** (`ACCEPTED RISK`): the parked label can be set by a member who is not an admitted comment author; it routes, it never decides, and the author gate and the worker's sidecar check still run. |
| 2026-10-13 | The pi 1.2.0 bump (pull request #633). **`OQ-005` AMENDED** (still CLOSED): re-checked against the 1.2.0 tarball; the session options, `allToolNames` and the exclusion matcher are byte-identical to 1.1.0's. |
| 2026-10-14 | No issue: found in a live lab (Forgejo 14.0.5, pi-dispatch 4.3.0). **NEW `OQ-043`** (`ACCEPTED RISK`): the Forgejo harness account must be a repository admin for the author gate's lookup to answer (a `write` collaborator's token gets 403), and on an admin account the `write:repository` token every forgejo job carries reaches the repository's settings and branch protection. Closed by a separate read-only lookup token for the receiver, not built. **`OQ-013` UNCHANGED, checked**: it is GitLab's gate and its lookup; the Forgejo lookup's loud 503 posture is the same and unchanged. |
| 2026-10-14 | No issue: the lab's Forgejo follow-up. **`OQ-043` AMENDED, still `ACCEPTED RISK` and now mitigated**: the receiver's own `FORGEJO_PERMISSION_TOKEN` (a `read:repository` token of an admin account, kept out of every job) answers the author gate, so the job's token stays a `write` collaborator's. The source evidence that a read scope suffices and that the admin check is against the token's user is cited in the row. The residual is the fallback to `FORGEJO_TOKEN` when the variable is unset. **`OQ-013` UNCHANGED, checked.** |
| 2026-10-14 | No issue. **`OQ-043` UNCHANGED, checked**, and the check found a second admin dependency it had not named: the Forgejo host's branch protection check listed `/branch_protections`, an admin route, so a `write` collaborator's job token failed every job with 403. That check now reads the branch object's `protected` (`REQ-BRANCH-PROTECTION-PRECONDITION`), and nothing a job does needs an admin's token any more; the lookup fallback stays the only residual. |
| 2026-10-14 | Issue #640. **NEW `OQ-044`** (`OPEN`, handed to #643): where the console shows a run's transcript, given that `.log` files and session transcripts stay on the host that ran the job; #640 fixes only that run text reaches a page for the operator role alone, always escaped, never in a list. UNCHANGED, checked: `CONST-ISOLATION-CONTAINER-PER-JOB`, `CONST-BUDGET-BEFORE-TOKENS`, `REQ-INSIGHTS-HTML-EXPORT`, and `constitution.md` (no port clause, checked). |
| 2026-10-14 | Issue #641, the console's screens. **`OQ-044` AMENDED, still `OPEN`, still #643's**: #641's run detail shows the record (from this host's file or the mirror, saying which) and no transcript or `.log` for any run, so nothing in it decides where transcripts are shown; the one free text the screens show is BullMQ's `failedReason`, to the operator only and in a detail view only (`REQ-CONSOLE-SECURITY` (l)). **`OQ-035` UNCHANGED, checked**: `failedReason` is still a bounded channel, not a classified one; the console shows it through the same belt, to the operator only, which narrows who reads it and changes nothing about what it may hold. |
| 2026-10-16 | Issue #643, live run transcripts. **`OQ-044` RESOLVED: ship.** A running job's transcript (not the raw log, not the thinking) is published by the worker to one Valkey stream per job, redacted of the job's own secrets and known token shapes, capped at 2,000 entries, removed 24 h after the run ends (7 days at most while live), readable on the console by the operator role only and by the `/dispatch` panel; `PI_LIVE_TRANSCRIPTS=0` turns it off. The PII placement is stated in `SECURITY.md`: Valkey already held issue text in BullMQ job data for 31 days, and the transcript adds tool output, redacted, for 24 h. **`OQ-014` UNCHANGED, checked**: what a resumed job is handed is still one key's canonical transcript; the live file of a non-resume job is empty, per job, and never promoted. **`OQ-035` UNCHANGED, checked**: `failedReason` is untouched, and the transcript is a separate channel with its own redaction. |
| 2026-10-16 | Issue #644, run progress. **`OQ-044` UNCHANGED, checked**: progress opens no new place where transcript text is shown; its phase names and notes, which are model text, follow the answer `OQ-044` gave the transcript (redacted, in Valkey for at most 24 h after the run, 7 days while live, to the console's operator role alone), and the forge status comment carries none of them. **`OQ-035` UNCHANGED, checked**: `failedReason` is untouched. No new question is opened. |
| 2026-10-17 | Issue #645, part 2: durable runs. **`OQ-041` AMENDED, still `WATCH`**: its third trigger (spend lost to runs that died mid-run on infrastructure and were paid for again) is now measurable from the records: a recovery's `recovered` and `recoveryOf`, the lost attempt's `recovery-enqueued`; and the in-container durability its Position called cheap to give up is answered at the worker's layer. **NEW `OQ-045`, `OPEN`**: durable runs across hosts (the store is host-local, the recovery is routed to the checkpoint host and refuses a checkpoint from another host, so a shared `PI_SESSIONS_DIR` does not help today), local folders (not armed, `recoverSkipped: "local"`), and the forge mirror (part 3). **`OQ-014` UNCHANGED, checked**: a checkpoint is never handed to a later run, so the resume population is unchanged. **`OQ-044` UNCHANGED, checked**: no new place shows transcript text; a recovery continues its run's stream. |
| 2026-10-17 | Issue #645, part 2, review round 1. **`OQ-045` CORRECTED**: a lost host's runs end after six hours only once it is gone from the host registry (up to seven days while it still beats or its queue is paused), and doctor now warns on `run.recover` on a fleet worker with no `PI_WORKER_NAME`. |
| 2026-10-17 | Issue #645, closing. **`OQ-045` AMENDED**: the forge mirror of the workspace (planned as part 3) is DECLINED: it could carry the tree only, a recovery needs the transcript and the tree from the same store, and it would publish the tree to readers of the repository; cross-host recovery, if it comes, comes from a shared checkpoint store. Its trigger and need for the mirror are removed. |
| 2026-10-18 | Insights move to the console. **`OQ-024` CLOSED** (moot by design): the static insights export is retired and `/dispatch insights` prints the console's URL and spawns no browser, so the spawn this question watched is gone; the question as it stood is kept below the closing note, and what would reopen it is named (a command that spawns a browser for the insights page again). The shared opener and `setup github`'s use of it are outside this question. UNCHANGED, checked: `OQ-016` (the sandbox handover, its precedent), `OQ-002` (the what-if's seeded band keeps its label on the console), `OQ-044`. |
| 2026-10-18 | Issue #647, part 1: terminal chat. **NEW `OQ-046`**: the fork of a finished run's stored session sends an unredacted transcript to the operator's own provider. Decided: the y/N prompt naming the bytes, the unredacted state and the provider, `--no-tools` unless `--tools`, and host-local only (no console route serves the stored transcript). Open: redacting the snapshot (only token shapes are available days later, and a partial redaction may read as a guarantee). **`OQ-044` UNCHANGED, checked**: the live stream's placement is unchanged; the terminal reads it through the console as the run page does. Review round 1, folded in before merge: **`OQ-046` AMENDED**, Decided: the consent names the provider and model pi will actually use (`forkModelOf`: both of pi's defaults passed as `--provider` and `--model`, else the run's own model with pi's fallback), the copy is removed on a no, on a signal at the question and once pi exits while pi's own fork stays the operator's, and no `PI_CONSOLE_*` variable reaches pi; Open is unchanged. **Code evidence**: worker/src/chat-fork.mjs -> forkModelOf, childEnv, runFork. |
| 2026-10-18 | Issue #680: a venue's own egress layer, which may terminate TLS and hold the job's credentials, is admitted by the new `CONST-VENUE-EGRESS-LAYER` (the planned `credentialCustody: container \| layer` declaration, #683; a per-job policy document the worker generates and reads back; a layer on a host this deployment owns; a job never started against a layer that cannot serve it, a gateway-wide global policy included). The first such venue is the planned `openshell` (`DES-OPENSHELL-VENUE`, NVIDIA OpenShell v0.1.4). Nothing ships: the backend is #683, the policy layer #684, stdio steering and bind mode #686. **`OQ-047` NEW**, `ACCEPTED RISK`, wants explicit ratification: the residuals of that layer, which are the compromise story the old rejection asked for (a compromised supervisor holds every credential the job would have held and sees provider and forge plaintext in a vendor process, bounded by `CONST-TOKEN-SCOPED-PER-JOB` and the provider spend limit, not by trusting vendor code), binary-path rules drifting silently when an image moves node or git (the image declaring its binary paths is #683, the rule generation from that declaration #684), the exit key of every attempt passing through OpenShell's exec relay (CLI, gateway, supervisor container), a vendor trust step issue #545's property rests on there, Experimental OpenShell interfaces changing in a patch release, a gateway-wide global policy, the Landlock ABI 3 floor (Linux 6.2 and later, ruling out RHEL 8 and 9), and bind mode outside the filesystem policy; its refusals split as `DES-OPENSHELL-VENUE` does (the version floor at doctor and boot; Landlock, the global policy and the gateway's locality also per job, before spend). **`OQ-011` AMENDED**, still RESOLVED for the cooperative path: the mechanism its "What would close the rest" names is admitted on a layer venue, where the key never enters the container; the accounting half stays open, with a concrete route (per-sandbox accounting of provider traffic in the supervisor, a follow-up, not promised); the residual still wants ratification; Docker and Podman unchanged. **`OQ-028` AMENDED**, still `ACCEPTED RISK` for Docker and Podman: it closes on a layer venue once #684 ships (placeholders in the container, the real values never in its argv or environment). **`OQ-012` AMENDED**, still `ACCEPTED RISK`: a vendor runtime builds the box itself, which is exactly the #227 paragraph's case, so its words are `DES-CONTAINER-BACKEND-REGISTRY`'s #680 list, its isolation words `asserted`; it is on an engine this host drives because the worker refuses a gateway endpoint that is not loopback or a Unix socket on this host. **`OQ-004` UNCHANGED, checked**: its warning that the secrets-injecting proxy and the allowlist proxy "must not be conflated" is honoured; the new entry is the secrets proxy, and the allowlist proxy stays squid on Docker and Podman. |
| 2026-10-19 | Issue #683, part 2: the `openshell` backend, built and not yet blessable. **`OQ-047` AMENDED**: a "Measured in #683" bullet: the global-policy check reads the CLI's one non-JSON answer, so a rewording upstream fails safe (retried, never run); the Landlock floor is read per job from `/sys/kernel/security/lsm` on Linux and cannot be on a non-Linux host, where the create fails closed (Docker Desktop's LinuxKit kernel has no Landlock, measured); until #684 the credentials travel as the exec's `--env`, which is why the venue is refused by name in `PI_BACKENDS`. Status, the residuals and the close conditions UNCHANGED, checked. **`OQ-012` UNCHANGED, checked**: the image's labels are read on the gateway's own engine and the run is pinned to that image's ID, which narrows nothing the row says about an operator-built image's contents. |
| 2026-10-19 | Issue #684, part 1: the openshell venue's per-job network policy. **`OQ-047` AMENDED**: a "Measured in #684 part 1" bullet: rule binaries match ancestors, every job process descends from the runner's node, so the binaries narrow nothing beyond the host list and a moved binary cannot silently cut a job off; the layer's gains over squid are request reading and the own-repository push rule. Status and the other residuals UNCHANGED, checked. |
| 2026-10-19 | Issue #684, part 2: credential providers, git push, and the `openshell` venue blessed. **`OQ-028` AMENDED**: CLOSED on `openshell` (every secret into a per-job provider through the CLI child's own environment, no secret on any argv or in any file, placeholders in the sandbox, no provider and no fallback to `--env` for a job with no rule; the CLI child's `/proc/<pid>/environ` for the seconds of `provider create`, the worker's own uid, named), ACCEPTED RISK for Docker and Podman UNCHANGED. **`OQ-047` AMENDED**: Status notes it ships with the blessing; NEW "Measured in #684 part 2" bullet (the endpointless profile, `credential_binding`, placeholders resolved only toward admitted hosts in headers and git Basic auth, the read-back's provider rule, `--credential` reading the CLI's environment, the bounded provider delete and the sweep; a NEW stated residual, rotation not reaching a running job); the "Until #684" sentence SUPERSEDED; Related's `OQ-028` note. The other residuals and the close conditions UNCHANGED, checked. **`OQ-011` AMENDED**: the custody half ships on `openshell`; the accounting half stays OPEN and the status RESOLVED for the cooperative path. **UNCHANGED, checked**: `OQ-012` (the image is still read on the gateway's own engine and pinned by ID), `OQ-004` (the allowlist proxy is still squid on Docker and Podman). |
| 2026-10-19 | Issue #686, part 1: the live transcript on the `openshell` venue, over the exec's stderr. **`OQ-047` AMENDED**: an "Added in #686 part 1" bullet: the exit key's pass through OpenShell's exec relay now also authenticates the transcript records (no new trust step, one more output it reaches), and a NEW stated residual, a record above PIPE_BUF broken by another process's write to the pipe (refused, counted, shown as `skipped`). The other residuals and the close conditions UNCHANGED, checked. |
| 2026-10-19 | Issue #686, part 2: steering on the `openshell` venue over the exec's stdin. **`OQ-047` AMENDED**: an "Added in #686 part 2" bullet: the frames pass OpenShell's exec relay under the same exit key (a relay holding the key could plant a message, as it could already forge the exit line and the transcript; it reads the framed text in transit), no new trust step; the 4 MiB stdin limit is the vendor's, measured at the pin, and a lower one in a later release would fail a run's exec past it. The other residuals and every other question UNCHANGED, checked. |
| 2026-10-19 | Issue #686, part 3: bind mode, the `openshell-bind` venue. **`OQ-047` AMENDED**: a dated "Added in #686 part 3" bullet: the bind residual is real and measured (upstream's warning quoted; what holds is the worker's read-only binds and the policy entries, each measured), and NEW residuals: `--driver-config-json` is experimental upstream; the gateway's bind settings are learned from a probe create (the check order measured) whose admitting answer leaves a sandbox in phase `Error` (measured), deleted on every answer and by the boot reaper after a crash; a gateway reconfigured within the probe's cache costs one infrastructure retry, then refused before spend. A worker uid other than 1001 is measured to work; the Podman driver is refused for bind mode. The other residuals UNCHANGED, checked. **Review round 1 (#714)**: UNCHANGED, checked: the residuals stand; a sandbox that outlives its exec is now ended before its tree is read (60 s at most, then infrastructure), so that is no residual. **Review round 2 (#714)**: UNCHANGED, checked: the lingering-sandbox path is now a named result or a retry by exit, with no exit checkpoint; the session tail's final read now follows the settle, so no residual remains there. |
| 2026-10-19 | Issue #704, the routing fixes found while researching it. **`OQ-032` AMENDED** (it stays CLOSED): a job with `run.secrets` and no `run.secretsProfile` now needs `s:default`, by `secretsArmed`'s rule, and a host advertises each overlay-declared profile it would resolve (resolver realpath an executable inside `PI_SECRET_RESOLVER_ROOTS`, read each beat) and no secret profile while one name is declared in both env and the overlay. The rule routes only to a host that advertises every need, but an older worker serving `default` from its overlay does not advertise it, so a job that also needs a profile only that host declares loses its route on a mixed fleet: the workers upgrade before the receiver and the console. Such jobs are now routed, so the stopped-host residual covers them too. **`OQ-031` UNCHANGED, checked**: folder identity is untouched. **`OQ-008` UNCHANGED, checked**: `caps` stays a per-beat self-description, and deleting the `host:*` keyspace still sends every delivery to the shared queue. **Code evidence**: worker/src/capabilities.mjs -> jobNeeds, IMPLICIT_SECRET_PROFILE; worker/src/secret-profiles.mjs -> servableSecretProfiles; worker/src/start.mjs -> the registry `caps` thunk. |
| 2026-10-19 | Issue #704, part 2: project secret bundles. **`OQ-028` AMENDED** (status stays ACCEPTED RISK for Docker and Podman): a bundled job's host argv carries up to 64 more `-e NAME=VALUE` elements, whatever the manager holds at the job's start; the mechanism and its bounds are unchanged, the quantity is not, and the docs say so; on the openshell venues the closure holds, since bundle values take the `run.secrets` path there. **`OQ-032` UNCHANGED, checked** (it stays CLOSED): a bundle is deliberately not routed, because the need depends on the job's project, which only the worker resolves; the worker's pre-spend `secret-bundle-profile-unknown` refusal is the backstop, and doctor fails on a host that lacks a bound profile. **`OQ-027` UNCHANGED, checked**: a bundle resolver's exit code is the same convention, and the recipes say what each must exit. **`OQ-047` UNCHANGED, checked**: no shared provider is introduced; the openshell bundle endpoints are #704 part 3. |
| 2026-10-20 | Issue #704, part 3: project secret bundles on both OpenShell venues. **`OQ-028` AMENDED twice in this PR** (review round 1 closed it again on the OpenShell venues: plain values moved off the exec, whose env the gateway logs, into a job-directory file a `bundleEnvFile` runner reads), its part 2 bullet's "the bundle's values take the `run.secrets` path" CORRECTED: it RE-OPENS on `openshell` and `openshell-bind` for a bundle's plain variables only, which reach the sandbox as `sandbox exec --env NAME=VALUE` on the CLI's argv; measured at the pin (v0.1.4) that the exec takes `KEY=VALUE` only, with no bare form and no env file (the bare form is `provider create --credential KEY`'s), and that the gateway refuses an exec value with a line break or over 32 KiB (turned into a pre-spend refusal); what would close it named. Status: closed there for every credential the provider path carries, ACCEPTED RISK for plain bundle variables; Docker and Podman UNCHANGED. **`OQ-047` AMENDED**, a dated "Added in #704 part 3" bullet: the supervisor holds up to 64 more values (per-job providers, one per bundle host), the kind of the custody residual unchanged and no provider shared, so its widening condition is not reached; NEW residual, one provider per endpoint at the pin, so another credential sent to a bundle host is refused 403 by the supervisor; the other residuals UNCHANGED, checked. **NEW `OQ-048`**: a manager through OpenShell itself, OPEN and not built: an operator-owned provider attached per job (collides with `OQ-047` and with 1Password's per-connection approval and TTL) or the gateway's external credential driver (proto/credential_driver.proto, one per gateway, handed values at `provider create`, so a read-only manager needs a driver that keeps per-job values or a handle-based create the 0.1.4 CLI lacks); the resolver seam already covers the read-only service account; nothing 1Password-specific in the repository, by decision. |
| 2026-10-21 (#708) | Issue #708. **`OQ-024` REOPENED and CLOSED again**: `/dispatch console` opens a console page (the insights page among them) through the shared opener, which met the reopening condition; it is closed again by the local-session rule (no SSH variable; macOS, Windows or a display; a TCP listener at a concrete address; not with `--no-open`; not for a console found stopped), the URL printed every time, and the Windows `&` defect found by reading fixed and pinned by argv (`rundll32 url.dll,FileProtocolHandler`). What would reopen it is named. UNCHANGED, checked: `OQ-016`. |
| 2026-10-22 (#730) | Issue #730: OpenShell's connect broker reads the caller's memory, which a non-dumpable runner refuses, so the venue needs a readable runner. **`OQ-047` AMENDED**: a dated bullet that on both OpenShell venues the key holders run readable (`observableRunner`), the exit-line key then kept by the sandbox's workload seccomp and by Yama (the worker refusing below `ptrace_scope` 1), and measured: a tool reads a dumpable ancestor's environ (placeholders only) and, through the supervisor's fd-0 steer-frame pipe, can drop/delay/break a steered job's frames but never forge one nor read the key. **`OQ-049` NEW, OPEN**: an upstream ask for an OpenShell broker that can observe a non-dumpable workload (reading the `sockaddr` from the notification, or a broker-only `CAP_SYS_PTRACE`), which would let the exec-only runner return to the OpenShell venues and the `ptrace_scope` refusal be dropped; what it costs while open is `OQ-047`'s. **UNCHANGED, checked**: `OQ-048` (a manager through OpenShell itself is untouched). |
| 2026-10-22 (#730, review round 1) | **`OQ-047` AMENDED**: the readable OpenShell runner's key is kept by THREE properties, not two: the sandbox's seccomp, Yama at EXACTLY 1 (0/unreadable `-unprotected`, 2/3 `-too-strict`), and `ulimit -c 0` suppressing core dumps (a `kill -ABRT` route that does not go through Yama); and a tool may reopen a holder's fd 0, 1 and 2 to break or garble but never forge a signed line. **`OQ-049` UNCHANGED, checked**: the upstream ask is unchanged. |
| 2026-10-22 (#730, review round 2) | **`OQ-047` CORRECTED**, wording only: `prlimit64` on another pid is already refused by OpenShell's seccomp, a file `core_pattern` writes nothing and a pipe one goes to a host-root handler outside the sandbox. **`OQ-049` CORRECTED**: its cost line says the venue is refused unless Yama is exactly 1. |
| 2026-10-27 (#753, #754) | **NEW `OQ-050`** (OPEN, issue #754): whether a sandbox shell may open in the browser through a separate gateway process; the proposal (its own address and tab, attach only to a ticketed `pi-sandbox-*` container, a one-use 60 second ticket after a fresh sign-in, off by default), what it costs (the Docker socket is still root on that host, a second listener with operator reach, a stolen session is enough while a ticket lives), and what would close it; `DES-OPERATOR-CONSOLE`'s rejection stands while it is open. **NEW `OQ-051`** (OPEN, issue #753): whether a model may answer a parked question with no person's confirm, which `REQ-PARKED-ANSWERER` does not propose; it needs `CONST-TRIGGER-AUTHOR-GATE` amended (a third door, marked as a model's answer and never as `OWNER` or a person), and a measured misclassification rate, honest and steered by issue text, from rules run in `classify` and `draft` mode; until both, every answered run is a touch. |
| 2026-10-28 (#737) | **`OQ-051` AMENDED**, words only: the two sending modes were drawn in the design's first version, and the `ParkedAnswerer` card, now in `design/`, shows sending without a person as one locked step. The question, its position and what would close it are UNCHANGED. |
| 2026-10-30 (#751) | All open questions UNCHANGED, checked. Three Configuration pages describe current published facts; they add neither the browser shell of `OQ-050` nor unattended answers of `OQ-051`, and do not infer unavailable receiver placement, delivery health or hook history. #766 remains separate policy work. |
| 2026-10-30 (#771) | OQ-038 AMENDED narrowly by #771: opener commands explicitly load a trusted deployment environment and re-execute with ambient capability overrides rejected; this does not change the TUI panel's own-environment limitation. OQ-050 UNCHANGED, checked: browser terminal remains open and rejected; no gateway, ticket, PTY or WebSocket is added to the console. |
| 2026-11-01 (#775, hooks) | `OQ-034` AMENDED, stays ACCEPTED: hook results are logged and published for display; no decision reads an exit code. The new bounded display history is no pending notification store, transport, retry or delivery guarantee. Reopen conditions UNCHANGED, checked; `OQ-027` and `OQ-030` UNCHANGED, checked. |
| 2026-11-02 (#753, #754, decision before implementation) | `OQ-050` ADOPTED by the maintainer and approved reviewed plan before gateway code. Records the separate-process/hostname attach-only decision, independent tab/handoff/browser-cookie proofs, fresh same-token step-up, 60-second one-use server-side grant, bounded revocation, native-opener preservation and accepted runtime-socket/bootstrap-fragment risks. GitHub closure remains the final pull request; no implementation acceptance is claimed. `OQ-051`, its person-confirmed answer boundary and every other open question UNCHANGED, checked. |
| 2026-11-02 (#753, shipped-scope reconciliation) | `OQ-051` position reconciled to #772 already implementing draft-only assistance. Its OPEN status, requirements for unattended sending and person-confirmed answer boundary UNCHANGED, checked. `OQ-050` gateway adoption is unchanged by displaying already retained draft-answer counts. |
| 2026-11-02 (#754, measured implementation) | `OQ-050` is ADOPTED and IMPLEMENTED: the recorded decision/threat model preceded gateway code, and subsequent live runtime and genuine-HTTPS distinct-site browser evidence is linked by permanent spec IDs. Final PR closure and final-commit checks remain separate from the adoption answer. Native opener, console CSP/process isolation, socket/renderer/browser/Valkey residuals, zero-touch causes and `OQ-051` human confirmation UNCHANGED, checked. |
| 2026-11-02 (#792, implemented) | `OQ-050`'s amended limit (one writing driver plus at most three consented read-only watchers) is built, and its pending marker is removed. The threat model stands as written: a watcher sees what is typed, which is why watching starts off and the roster stays on the driver's screen. Evidence: `gateway/test/two-process.test.mjs` (real processes, real sockets, live Valkey), `gateway/test/browser/workbench-browser.mjs` and the permanent TLS browser flow on Docker and rootless Podman. Container isolation, credentials, money and run slots, retries, the exit protocol, the native opener and its monitor and End, preparation admission, retention policy, the run-record schema, fork and answer authority, console CSP, origin and cookies, and OQ-051: UNCHANGED, checked. |
| 2026-11-03 | Issue #800. **`OQ-003` AMENDED, status unchanged**: "well under a pipe's atomic-write size" is refuted for a line that can now take 7,680 bytes. Over `PIPE_BUF` it can interleave with another writer, fail its MAC and settle at the floor, which fails closed. And the residual for code inside the runner process now names what is on the line: it can be any string, measured, so the worker's rebuild of `loaded` is the boundary there. |
| 2026-11-17 (#921) | OQ-012 AMENDED (#921): optional display images now have an actual rendering measurement, but a trusted image can fabricate it and OpenShell is not credited by a Docker probe. The accepted image trust residual remains. |
| 2026-11-18 | Issue #924. `OQ-007` amended for asynchronous recursive deletion and the measured limits of the consumer-liveness incident evidence. |
| 2026-11-21 (#947) | **`OQ-008` CORRECTED**: its resolution said both services reload `triggers.json` live, and the receiver's poller read the file once at start, so on a polling deployment an edit reached the worker and not the GitHub triggers, and only a restart applied it, which exits 2 on an invalid file (#970). The poller now follows the file at each cycle and each judgement and keeps its running rules on a bad edit, so the resolution holds; the status line names the poller and a dated paragraph records the correction. The entry's status stays RESOLVED and no question is added: following without a watch is a decision recorded in `DES-GH-POLLING-TRANSPORT` with its residuals, not a choice left open. **`OQ-009` UNCHANGED, checked**: no chaining surface moves. **Code evidence**: receiver/src/config.mjs -> makeTriggersFollower; receiver/src/poller.mjs -> startPoller, pollLabelEvents, gate; receiver/src/poller-config.mjs -> pollerLoaderEnv. |
| 2026-11-21 (#978) | **`OQ-007` AMENDED**, one bullet: the CPU-reserve helper leftovers an older worker left are removed until one pass finishes, logged as the verdict `cpu_reserve_leftovers_removed { venue, removed, failed, complete }`, a pass cut short said at most once on the same line with `complete: false` and a `reason` token, and the reserve's fault line `cpu_reserve_fail_open` gains the token `cleanup-timeout`, each placed by the row's naming rule; the removal takes no seat on the sweep timer, checked against the reopen clause (runtime objects, not a host-side store; until one pass finishes, not a cadence; a fixed name bounds new leftovers). `OQ-002`, `OQ-008` UNCHANGED, checked: no concurrency axis, no state in Valkey. **Code evidence**: worker/src/cpu-reserve.mjs -> removeLegacyHelpers, makeCpuReserve, guardHelperRun. |
| 2026-11-21 (#978) | **`OQ-007` AMENDED**, one bullet, status stays RESOLVED: the sandbox sweep's bounded passes add `sandbox_reaper_pass { reaped, held, more, ms, restedMs, slowestCheckMs }`, said once per pass that did anything and placed by the one-grep rule as the pass's evidence rather than a fault or a verdict, and `sandbox_followup_drain_timeout` for a close that gave up on a follow-up pass in flight; a follow-up's fault keeps `sandbox_reaper_skipped`. At `PI_SWEEP_INTERVAL_HOURS=0` the follow-ups still finish the boot sweep's lap, and the periodic sweep is still never constructed. **`OQ-008` UNCHANGED, checked**: nothing moves to Valkey; the passes and their timer are in-process. **`OQ-038` UNCHANGED, checked**: the window, the pin and the panel's verdict are untouched, and a run is still deleted only by the guards it always passed. **Code evidence**: worker/src/sandbox-store.mjs -> makeSandboxReaper; worker/src/retention-sweep.mjs -> makeSweepFollowUps; worker/src/start.mjs -> startWorker. |
| 2026-11-22 (#1021) | **`OQ-007` AMENDED**, one bullet, status stays RESOLVED: `cpu_reserve_leftovers_removed` becomes `{ venue, listed, removed, failed, young, kept, complete }`, every count that pass's (`removed` was the process's total), with `reason` on a pass cut short, said for every pass that removed something and once per process for each of a pass cut short, a refusal and a pass that left something young or kept, so none repeats every re-check; the removal stops only after a complete pass with nothing young and nothing refused, checked again against the reopen clause (runtime objects, no timer of its own, one bounded listing per re-check only while something young or refused is left). `OQ-002`, `OQ-008` UNCHANGED, checked: no concurrency axis, no state in Valkey. **Code evidence**: worker/src/cpu-reserve.mjs -> removeLegacyHelpers, makeCpuReserve. |
| 2026-11-22 (#1040) | **`OQ-007` AMENDED**, one bullet, status stays RESOLVED: an image whose labels could not be read cuts the CPU-reserve leftover pass short on the same verdict line, once per process, with `complete: false` and `reason` `image-<failure>` or the NEW token `image-unreadable` (also a row with no image id), its rows in no count, where they were counted `kept` and ended the removal; the issue #1021 bullet CORRECTED twice in place (`kept` is a fingerprint that misses only once the image was read; a pass cut short also keeps the passes going), checked again against the reopen clause (runtime objects, no timer of its own, one bounded listing per re-check while an image stays unread). `OQ-002`, `OQ-008` UNCHANGED, checked: no concurrency axis, no state in Valkey; doctor's sweep of killed doctors' helpers prints doctor lines, and the worker's one `rm -f` after a doctor child killed at its bound logs only its failure (`doctor_helper_not_removed`), the doctor spawner's own fault line beside `doctor_spawn_failed`, no sweep of this row. **Code evidence**: worker/src/cpu-reserve.mjs -> removeLegacyHelpers, makeCpuReserve, removeKilledDoctorHelper; worker/src/start.mjs -> startWorker (the doctor spawner's afterKill). |
| 2026-11-23 (#1023) | **`OQ-007` AMENDED**, one clause, status stays RESOLVED: the sandbox sweep's pass line `sandbox_reaper_pass` gains three readings, `waitedForStartsMs` on a pass that waited for one of the worker's job containers to start, `askedAgain` (a count) on a pass that asked a run's runtime again after a wait before its removal, and `busy: true` on a pass that met a job starting or running (`DES-RETENTION-SWEEPS-ON-A-TIMER`, `INT-SANDBOX-CONTRACT`). No new event name: they ride the pass's own line, which stays the pass's evidence and is neither a fault nor a per-entry verdict. **Code evidence**: worker/src/sandbox-store.mjs -> `makeSandboxReaper` (`finish`); worker/test/sandbox-store.test.mjs (the line's three fields, and no new field on a pass that met no job). |
| 2026-11-24 | Issue #969. **`OQ-023` RESOLVED**: the refusal net posts the reason catalog's sentence for a forge refusal before spend whose attempt posted nothing, so the prepare stage's six refusals (and the pickup's selection and subscription refusals, silent the same way) now tell the item why. The dedup the row asked for is the spend refusals' own, one comment per delivery; no store was added. **`OQ-034` UNCHANGED, checked**: the hook's conventions are untouched, and the net pages nobody. |
| 2026-11-28 (#1113) | **`OQ-007` AMENDED**, one bullet, status stays RESOLVED: the CPU-reserve leftover pass runs after every read that holds, at the reserve's ten-minute re-check, for the life of the process, where it stopped after its first complete pass with nothing young and nothing refused; `cpu_reserve_leftovers_removed` keeps its fields and its said-once rule, so a re-check where nothing looks like a helper costs one bounded listing and says nothing, and a `created` look-alike that is no fingerprint costs one container inspect and one image inspect per re-check while it stays; still no timer of its own. **Code evidence**: worker/src/cpu-reserve.mjs -> makeCpuReserve (leftovers), removeLegacyHelpers. |
| 2026-11-28 (#1114) | **`OQ-028` CLOSED on Docker and Podman**, by the `OQ-014` ratification convention: the date is in its Status and its close condition becomes **What would REOPEN it** (a credential value on the argv under a name sent bare, a CLI acting on a variable outside the client guard, a CLI that stops filling a bare name, a venue that builds the argv without the client env). A credential is a bare `-e NAME` whose value the runtime client reads from the environment the worker spawns it with, built from this process's environment minus every key a bare name folds to, plus the job's values; a name the client acts on, an egress variable, `TERM`, `TMOUT`, an empty value, a name no shell spells and a case twin other than its group's upper-case spelling stay inline, so the worker's own credential names (upper case) are always bare. Residuals named: the client's `/proc/<pid>/environ` (the worker's uid and root), Docker Desktop's backend log, `docker inspect` and `podman inspect`, an operator's name the rule keeps inline (the guard's, one no shell spells, a case twin such as `github_token`; logged by name and said by doctor), a forwarded proxy URL with `PI_EGRESS=0`; a remote Podman service is refused, so the remote residual is `credentialTransit`'s window between observation and spawn. **`OQ-047` CORRECTED**, one clause of its #683 measurement: the exec's `--env` was visible as `-e` was on docker's until issue #1114. UNCHANGED, checked: `OQ-011` (the agent still holds the real values on `local` and `podman`; only a layer moves them). **Code evidence**: worker/src/docker-run.mjs -> jobEnvArgs, jobClientEnv, assertJobEnvArgv, CLIENT_ENV_GUARD; worker/src/run-container.mjs -> makeRunContainer (clientEnv, the pre-spawn check, `secret_env_on_argv`); worker/src/doctor.mjs -> argvCredentialChecks. |
| 2026-11-28 (#1126) | **`OQ-029` AMENDED**, one bullet, status stays ACCEPTED RISK: a dated request lets the requester supply the moment (a `pi:after:` label, a phrase comment's `after`, the console's Run after), only through the gate that already admits that actor and never through a model-callable tool; its bound is `PI_DEFERRED_START_MAX_MS` (60 days by default); and the one read of the item at the date narrows the label part, since a label request ends when its job or date label is gone and the job starts against the item as it is then. The pinned-SHA closure is unchanged. **`OQ-030` UNCHANGED, checked**: a dated hold runs no check. **`OQ-008` UNCHANGED, checked**: the dated lease and the per-item index describe delayed jobs, each key carries a TTL sized to the hold, and every reader asks the job itself before acting on an index entry. **Code evidence**: worker/src/deferred-gate.mjs -> deferredStartGate; worker/src/wait-state.mjs -> claimDated, indexItem, itemHolds; admin/src/tool-actions.mjs -> toolActionRequest. |
| 2026-11-29 (#917) | **NEW `OQ-059`** (ACCEPTED RISK): anyone the comment trigger's author gate admits may answer an owner question; no per-trigger answerer list. **NEW `OQ-060`** (OPEN): an Azure work item's close or merge is not read by the question sweep, so its question waits for an answer, a withdraw or expiry. **NEW `OQ-061`** (ACCEPTED RISK): model-chosen question keys are bounded only by the cap (three per item and flow, eight per item), and a key never reaches a run record, a log or the console. UNCHANGED, checked: `OQ-029` (who may supply a moment). **Code evidence**: worker/src/question-runtime.mjs -> makeQuestionRuntime, isAnswerCandidate; worker/src/question-record.mjs -> QUESTION_CAP_PER_FLOW, QUESTION_CAP_PER_ITEM; worker/src/azure-host.mjs -> readItem. |
| 2026-11-29 (#1136) | Spec only: nothing ships with this row; PRs for the feed, the supervisor, spend and the console amend these entries to LANDED. **NEW `OQ-062`** (PROPOSED, OPEN, spec only): resident services' residuals, numbered after #917's `OQ-059` to `OQ-061`: residue within one population; the key in the container and `OQ-003`'s adversarial half for a day per container; a crashed worker (the boot sweep, the segment paying its reservation, the runner's backstop past 00:00 UTC, and a second same-named worker starting a copy beside an orphan); the either/or rule judged on declarations; a writer's token scope; feeds per host (a compose receiver writes only as the host account's uid, and a line too long for its target carries none); OpenShell refused and OrbStack and Docker Desktop unmeasured; the exchange directory as a channel to operator code; delegated labels; subscriptions refused. **CORRECTED**: `OQ-020`, its "bots do not apply trigger labels" is not enforced by the code (the label arm refuses only a missing sender id and our own identity), another installed App's label is delegated approval under `CONST-TRIGGER-AUTHOR-GATE`'s clarification, and a bot account with write access passes the comment gate; status UNCHANGED. **CORRECTED and pointer**: `OQ-056`, its stale citations (`REQ-JOB-TIMEOUT-30M` is superseded by `REQ-JOB-ACTIVITY-LIMITS`: a job its activity watch covers has no 30-minute bound, one no watch covers or holding an expiring credential nothing renews keeps the wall clock as a fallback, and ordinary jobs renew credentials since #888; the dispatchers' own 30-minute bound stays), and a pointer: it has no resident part, `REQ-RESIDENT-SERVICES` answers its closing list for residents only, and a dispatcher never becomes a resident; still OPEN for dispatchers. **Pointer**: `OQ-053` still rejects a resident decision agent for watches and dispatchers; a resident's decision models are admitted before each start by the classifier rule. **UNCHANGED, checked**: `OQ-003` (its adversarial half is restated for residents in `OQ-062`, the entry itself unchanged), `OQ-057` (a dispatcher's authority is untouched; a resident's label is approval its App's installer delegated, not a new door), `OQ-041` (jobs and residents stay on `pi-coding-agent`), `OQ-037` (OrbStack stays unmeasured), `OQ-055`, `OQ-012` (a resident image is an operator-built image), `OQ-059`, `OQ-060`, `OQ-061`. |
| 2026-11-29 (#1136) | The job lifecycle feed's build. **`OQ-062` CORRECTED**, the feeds-per-host bullet, status unchanged: a compose receiver without the documented override writes none of its lines to the host's feed, since they land in its own container's home when its `.env` names no `PI_LOGS_DIR` and fail with `lifecycle_feed_unwritable` when it names a host path the container cannot write (it said such a receiver "writes no lines"); a job removed from a console on another host has its removal's lines on that host's feed. **UNCHANGED, checked**: `OQ-056` (no resident reads the feed yet), `OQ-003`. **Code evidence**: receiver/src/start.mjs -> startReceiver; worker/src/config.mjs -> logsDirPath; admin/src/console/lifecycle-api.mjs -> operatorLifecycleFeed. |
| 2026-11-29 (#1136) | The resident supervisor's build. **`OQ-062` AMENDED**, status OPEN: its Status says what the supervisor's build landed (residents that hold no credential) and what waits for the spend and credentials build. CORRECTED, the crashed-worker row: the boot sweep lists every resident container and network before any lease, whether or not an entry still names the worker, leaves a name whose lease another process on the same host holds, and stops every other one, recording its segment crashed (its settlement waits for spend), where it said the sweep left nothing unsupervised and settled at the reservation. NEW rows, each measured (where, and what) or unmeasured: the lease against the stop (bounded by the 5-second fence grace, measured once at 16 s); the grant helper's load (unmeasured; it now answers every job request); the rule order and squid's syntax (measured on Docker 27.5); Podman's log options and slice (unmeasured; Docker's slice measured); the proxy re-attach (measured on Docker, the Quadlet restart unmeasured); the worker's stop against several residents (one measured at 0.4 s); a helper error or timeout reading as not a resident (fails open to the job allowlist, bounded by it); the reload gap between a render and squid's reload; the twin exception of the boot sweep. The other rows UNCHANGED, checked. **Code evidence**: worker/src/resident-supervisor.mjs -> makeResidentSupervisor (sweepVenue, sweepName, clearOrphan, selfFence), RESIDENT_FENCE_GRACE_S; worker/src/resident-egress.mjs -> makeResidentEgress (ready, reattach), residentProbeAddress; worker/src/private-endpoints.mjs -> RESIDENT_INCLUDE_LINES; worker/src/resident-lease.mjs -> RESIDENT_SELF_FENCE_MS, RESIDENT_LEASE_TTL_MS. |
| 2026-11-30 (#1136) | The spend and credentials build. **`OQ-062` AMENDED**, status OPEN: its Status says the spend and credentials build is LANDED. AMENDED rows, each now about built code: the key in the container (resolved at each start, a bare `-e NAME`, the cap the segment's reservation, settled by `residentSettlement`; the residual unchanged) and subscriptions (an OAuth variable is never a resident's key: `provider-unconfigured`). NEW rows: what this build measured (the guard's per-call bound for chat and for `classify` on drex max and its refusal before send, through the real runner and pi 1.7.0 against a loopback stub; a spent hold ending the segment; the settlement and the day's ledger against live Valkey with an injected day rollover; the withdrawal ahead of every stop through an injected transport) and what it did not (a real GitHub token's revocation with itself, a provider's real 401 for which the stub stands in, and the image check's resident case in a built image); a crashed worker's first token, never on disk, so not revoked; a revocation past its 2 s wait, cut by a worker that exits first; a renewable resolver that reads pi-dispatch's App key from disk itself. CORRECTED: the key row, for code that calls the provider outside the meter or forges a line the provider account's limit is the only bound (the cap bounds the meter's own calls), and a listed provider with no declared key takes the worker's own key; the lease row, the renew and the fence on their own timer, never waiting for a step; the measured row, the image check on Docker 27.5 in a dind, real provider 401s settled by the rule and GitHub's answers to fake tokens' revocations; the not-measured row, a real token's revocation and the keyless rest of a spent day on a runtime. The other rows UNCHANGED, checked. **Code evidence**: worker/src/resident-credentials.mjs -> makeResidentCredentials (withdraw, prepare, arm), renewableResolverEnv, revokeInstallationToken, RESIDENT_REVOKE_BOUND_MS; worker/src/secret-profiles.mjs -> judgeRenewableAnswer, parseRenewableProfiles; worker/src/resident-segments.mjs -> residentSettlement, makeResidentSegments; worker/src/resident-models.mjs -> resolveResidentModelKeys; worker/src/resident-supervisor.mjs -> makeResidentSupervisor (guardAll); image/runner/src/resident.mjs -> residentExitFields, createKeylessRefusals. |
| 2026-12-09 (#1293, PR 1, the design, the fold and the guard) | **NEW `OQ-063`** (OPEN, accepted for now by the owner's decision of 2026-12-09 that write access to Valkey is the boundary): a writer of Valkey can ask any host for any operation of the closed list, and swap a host's published seal key to read what the console seals to it; closed by requests signed with a console key the hosts pin and a seal key the console pins. Numbered after #1136's `OQ-062`. **`OQ-008` NOTE**, holds unchanged: no setting moves into Valkey, each host's `.env` and `settings.json` stay files its worker writes, and the queue carries only requests that expire. **UNCHANGED, checked**: `OQ-054` (still OPEN; the round's PR 9 closes it on the local child alone). |
| 2026-12-09 (#1266, #1263: the entry fields and the message store) | **`OQ-062` AMENDED**, status OPEN, six NEW rows: the outbox is unsigned, so "from X" means "from inside X's container"; a declared pair carries one population's text into another (the receiving code is the boundary, as for an exchange, and a reply carries text back, once per message); an item's text is the item as it is at the read, not at the event; GitLab, Forgejo and Azure DevOps tokens cannot be narrowed to read (the worker's reach, never the container's); message text rests in Valkey for 35 days with no other copy, backed up only with the volume; and what the trim may still take (a delivered resident message and closed records past 200, never anything owed) and that an attempt refused past its sender's hour is kept nowhere but in its audit row. **UNCHANGED, checked**: the rows on the exchange directory (still a channel; a pair is a second one, in its own row) and on a writer's token scope (a writer takes no `forgeRead`). |
| 2026-12-10 (#1293, PR 3, host requests) | **`OQ-063` AMENDED**, status OPEN: the queue is built with four operations, so its first residual is real for them (a writer of Valkey can ask a host that has not opted out to run doctor, restart its worker or receiver, or start its proxy), each bounded by the host's own plan and checks and a restart by `PI_SERVICE_MANAGED`, none writing a setting or reaching a secret; a forged request's `host_request` log line names whoever it claims. The seal key is not built yet. |
| 2026-12-10 (#1263: an item's text read for a resident) | **`OQ-062` AMENDED**, status OPEN: the row on GitLab, Forgejo and Azure DevOps tokens gains what was built (the GitHub mint's permissions, a `gh` or personal token as it is); NEW row "What each forge's read leaves out, and what was not measured" (a GitHub pull request's review comments, comments past the newest 20, GitLab's filter on an older instance, the Forgejo and Azure DevOps shapes read from their documentation and held against stubs, never measured live, Azure's HTML). **UNCHANGED, checked**: the row "An item's text is the item as it is now" (as built: a reuse within 10 minutes answers the earlier read's text, which says when it was read). **Amended in review**: the code-anchored comments GitLab and Azure DevOps read; NEW row "The item file holds the raw fields beside its frame". |
| 2026-12-10 (#1263, the lab: an item's text on a resident's page) | **`OQ-062` AMENDED**, status OPEN: NEW row "An item's text may leave through a resident's own page" (found by the end-to-end lab: what bounds it, the desk prompt's sentence, the page an operator's read, the fleet chat's `dispatch_page` marked as outside text, and a desk's message carrying the same risk, framed at its recipient). |
| 2026-12-10 (#1263: what the lab measured) | **`OQ-062` CORRECTED**, the row "What each forge's read leaves out, and what was not measured", status unchanged: it said no forge was measured live in this build, and the end-to-end lab read issues on a live Forgejo 14.0.5 (at most 15 comments); it now says so, and that Forgejo's pull requests, a list long enough to page and the other three forges are held only to stubs. **UNCHANGED, checked**: the row's other sentences. |
| 2026-12-10 (#1293, PR 4, the settings) | **`OQ-008` AMENDED**, status RESOLVED as before: NEW bullet "Holds, as built": a host's `.env` and settings.json are also written on other hosts, each by that host's own worker through the same writers, one key per request, no copy of the settings in Valkey. **UNCHANGED, checked**: `OQ-063` (the settings operations are more of what a writer of Valkey may ask, its residual as stated: a `never` key and a `local` key are refused on the queue, a secret until sealed values). |
| 2026-12-10 (#1293, PR 5, the secrets) | **`OQ-063` AMENDED**, status OPEN, its second residual unchanged and now real (a writer of Valkey can publish its own seal key for a host and read what the console then seals to it); what the build does to narrow it: the console pins each host's key id at first sight for its process and warns on a change behind a danger confirm, seals only to the key id the preview showed (`seal-key-changed`), names the key id in the preview while the worker logs its own at start (`host_seal_key`), and the host's plan binds its key id (`plan-stale` across a rotation). What would close it is as before, with a pin that survives a restart. |
| 2026-12-10 (#1293, PR 6b, the sign-in on any host and its security review) | **`OQ-063` AMENDED**, status OPEN: the console's seal key pin is kept on disk (`console-seal-pins.json` beside the tokens file), so trust on first sight covers only the first contact ever and a changed key after a restart is said behind a danger confirm, re-pinned only by a person's confirm in its audit row; what a sign-in adds (a swapped key would catch a pasted callback address, and a rewritten session record could carry a writer's own sign-in link), and that the pin closes it after the first contact. What would close the rest is as before. |
| 2026-12-10 (#1265, #1293 PR 9, the GitHub App from the browser) | **`OQ-054` RESOLVED**: the GitHub App is made from the console through the setup child's own loopback listener (the form behind a random door, a random `state` checked in constant time, the code converted once), with no change to the console's CSP or its side-effect-free GETs; a browser not on the host pastes the address it ended on, held as a private input; the key is written after its own Confirm and copied to another host sealed by the child that holds it; the counterexamples tested; what stays (the owner's one check against github.com, and a tunnel's forwarded port) said in its Status. **`OQ-063` UNCHANGED, checked**: the share is a secret's `env-set`, so a writer of Valkey can do no more with it than with any sealed secret; the console pins the host's key id as before. |
| 2026-12-10 (#1265, #1293 PR 9, the security review) | **`OQ-054` AMENDED**, status RESOLVED as before: two residuals said openly (a console reached on its local network sends the form and a pasted address in plain HTTP, where whoever can alter traffic can rewrite the redirect and take the code, and so the App's key and secrets; a browser on another machine is sent to its own `127.0.0.1:<port>`, where whatever listens takes the code), both named in the create's preview on a LAN console behind a danger confirm with the safer ways; and what the review narrowed (the form served once per door and only before an App or a conversion, the LAN side closed once used, the loopback listener answering its own name alone, a stray callback counted and never said, one token rule for both callbacks, no dot). |
| 2026-12-10 (#1293, PR 8, Upgrade) | **`OQ-063` AMENDED**, status OPEN: with `upgrade` built, a writer of Valkey can also ask a host to install a published release newer than its own, from the registry its own `.env` names, and restart onto it, or to put back the exact versions its last upgrade replaced; never a package, a registry, a path or any other older release. What would close it is unchanged. |
| 2026-12-10 (#1322, #1293 PR 11, Back up now and Restore) | **`OQ-063` AMENDED**, status OPEN: with `backup` and `restore` built, a writer of Valkey can also ask a host to back itself up or to restore a backup it lists itself, putting its `.env`, files and Valkey back to that time; no folder or path travels, `PI_BACKUP_DIR` is `local`, and the record names whoever the request says asked. The signed requests named under "What would close it" close this too. |
| 2026-12-10 (#1394, named locks) | **`OQ-008` AMENDED**, status RESOLVED as before, a bullet "Holds, and why a named lock's line is allowed": a lock is declared in the file and carried on the job, never toggled in Valkey; its claim is a container's, owned by the reaper; its line counts no container and grants no room, orders the waiting jobs by age, drops a waiter not seen for a minute, and rebuilds itself when lost. |
| 2026-12-10 (#1397: the Google AI Ultra connection and its sign-in) | NEW **`OQ-064`**, what only a live Google AI Ultra account shows: the 7-day grant, the DPoP nonce exchange, real error bodies, quota ids and `Retry-After` values, the access token's format, whether Google accepts pi's client for pi-dispatch, and that no account subject is kept (two connections on one Google account keep separate quota). Everything in the sign-in and renewal runs against pi's pinned code and a stub of Google's token endpoint. |
| 2026-12-10 (#1397: the job path for the Google AI Ultra plan) | **`OQ-064` AMENDED**, three items a live account would settle now that a job runs on the plan: the bearer from a job (pi sends the access token as a plain bearer with no DPoP proof, from the job's network; whether Google accepts it there, whether the token is DPoP-bound after all, whether jobs may share one token), a token near its expiry (the runner stops a job before it sends an expired token; Google's answer to one that expires mid-stream is not known), and the allowance at list price (`run.maxSubscriptionUsd` refused as `auth-allowance-unmeasured` until the plan is priced at the Gemini API list price; whether the plan's usage counts match the API's). The quota item says the job path landed without the quota codes, and "What would close it" no longer waits for the job path. Status UNCHANGED, OPEN. |
| 2026-12-10 (#1397: the Google AI Ultra plan's quota evidence) | **`OQ-064` AMENDED**, its quota item: the allowance and a model outside the plan are now read from Google's structured answer as pi's classifier reads it (a zero limit, a month to day quota id, a `Retry-After` of at least 300 s), against stubs only; what stays unmeasured: Google's real quota ids, whether a zero limit is its answer for a model outside the plan, whether and how far ahead a `Retry-After` comes with the allowance (with none, a six-hour retest until the month turns), the allowance in a 200 stream, and the per-minute answer beside it. Status UNCHANGED, OPEN. |
| 2026-12-10 (#1397: the plan's calls at the Gemini API list price) | **`OQ-064` AMENDED**, its allowance item: a plan call is now counted at the Gemini API list price of the same model id, applied to the counts the plan's answer reports, so `run.maxSubscriptionUsd` and a resident's day hold hold the plan; the refusal `auth-allowance-unmeasured` is gone. What a live account would still settle: whether the plan reports the same counts as the Gemini API for one request (its thinking tokens included), and whether the two price lists move apart. UNCHANGED, checked: the other items and what would close it. |
| 2026-12-13 (#1309 part 4, closed items) | **`OQ-060` AMENDED**, still OPEN: an Azure DevOps work item's close is not seen at pickup either, so a job that waited on one starts, with a log line that says so, and so does one whose work item is gone. |
| 2026-12-20 (Google plan retest) | `OQ-064` AMENDED, still open. Record the observed failure without inferring an exact reset or an unseen quota id. |
| 2026-12-13 (#1357, a task's page) | **`OQ-051` AMENDED**, words only, still OPEN: the card that shows the locked step is `WorkTask` now, and the rules' page draws it. |
| 2026-12-19 (#1397, Google AI Ultra card) | `OQ-064` AMENDED, still OPEN: compare the card's weekly estimate with the grant lifetime on a real account. |
| 2026-12-20 (#1359 row 11, work on other machines) | **`OQ-063` AMENDED**, still OPEN: the four host requests of work on other machines and what a writer of Valkey can ask with each: a triggers file written over a host's own (bound by a plan's digest, the lock and the host's loader, the replaced file kept), a kept file put back (only over the copy), a run started (held to every gate of a Fire now on the host's own console, its hourly allowance included) and a log read (its lines in Valkey for two minutes, never in the events stream). |
| 2026-12-23 (#1416, refused hosts and the allow and block lists) | **`OQ-062` AMENDED**, still OPEN: the grant helper's load measured on Docker and rootless Podman, with what was not; two workers beside one proxy, a secret in small pieces, and the moment after a re-attach added; a helper that does not answer refuses now. **`OQ-063` AMENDED**, still OPEN: a writer of Valkey can ask a host to open or close a host of everyone's (`egress-lists`). |
| 2026-12-23 (#1321, machine labels) | **`OQ-032` AMENDED** (it stays CLOSED): a venue and labels are placed by the same rule and abstentions, a mixed fleet leaves the venue out, the upgrade order, and the jobs a worker makes itself, placed by the same function with the queue kept on their claim, which closes the same gap for a secret or wait profile. |
| 2026-12-23 (#1361, what a machine can be asked to do) | **`OQ-063` AMENDED**, still OPEN: what a writer of Valkey gains with each of the eight new operations, and that the fleet upgrade's record starts nothing. |
| 2026-12-24 (#1361, after two reviews of what a machine can be asked to do) | **`OQ-063` AMENDED**, still OPEN: "never one in use" said a name could not be taken twice; what holds that and the three gaps that stay are written out, and what a writer gains with the mark of a machine that changes and with the fleet upgrade's record. |
| 2026-12-24 (#1361, after a second attack on what a machine can be asked to do) | **`OQ-063` AMENDED**, still OPEN: a writer of Valkey can keep a machine that is being renamed from taking jobs. |
| 2026-12-22 (#1241, a council that decides) | **`OQ-051` CLOSED for a project's council**, whose measured rate is its own shadow record against one bar, and still OPEN for an answer rule, whose drafts a person sends. `OQ-057` UNCHANGED, checked: a dispatcher gains nothing from the council's clause. `OQ-014` and `OQ-059` UNCHANGED, checked: who may answer on a forge is as it was. |
| 2026-12-24 (#1360, a run's raw log) | **`OQ-044` AMENDED**, words only, still RESOLVED: the raw log is read on the console of the host that holds it, and does not travel. |
| 2026-12-24 (#1316, health targets) | **`OQ-030` AMENDED**, NEW bullet, stays ACCEPTED RISK: a health target's probe answers one number, whose truth nobody can check, and what bounds its cost. |
| 2026-12-24 (#1383, an item's comments measured live) | **`OQ-062` AMENDED**, still OPEN: the row "What each forge's read leaves out" names github.com, GitLab CE 19.6.2 and Forgejo 14.0.5 as measured, says what the measurement corrected (comments on code and reviews' words on GitHub and Forgejo), and leaves Azure DevOps as the one forge that is not measured. |
| 2026-12-26 (#1268, what a learning automation starts) | **`OQ-057`: the first half CLOSED** by the owner's decision, as the "Dispatcher exception" of `CONST-TRIGGER-AUTHOR-GATE`: listed starts on the issue a watch rule keeps, in shadow first, a person's switch. The second half, adopting a proposal without a person, stays OPEN. |
| 2026-12-25 (#1416, the Network page and the hosts a question asks for) | **`OQ-062` AMENDED**, still OPEN: what a host a question names is held against on OpenShell. |
| 2026-12-25 (#1363, pi 1.12.0) | `OQ-005` gains its pi 1.12.0 re-check bullet. No status changes. |
| 2026-12-26 (#1311, the model relay) | **`OQ-011` AMENDED**: the accepted risk is narrower for a job whose key goes through the relay. No status changes. |
| 2026-12-29 (#1756, signing in again before it ends) | NEW **`OQ-065`**, what only a live sign-in at Claude and ChatGPT shows. **`OQ-064` AMENDED**, words only: a mark of the account is kept, not its subject. |
| 2026-12-30 (#1320, try an agent) | **NEW `OQ-066`**, OPEN: whether an agent's sign-in can be kept from what it runs. **`OQ-063` AMENDED**: what a writer of Valkey gets from `agent-try`. |
| 2026-12-30 (#1778, how full Antigravity is) | **`OQ-066` AMENDED**, still OPEN: what `agy usage --json` answers on a signed-in account is not recorded, so no number is shown. |
| 2026-12-30 (#1778, pi's month on a live account) | **`OQ-064` AMENDED**, still OPEN: the answer of a month that is used up, how Google refuses a call then, and the form of one token are recorded. |
| 2026-12-30 (#1778, the numbers of Antigravity) | **`OQ-066` AMENDED**, still OPEN for the sign-in: the answer of a signed-in account is recorded. |
| 2026-12-30 (#1762, a machine with one line) | **`OQ-063` AMENDED**, still OPEN: a password for each machine narrows who can write, not what a writer can do. |
| 2026-12-30 (#1756, a live Google sign-in) | **`OQ-064` AMENDED**, still OPEN: a renewal names the end of the sign-in, and one ended after 75 minutes with `invalid_grant`. |
| 2026-12-31 (#1736) | **`OQ-059` AMENDED**, still an ACCEPTED RISK: a session under a person's grant takes an owner's question away only where they ticked it. |
| 2026-12-31 (#1842, the agent as a user of its own) | **`OQ-066` RESOLVED** with a made-up sign-in: two users, and pi-dispatch's own tools. A real account still has to show a renewal and a full limit. |
| 2027-01-01 (#1843, jobs with Antigravity) | **`OQ-066` AMENDED**: which addresses a sign-in needs, what `login --status` says while Google is away, and that jobs run before a real account showed the last two things. |
| 2027-01-01 (#1778, #1874, pi's month on a live account) | **`OQ-064` AMENDED**, still open: the month as it begins again, one question of pi, and that a model's number is its part of what was used. |
| 2027-01-01 (#1843, one real job) | **`OQ-066` AMENDED**: a job on a real account loads the tools and the skill and does its work, and how Google's number moves after it. A renewal and a full limit are still to be seen. |
