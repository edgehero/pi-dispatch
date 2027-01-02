# Building your own job image

Every job runs in a container. By default that is one image for the whole deployment — `PI_JOB_IMAGE`,
usually `pi-job:latest`. A trigger can name its own instead:

```jsonc
{ "on": { "type": "cron", "id": "nightly", "pattern": "0 3 * * *" },
  "run": { "kind": "local", "folder": "/srv/api", "flow": "tidy", "task": "…",
           "image": "my-python:1.2.0" } }
```

`run.image` works on all four trigger kinds. Absent means the deployment default.

## When you need this — and when you don't

You do **not** need a second image for pi *configuration*. Custom models, global skills, a global persona
and staged third-party pi packages all ride the read-only `/opt/pi-global` mount and work with the pulled
prebuilt image — see [global-pi-overlay.md](global-pi-overlay.md).

You need a second image for a **toolchain**: apt packages, a language runtime, system libraries. A
read-only mount cannot deliver those. That is the whole boundary:

> **overlay = pi configuration, mounted, one per deployment.
> image = the operating system the flow needs, built, per flow.**

If two flows want different toolchains, the alternative is one image holding the *union* of both — which
only ever grows, because removing anything might break the other flow.

## Three starting points

**`FROM ghcr.io/edgehero/pi-job:latest` and add a layer.** The cheapest and the most common, and the one to
reach for first: the pinned base, the pinned pi, the runner, the entrypoint, the guardrails floor and the
`dev.pi-dispatch.*` labels are all **inherited** rather than restated, so a second copy of those pins is not
a second thing to forget to bump. Re-declare only a label whose truth your layer changed.
`image/Dockerfile.azure` is exactly this shape: `ARG BASE` plus `FROM ${BASE}`, one Azure CLI layer, and a
single re-declared `dev.pi-dispatch.forges` with `azure` appended (see
[azure-devops.md](azure-devops.md), which also names the `--build-arg BASE=…` you need).

**Pin the base if you would rather not track `latest`.** Every published build carries the git `sha` as a
tag, and a release build also carries the **product version** (`ghcr.io/edgehero/pi-job:0.8.0`). Neither
ever moves. `latest` is the newest release: since 5.6.1 an image is built only by the push that bumps the
version (or a manual run), and `latest` moves only together with that version tag, which is published only
while it is not on the registry yet. An unreleased merge publishes nothing, so `latest` never carries code
no release has checked. The receiver image is tagged the same way. A
pinned base is the honest choice for a derived image whose layer assumes something about the base; the cost
is that a pin does not pick up a security rebuild, so bump it deliberately.

**A layer that adds anything under `/home/pi` must keep it writable by any uid**, or re-declare
`dev.pi-dispatch.capabilities` without `anyUid`: the label is inherited, and a `0755` directory your layer
creates there breaks a job that runs as another uid while the label still claims it works.

**Copy `image/Dockerfile` and add to it.** You inherit every property in the checklist below for free, and
the only thing you own is your own `RUN apt-get install …` layer. Prefer this over the layer above only when
you need to change something *inside* the base build (a different base distro, a different pi pin).

**Start from scratch.** Then the next section is a contract, not advice.

## The conformance checklist

The worker verifies exactly **three declarations** an image makes about itself (the three
`dev.pi-dispatch.*` labels at the bottom of the table, all read off one `docker image inspect` before the job
spends anything) and **assumes everything else**. Every assumed item fails silently or late, which is why the
list exists.

| What | What breaks without it | Loud or silent |
|---|---|---|
| Non-root runtime user with a **writable home** (`~/.pi/agent` and the tool caches), writable by **any** non-root uid if the image claims `anyUid` | The job does NOT fail at the credential write (pi swallows it); playwright, npm or gh fail later on a path no Dockerfile hints at. The runner logs `home_not_writable` or `agent_dir_not_writable` first | late, and cryptic |
| `ENTRYPOINT` is the pi-dispatch runner | An image that runs *something else* and exits 0 is recorded by the queue as a **completed job** that never started an agent | **silent** |
| Runner honours the exit-code protocol (0 done / 1 infra / 2 policy) | Node's default exit 1 on a policy failure makes the queue pay to retry work that can never succeed | late, and expensive |
| The **pinned pi version** (`CONST-PI-VERSION-PINNED`) | A stale pi turns every job into a no-op that reports success | **silent** |
| Guardrails at `/opt/pi-dispatch/HARD_RULES.md`, root-owned and agent-unwritable | An agent that can rewrite its own safety floor has none | **silent** |
| `PLAYWRIGHT_BROWSERS_PATH`, `PLAYWRIGHT_MCP_BROWSER`, `PLAYWRIGHT_MCP_SANDBOX` baked in | Frontend flows fail to launch a browser, or launch the wrong one | mixed |
| Fonts installed | Chromium renders tofu boxes: screenshots look plausible and contain no legible text | **silent** |
| The loader flags in `image/runner/src/loader.mjs` | **Security posture is per-image.** A deployment that turned repo-file discovery off for multi-tenancy in one image **has not turned it off in another** | **silent** |
| Label `dev.pi-dispatch.pi-version` = the pi the image actually carries | The worker reads it pre-spend and treats an absent one as **"never resume"**, the safe direction. Every `run.resume` job then cold-starts: correct, paid for in full, and invisible | **silent** (deliberately) |
| Label `dev.pi-dispatch.forges` = the forges this image can serve | An **exclusion** list. A label that omits a forge refuses that forge's jobs pre-spend (`job-image-forge-unsupported`); a label naming a forge whose CLI is *not* installed is worse than none, turning that refusal into a paid container that fails at step 3 | loud, pre-spend |
| Label `dev.pi-dispatch.capabilities` = the optional features it honours (`replicas`, `commands`, `commandSource`, `excludeTools`, `anyUid`, `costCap`, `modelPolicy`, `modelRoles`, `modelFailover`, `exitAuth`, `mcp`, `forgeMcp`, `awaitInput`, `approvalGates`, `reportProgress`, `recover`, `steer`, `sandboxLayout`, `transcriptStderr`, `steerStdin`, `bundleEnvFile`, `observableRunner`, `fork`, `watch`, `questionGrouping`, `answerDraft`, `subscriptionAuth`, `loadExclusions`, `packageCanary`, `idleWatch`, `credentialRefresh`, `subscriptionLease`, `mergePolicy`, `secretFiles`, `subscriptionAllowance`, `subscriptionRoles`, `subscriptionChildren`, `questions`, `resident`, `modelPoolCheck`, `decisionResponseId`, `fleetChat`, `mergeReview`, `taskDraft`, `residentSubscription`, `desk`, `dispatcherWorkflow`, `residentMessages`, `residentForgeRead`, `googleAiUltraAuth`, `runThinkingLevel`, `progressSteps`, `council`, `reviewFindings`, `councilLooks`, `councilSets`, `reviewFinishLine`, `reviewMissingTest`, `mergeVerdictPerson`, `mainVerdict`, `protectedChange`, `questionPause`, `mcpSignIn`, `notePropose`, `viewPropose`, `fixDraft`, `folderQuestions`, `dispatcherStarts`, `modelRelay`, `mainParts`, `partsDraft`, `goalsDraft`, `planDraft`, `stepsDraft`, `agentApart`, `taskDraftPictures`, `reviewProof`, `loginAlone`) | An **inclusion** list. An image without the label is refused **every** replica job pre-spend (`job-image-replicas-unsupported`), because a floor that hard-codes `pi/issue-<n>` would make both replicas converge on one branch; **every** `run.command` job pre-spend (`job-image-commands-unsupported`), because a runner that does not understand `PI_COMMAND` would feed `/name args` to the model as prose or die retryable on `no-terminal-message`; and **every** `run.excludeTools` job pre-spend (`job-image-exclude-tools-unsupported`), because a runner that does not read `PI_EXCLUDE_TOOLS` would run a "read-only" trigger with every tool the file says to remove and record a clean exit. `modelRoles` says the runner loads immutable reviewed role/agent inputs and resolves child roles before spawn, proved by an offline input-reader/tool smoke in `verify-image.sh`; an older image refuses role-mapped jobs pre-spend (`job-image-model-roles-unsupported`). `anyUid` says the image runs correctly as an arbitrary non-root uid with `HOME=/home/pi`, which is what a job needs on a daemon that enforces bind-mount ownership (native Linux Docker, rootful Podman): `chown -R pi:pi /home/pi && chmod 0777 /home/pi /home/pi/.pi /home/pi/.pi/agent` and no `ENV HOME`. On such a daemon a worker whose uid is not 1001 refuses a job on an image without it pre-spend (`job-image-any-uid-unsupported`); a uid-1001 worker runs the image as its own user and does not need it. `costCap` (issue #501) says the runner reads `PI_MAX_COST_MICROS` and stops a job before any provider call whose worst-case cost could take it past that cap; a runner without it would ignore the variable and spend with no cap, so the worker refuses **every** job with a dollar cap on an image without it, pre-spend (`job-image-cost-cap-unsupported`). `modelPolicy` (issue #502) says the runner reads `PI_ALLOWED_MODELS` and stops a job before any provider call to a model the list does not name; a runner without it would ignore the variable and call any model, so a job with an allowed-model list needs it (`job-image-model-policy-unsupported`). `modelFailover` says the runner emits signed provider-failure, tool-start and replay-safety evidence; a job with `run.fallbackModels` needs it (`job-image-model-failover-unsupported`). The offline conformance job verifies the signature and fields on a real runner 429 ([model-failover.md](model-failover.md)). `mcp` says the runner reads `/job/mcp.json` and connects the MCP servers a trigger names ([mcp.md](mcp.md)); a runner without it would run such a job without them, so the worker refuses it pre-spend (`job-image-mcp-unsupported`). `forgeMcp` says the image carries the forge's own MCP servers at the versions [mcp.md](mcp.md#the-forges-own-server) names, behind the wrappers `/usr/local/bin/forge-mcp-github` and `/usr/local/bin/forge-mcp-gitlab` that withhold their merge and approval tools; a job whose `run.mcp` names `forge` needs it (`job-image-forge-mcp-unsupported`). `awaitInput` says the runner reads `PI_AWAIT_INPUT` and offers the `await_human_input` tool; a job armed with `run.awaitInput` needs it (`job-image-await-input-unsupported`). `reportProgress` (issue #644) says the runner reads `PI_REPORT_PROGRESS` and offers the `report_progress` tool; a job armed with `run.progress` needs it (`job-image-progress-unsupported`), because an older runner would ignore the variable and the trigger's phases would never appear. `recover` (issue #645) says the runner reads `PI_RECOVER` and `PI_RECOVERING`, runs an armed job's tools one at a time and answers a recovered run's interrupted tool calls ([durable-runs.md](durable-runs.md)); a job armed with `run.recover` needs it (`job-image-recover-unsupported`), because an older runner would resume a lost run into unanswered calls and the agent could repeat a push or a comment. `steer` (issue #646) says the runner reads `PI_STEER`, reads the messages the worker writes into the read-only `/inbox` mount and hands each to the running agent once, as framed data, with a delivery ack signed with the exit key ([steering.md](steering.md)); a job armed with `run.steer` needs it (`job-image-steer-unsupported`), because an older runner would never read the messages while every one of them was accepted. A derived image also needs `exitAuth` for steering to work: without it the job runs unsteered (`steerSkipped: "no-exit-key"`). `transcriptStderr` (issue #686) says the runner reads `PI_TRANSCRIPT=stderr` and mirrors its session file's lines over stderr as records signed with the exit key, which is how a venue that copies the job's files (`openshell`) serves the live transcript, run progress and the status comment. It refuses nothing: on that venue an image without it (or without `exitAuth`) runs without them, and the worker logs `live_transcript_skipped` with reason `no-capability` (or `no-exit-key`); a binding venue never reads it. `steerStdin` (issue #686) says the runner reads `PI_EXIT_AUTH=stdin-frames`: the exit key as frame 1 of a length-prefixed frame stream on stdin, read before pi loads, then each steer message as a frame signed with that key, the stream moved off fd 0 so a tool child gets `/dev/null` there ([steering.md](steering.md)). It is how a venue that copies the job's files (`openshell`) steers a running job. It refuses nothing: on that venue an image without it runs unsteered (`steerSkipped: "venue-copies"`), and a binding venue never reads it (it keeps the read-only `/inbox` mount). `bundleEnvFile` (issue #704) says the runner reads `PI_BUNDLE_ENV=1`: a project secret bundle's plain variables as one JSON object in `bundle-env.json` in the job directory, put into the runner's own environment (which pi and its tools inherit) before pi's runtime exists. A name under `PI_`/`OPENSHELL_`, one the runtime or the sandbox sets (`HOME`, `USER`, `SHELL`, `TERM`, `PATH`, the CA and proxy variables, the git helper's) or one holding a credential placeholder is refused (exit 2); any other name the image's own `ENV` set is replaced, as `-e` replaces it on `local`. It is how an OpenShell venue hands those values to a job without the exec's argv, which the gateway logs ([secrets.md](secrets.md#on-an-openshell-venue-placeholders-for-the-variables-you-bind-to-a-host)); on those venues a job that would carry plain bundle variables on an image without it is refused pre-spend (`openshell-bundle-image-too-old`), and every other venue never reads it. `observableRunner` (issue #730) says the image carries `/opt/pi-dispatch/runner-observable`, a readable copy of the runner's node with `runner-node`'s exact bytes (installed 0755, 0555 at runtime once `/opt` is made read-only), and an entrypoint that starts the supervisor and the runner from it on `PI_RUNNER_OBSERVABLE=1`. An OpenShell sandbox mediates every connection through a broker that reads the connecting process's memory, which a process started from the exec-only (non-dumpable) `runner-node` refuses, so without this copy a job there reaches neither its model nor the network; the worker sets the variable on both OpenShell venues and refuses an image without the capability pre-spend (`job-image-observable-runner-unsupported`). What keeps the exit key from the job's tools there is not the file mode but the sandbox: OpenShell's workload seccomp denies `process_vm_readv`, `ptrace` and `pidfd_getfd`, and Yama (`kernel.yama.ptrace_scope` exactly 1, which the worker requires before spend) refuses a tool `/proc/<pid>/mem` of its ancestor, and `ulimit -c 0` in the entrypoint stops a tool's `SIGABRT` from dropping a core that holds the key. Every other venue keeps the exec-only `runner-node`. `exitAuth` (issue #545) says the runner signs its exit line with a key the worker writes to its stdin, writes a real exit line when it is stopped, and is started by the entrypoint under the exec-only `/opt/pi-dispatch/runner-node` with `--disable-sigusr1` (so a tool's SIGUSR1 cannot open the inspector of a process holding the key). It refuses nothing: on an image without it the worker reads the exit line as before, and a line the job's own tools forged can still be read as the runner's. Keep this repo's `ENTRYPOINT` in a derived image that keeps the label. Since issue #596 that entrypoint starts a small supervisor (`image/runner/supervise.mjs`) under the same node, which starts the runner: when the kernel kills the runner for memory, the supervisor writes the signed exit line saying `oom-killed`, and the worker stops the job without a retry. An image whose entrypoint runs the runner directly still works in the worker, and its out-of-memory kills are retried as infrastructure, as before, but `verify-image.sh` fails it while it keeps the label: its inspector probe finds every process running under `/opt/pi-dispatch/runner-node` and wants at least two (the supervisor and the runner), each with its inspector shut. The supervisor itself uses about 8 MB of anonymous memory inside the job's own memory limit (its RSS reads about 46 MB, but the node binary's text is shared with the runner), so a job has slightly less headroom than before it: on Docker Desktop the smallest limit at which the offline smoke job still reached its own exit moved up by 8 to 16 MB, from about 72 MB. The image runs that node as a separate copy, which adds about 120 MB. `idleWatch` (issue #888) says the runner reads `PI_JOB_IDLE_MS` and `PI_JOB_STALL_MS`, stops a job itself when nothing happens for the idle limit or the agent takes no step for the stall limit (exit 2, reason `idle` or `stalled`), and writes its activity counters beside the session file, or as a signed record on the stderr transcript. It refuses nothing: the worker keeps the 30-minute wall clock for a job on an image without it, and the run record says so. A derived image built before 5.3.0 lacks it until it is rebuilt. `credentialRefresh` (issue #888) says the runner reads `PI_CREDENTIAL_REFRESH` and applies the renewed credentials the worker drops in `/run/pi-dispatch/credentials`, mounted read-only: a GitHub App token into the environment every tool process started afterwards inherits, and a subscription sign-in's new snapshot into its guard. It refuses nothing: a job holding a credential that expires while it runs, on an image without it, keeps the 30-minute limit, and its record says why. `subscriptionLease` (issue #895), together with `idleWatch` and `credentialRefresh`, supports shorter renewable subscription leases on binding venues; an older image keeps full-deadline coverage. `subscriptionAllowance` (issue #1008) says the runner reads `PI_SUBSCRIPTION_ALLOWANCE_MICROS`, a trigger's `run.maxSubscriptionUsd`, and stops a job (exit 2, reason `subscription-allowance`) before a subscription call once the settled list price of its subscription calls reached it; a runner without it would ignore the variable and run those calls with no dollar limit, so the worker refuses every job with an allowance on an image without it, pre-spend (`job-image-subscription-allowance-unsupported`). `verify-image.sh` runs the baked runner's allowance offline and a real job handed a malformed value. `subscriptionRoles` (issue #946) says the runner runs a subscription job's role child inside itself, on the runtime it admitted, rather than as a separate pi process, which the subscription refuses ([model roles](model-roles.md#on-a-subscription)); a worker refuses a subscription job with a role map on an image without it, pre-spend (`job-image-subscription-roles-unsupported`). `verify-image.sh` runs the baked runner's guards, meter, role tool and in-process child offline, with a stand-in adapter that answers locally. `subscriptionChildren` (issue #1098) says a separate pi process a job starts on a subscription holds an admission of its own, run by the child meter the image loads first in every pi child, and that the runner counts its calls as the job's own subscription calls ([subscription authentication](subscription-auth.md#supported-jobs-and-visibility)). It refuses nothing: on an image without it such a child's subscription calls are refused before they are sent, as before. `verify-image.sh` starts a real pi child through the baked preload on an OpenAI subscription offline. `resident` (issue #1136) says the runner hosts a resident service on `PI_RESIDENT=1`: it dispatches the entry's command with no model pinned and no provider key when the entry lists no models, loads only the extensions baked into the image (`~/.pi/agent/extensions`, where a derived image puts its resident's extension), takes no job input, arms no activity watch, writes its signed line on SIGTERM, and ends the segment itself a minute past the end the worker gives it if no SIGTERM came. A resident's image needs it with `exitAuth`, and with `credentialRefresh` too when the resident holds a forge credential; the worker refuses one without them before the resident's container starts (`image-capability`). It refuses no job. `verify-image.sh` runs a keyless resident offline through the real entrypoint on a read-only root. `fleetChat` (issue #1191) says the runner hosts the Assistant's built-in `/fleet-chat` command on `PI_FLEET_CHAT=1`: the AI SDK harness with pi under it, in the runner's own process and under its meter, talking to its worker only over signed frames on stdin and signed records on stderr ([the Assistant](fleet-chat.md)). It refuses no job; the Assistant's resident entry needs it. `verify-image.sh` runs one offline turn of the real harness on a loopback stand-in. `residentSubscription` (issue #1218) says a resident's runner runs on a ChatGPT or Claude subscription as a job's does: it reads `PI_SUBSCRIPTION_AUTH` and `PI_SUBSCRIPTION_ALLOWANCE_MICROS`, applies renewed leases from the credential drop, loads a Claude adapter only from the one root its verified snapshot names (never a staged package list), and ends the segment as its day hold spent when the allowance is reached. A model-side resident whose provider its worker binds to a subscription needs it with `subscriptionLease` and `credentialRefresh`, and is refused before its container starts without them (`image-capability`). It refuses no job. `verify-image.sh` checks it offline with the baked runner's own modules. `desk` (issue #1193) says the runner hosts a [starter's desk](starters.md#its-desk), the built-in `/desk <skill>` command: each cycle one turn made by pi-durable (pinned with pi, its state in the resident's `/state/desk`) on the runner's own model runtime, which the command checks the process meter covers first, so every call meets the cap, the guard and the entry's model list, and a page written to `/pages/page.json`. A resident whose command is `/desk` needs it, and is refused before its container starts without it (`image-capability`). It refuses no job: a job naming `/desk` refuses `command-unregistered`. `verify-image.sh` checks it offline: a metered and priced turn, a cap of 0 and a model off the list each refused before a request. `residentMessages` (issue #1266) says a resident's runner reads `PI_RESIDENT_MESSAGES=1`, offers `messages_read`, `message_reply` and `message_send` (a message's framed text to the model, never its raw text alone; each answer or message one entry of its `/pages/outbox.json`, kept whole by a rename, what its worker's answer settled dropped), and gives a desk its new messages framed and writes its replies through the same writer ([its messages](residents.md#its-messages)), proved by an offline smoke in `verify-image.sh`. A resident whose entry declares `messages` needs it, and is refused before its container starts without it (`image-capability`); an older runner refuses the variable as a config error. It refuses no job. `residentForgeRead` (issue #1263) says a resident's runner reads `PI_RESIDENT_FORGE_READ=1`, offers `item_text` (with an item, one `read` entry of its `/pages/outbox.json` through the same writer; with that entry's id, the item's framed text from `/inbox/items` once its worker wrote it, never its fields, or the word it was refused with), and lets a desk ask for up to 3 items a cycle and hands it each one that arrived framed ([an item's text](residents.md#an-items-text)), proved by an offline smoke in `verify-image.sh` that asks no forge: the container holds no forge token. A resident whose entry has `forgeRead` needs it, and is refused before its container starts without it (`image-capability`); an older runner refuses the variable as a config error. It refuses no job. `dispatcherWorkflow` (issue #789) says the runner offers a [workflow dispatcher](dispatchers.md#workflow-mode)'s step the `dispatcher_wait` tool, armed only from the reviewed waits the host writes as `/job/workflow.json` beside the read-only marker: it holds a call to those waits, writes the accepted call as `/outbox/wait.json`, ends the run, and puts the file's sha256 on the signed exit line as `waitDigest`. A workflow step needs it with `watch` (its read-only investigation path) and `exitAuth` (the signed line that proves its wait), and is refused pre-spend without any of them (`job-image-dispatcher-workflow-unsupported`). `verify-image.sh` checks it offline with the baked modules. `dispatcherStarts` (issue #1268) says that tool also takes the [starts a person listed](dispatchers.md#what-its-steps-may-start) and one proposed schedule, from a workflow file of version 2. A step of a dispatcher that has either needs it too, and is refused the same way. `verify-image.sh` checks it offline. | loud, pre-spend (`exitAuth` alone is **silent**: it refuses nothing, and a missing one only means the exit line is read unsigned) |
| Label `dev.pi-dispatch.net-binaries` = the binaries that may need the network, at their real paths (issue #683) | Read by a venue whose egress policy names executables rather than hosts alone (OpenShell, issue #684). Each entry must be a regular file at its own real path: a policy naming a symlink or a moved binary matches nothing, and the job loses the network with no word why. `verify-image.sh` checks every entry. An image without it is refused on such a venue | loud |

The two list labels have **opposite polarities**, deliberately: `forges` excludes, so no claim excludes
nothing and an unlabelled image is admitted everywhere; `capabilities` includes, so no claim includes nothing
and an unlabelled image is refused every replica, command or tool-excluding job. One rule underlies both, that an image declaring
nothing gets no benefit of the doubt about what it contains, and neither costs an ordinary job anything.
`image/Dockerfile` declares all of them, so a layer built on top of it inherits them.
The derived recipe below adds the separate [`display`](#graphical-applications) capability for live graphical
verification. The shipped image does not declare it, and it adds no job admission requirement.

**`mergePolicy` (issue #908).** An enabled `run.mayMerge` job needs this capability. It proves that the runner
reads the worker-written `merge-policy.json` input before loading project code and selects the fixed standing-rule
variant that permits landing the job's own change through the forge's requirements. Without it, the worker refuses
that job before spending (`job-image-merge-policy-unsupported`). A job without the opt-in keeps the original
`HARD_RULES.md` bytes and needs no new capability. The image verification exercises both modes through the actual
pinned loader, and malformed input must refuse. Rebuild derived images before enabling the setting, following
[the upgrade guide](upgrading.md#533-trigger-merge-permission).

**`mergeReview` (issue #834).** A merge grant's review needs this capability. It proves that the runner reads the
worker-written `merge-review.json` input before loading project code, registers the `merge_verdict` tool only then,
and writes one verdict for the head the worker named. Without it, the worker refuses the review before spending
(`job-image-merge-review-unsupported`), and the merge gate leaves the pull request for a person. A job that is no
review needs no new capability. See [merge grants](merge-grant.md#a-second-agents-review).

**`reviewFindings` (issue #1310).** A review's findings need this capability. It says the runner reads `merge-review.json`
version 2, and that its `merge_verdict` then takes `findings`: at most 10, each a short key of lowercase letters, digits and
dashes up to 40 characters and one line up to 300, written beside the verdict. It is NOT a gate: an image without it is handed
version 1, which it reads as before, and its verdict names no finding, which is never sent back to the job. `verify-image.sh`
records one verdict with a finding offline and refuses a key off its shape and an eleventh finding. See
[a review after the checks](triggers.md#a-review-after-the-checks).

**`mcpSignIn` (issue #1264).** A job that names an MCP server its host is [signed in to](mcp.md#sign-in-to-a-server) needs this
capability, with `credentialRefresh` and `idleWatch`. It says the runner takes the server's access token out of the environment
before a tool can inherit it, sends it to that server alone, and uses the renewed one from the next request on. It IS a gate:
without it the job is refused before anything is spent (`job-image-mcp-sign-in-unsupported`). `verify-image.sh` runs the runner's
own transport and renewal offline.

**`notePropose` (issue #1317).** A job whose trigger has `run.proposeNotes` needs this capability. It says the runner offers `note_propose` and writes
`/outbox/notes.json` ([notes a run proposes](knowledge.md#notes-a-run-proposes)). It IS a gate: without it the job is refused before anything is spent
(`job-image-notes-unsupported`), since an older runner would ignore the switch. The image of a resident whose entry has `proposeNotes` needs it too, or its start is refused
(`image-capability`). `verify-image.sh` finds both variables and the tool in the baked runner.

**`reviewFinishLine` (issue #1568).** A review that judges by the lines a task is [done by](work.md#when-a-task-is-done) needs this capability.
It says the runner reads `merge-review.json` version 3, which says how many lines there are, and that each finding of `merge_verdict` then
says in `holds` what it holds the change back for: the number of a line, `breaks`, `security` or `safety`, or `outside`, which holds
nothing back. The tool refuses a rejection nothing holds and an approval something does. It is NOT a gate: an image without it is handed version 2 and no lines, and
reviews as before. `verify-image.sh` tries both refusals offline and records one rejection with an outside finding.

**`reviewMissingTest` (issue #1573).** A review that says whose [a missing test](follow-ups.md#a-test-nobody-ran) is needs this capability.
It says the runner reads `merge-review.json` version 4, and that a finding of `merge_verdict` may then say `test`: `pipeline` for a test the
checks can run, `person` for one only a person can do. Either holds the change back, so the tool refuses an approval beside one. It is NOT a gate: an
image without it names no such test and reviews as before. `verify-image.sh` records one of each offline.

**`mergeVerdictPerson` (issue #1315).** A merge grant's review that may say [a person should look](merge-grant.md#a-second-agents-review) needs this capability. It says the runner reads
`merge-review.json` version 5, and that `merge_verdict` then takes a third verdict, `person`, with a `reason` and no finding. It is NOT a gate: an image without it reviews with approve and reject, as before.
`verify-image.sh` records one offline and tries the refusals.

**`reviewProof` (issue #1699).** A review that says what proves each line of [Done means](work.md#when-a-task-is-done) needs this capability. It says the runner reads `merge-review.json` version 6, and that
`merge_verdict` then asks for `proof`: for each line that is true a test, a check, or where the reviewer read it. It is NOT a gate: on an image without it a line is true without a proof. `verify-image.sh` records one verdict offline
and tries the refusals.

**`mainVerdict` (issue #1581).** [A test of main after a merge](triggers.md#after-a-merge) needs this capability. It says the runner reads `PI_MAIN_CHECK`, the commit the job tests (40 hex digits,
only beside a session file and an exit key), and offers `main_verdict` for it. pi calls it once with `passed`, or with `failed` and 1 to 10 lines of what does not work, and a run that completes names the file it
wrote that in on its signed exit line. A test on an image without it is refused before anything is spent (`job-image-main-check-unsupported`). No other job needs it. `verify-image.sh` says one offline.

**`mainParts` (issue #1668).** A test of main that says a word of each [part of its project](progress.md) needs this capability. It says the runner reads `PI_MAIN_PARTS`, a JSON list of at most 10
`{ "id", "name" }` that only stands beside `PI_MAIN_CHECK`, and that `main_verdict` then takes `parts`: for each `works`, `broke` with `what` in one line, or `not-tested`. A part it leaves out is not tested, and
`passed` with a part that broke is refused. It is NOT a gate: an image without it tests main as before, and the Progress page says that the image needs an update. `verify-image.sh` says one offline.

**`protectedChange` (issue #1571).** A trigger whose `gates` name [`protected-change`](merge-grant.md#changes-to-protected-files) needs this capability.
It says that `request_approval` takes `patch`, refuses one of a file that is not protected, and hands the rest over in the signed approval file. A job with that gate
on an image without it is refused before anything is spent, as one with any gate is on an image without `approvalGates`. `verify-image.sh` tries both offline.

**`questionPause` (issue #1567).** A run that [waits in its sandbox](questions.md#a-sandbox-that-waits) for an answer (`run.pauseHours`) needs
this capability, with `exitAuth`. It says the runner stays inside `await_human_input` once it has written its question: it prints one signed
`waiting` line with what the run used so far, takes the answer from a read-only file that names that very wait, and counts the wait on
none of its clocks. A container started after a sleep opens the same transcript and takes the answer as that call's result. It is NOT a
gate: an image without it ends the run at its question as before, and the page says why. `verify-image.sh` runs one wait offline:
the run is frozen, gets its answer and goes on.

**`folderQuestions` (issue #1474).** A run on a [task on a folder](work.md#a-task-with-no-forge) may ask a person where the image declares this. It says the runner takes `local`, a folder's task, in
`PI_REQUEST_FIELDS`, where an older one stops with a configuration failure. It is NOT a gate: with an image without it nothing is refused, pi is told that nobody can answer, and it stops and writes what it needs. `verify-image.sh` hands
the baked runner such a request offline.

**`taskDraft` (issue #1358).** A [draft of a task](work.md#a-draft-by-pi) needs this capability, with `exitAuth`. It proves that
the runner reads the worker-written `task-draft.json` input and makes a draft's few calls itself, with no pi session and no tool, under the job's cap.
Nothing of the repository is an instruction there (no `AGENTS.md`, no `.pi/SYSTEM.md`, no skill, no extension, no package): what its files say stands in a fence, as
data. The runner names the draft on its signed exit line. Without it, the worker refuses the draft before spending
(`job-image-task-draft-unsupported`). No other job needs it.

**`taskDraftPictures` (issue #1697).** The runner reads version 2 of `task-draft.json`, the draft of a task with [pictures](work.md#pictures-with-a-task), each a file beside it. It shows
them to a model that can look at them, as many as fit in the job's cap, and the draft says how many. It is NOT a gate: on an image without it the draft is made from the words, and New task
says so. `verify-image.sh` makes one offline.

**`fixDraft` (issue #1314).** A [drafted fix](zero-touch.md#let-pi-draft-the-fix) needs this capability, with `exitAuth`. It proves that the runner reads the
worker-written `fix-draft.json` input and asks one model for one sentence, twice at most, with no pi session and no tool, under the job's cap. What the
runs asked stands in a fence, as data. Without it, the worker refuses the draft before spending (`job-image-fix-draft-unsupported`). No other job needs it.

**`partsDraft` (issue #1668).** [Proposed parts of a project](progress.md#let-pi-propose-them) need this capability, with `exitAuth`. It proves that the runner reads the
worker-written `parts-draft.json` input and asks one model for a list of parts, twice at most, with no pi session and no tool, under the job's cap. The folder names, labels and
READMEs stand in a fence, as data. Without it, the worker refuses the job before spending (`job-image-parts-draft-unsupported`). No other job needs it.

**`goalsDraft` (issue #1674).** [pi's look at your goals](goals.md#let-pi-organise-them) needs this capability, with `exitAuth`. It proves that the runner reads the
worker-written `goals-draft.json` input and asks one model for a list of changes, twice at most, with no pi session and no tool, under the job's cap. Goals and task titles
stand in a fence, as data. Without it, the worker refuses the look before spending (`job-image-goals-draft-unsupported`). No other job needs it.

**`planDraft` (issue #1707).** A [draft of a goal's tasks](work.md#let-pi-draft-a-goals-tasks) needs this capability, with `exitAuth`. It proves that the runner reads the
worker-written `plan-draft.json` input and asks one model for a list of tasks, twice at most, with no pi session and no tool, under the job's cap. The goal, the folder names
and the READMEs stand in a fence, as data. Without it, the worker refuses the draft before spending (`job-image-plan-draft-unsupported`). No other job needs it.

**`stepsDraft` (issue #1743).** [New steps for a request](questions.md#ask-pi-for-the-steps) need this capability, with `exitAuth`. It proves that the runner reads the
worker-written `steps-draft.json` input and asks one model for the steps, twice at most, with no pi session and no tool, under the job's cap. The request, the files its steps
name and the issue stand in a fence, as data. Without it, the worker refuses the job before spending (`job-image-steps-draft-unsupported`). No other job needs it.

**`commandSource` (issue #1848).** A [command that writes a roadmap](roadmaps.md#a-command-that-writes-it) needs this capability: the runner takes the command from a staged
package or the deployment's own extensions, and refuses one that the repository registered (`command-not-deployment`). Without it, the worker refuses the job before spending
(`job-image-command-source-unsupported`). No other command job needs it.

**`loginAlone` (issue #1840).** pi's small jobs ask one model once, with no pi session: a look at the goals, a draft, a council, a check of a model pool. On a
[login of a plan](subscription-auth.md) they need this capability, and so does a watch rule's agent on a Claude login. It proves that the runner loads the package that
login signs in with, that one alone, and registers it before the call. Without it, the worker refuses the job before spending (`job-image-login-alone-unsupported`). A job that an API key pays for
does not need it, and neither does any ordinary job.

**`agentApart` (issues #1320 and #1842).** [Trying another agent](agents.md#try-another-agent) runs `/app/image/runner/agent-trial.mjs` in an image the worker builds from this one, and `agent-holder.mjs` beside it as user 64321, which the worker starts with the runtime's own `exec`: a user apart, for that agent alone. The job image holds no such agent. It takes the place of `agentTrial`. No job asks for this label:
without it a trial is refused, and nothing else changes.

**`sandboxLayout` and the WORKDIR (issue #683).** `sandboxLayout` says the runner reads `PI_JOB_LAYOUT` and, under
`sandbox`, finds every job path under `/sandbox`, and that the image carries `/opt/pi-dispatch/pi-landlock`, the write
confinement a venue that copies the job's files starts the runner through. Only such a venue (OpenShell) needs it;
there an image without it is refused pre-spend (`job-image-sandbox-layout-unsupported`). The shipped image's WORKDIR
is `/sandbox` for that venue's sake. On Docker and Podman the worker's argv carries `--workdir=/workspace`, so a job
there starts in its workspace whatever your image's WORKDIR says. An image built `FROM` this one keeps both.

The isolation itself is *not* on this list, and deliberately so: `--cap-drop=ALL`, `no-new-privileges`, the
memory/cpu/pids/shm limits and the mounts (up to five: `/job:ro`, `/workspace`, `/outbox` on local jobs,
`/session` on an armed resume, `/opt/pi-global:ro` when an overlay is configured) are all applied by the
**worker's `docker run` argv**, so they hold for any image you name. Nothing an image contains can weaken
them. What an image decides is what is *inside* the box, not what the box can do.

## Verify it

```bash
./image/verify-image.sh my-python:1.2.0
```

That script is a **superset** of this checklist, and it is the same definition CI runs against the image this
repo builds, so the script and the gate cannot drift apart. Beyond the rows above it also asserts that `bash`
is present (`pi-dispatch sandbox` re-opens a finished run with `--entrypoint bash`, and `TMOUT` is a bash
feature), that `gh`, `glab` and `tea` are on PATH, that the `dev.pi-dispatch.forges` label matches the CLIs
actually installed, and that `dev.pi-dispatch.capabilities` matches what the image bakes (for `anyUid`, by running as uid 4242; for `costCap`, by running a job with a fake key and no network under a cap of 0, which must stop with `cost-cap` before its first call; for `modelPolicy`, by running the same kind of job with a model list that lacks its model, which must stop with `model-not-allowed` before its first call; for `exitAuth`, by handing that job a key on stdin and checking the MAC on its exit line, checking the entrypoint runs `/opt/pi-dispatch/runner-node`, and checking that a child of that node cannot read its `/proc` entries; for `mcp`, by running the same kind of job with a stub stdio server in `/job/mcp.json`, which must connect before the job stops with `cost-cap`; for `mcpSignIn`, by sending requests through the runner's own transport with no network, where the token must reach its one server, change with the renewed one, and be in no tool's environment; for `forgeMcp`, by running both wrappers as the job user with no network, where each must answer an MCP `initialize` and `tools/list` showing no merge or approval tool and refuse a call to each withheld one, and github-mcp-server must print its release version; for `steer`, besides finding `PI_STEER` and the inbox module in the baked runner, by mounting a fixture directory at `/inbox`, where a write must succeed without `:ro` and a planted file and a delete must both leave the directory unchanged with `:ro`). Those run-based proofs are
the ones worth knowing about: **a label must not lie**, because the worker trusts it pre-spend.

**Run it on the machine that holds the image.** That is not a limitation to work around, it is the only
place the check means anything: jobs launch with `--pull=never`, so the images pi-dispatch can actually run
are exactly the ones on the worker's own host. A CI runner somewhere else has no access to them, which is
why this is a script rather than a button in the Actions tab.

It checks the **CORE** half — what any image must satisfy to be nameable in `run.image`. CI adds **RUNNER**
assertions on top, and those are deliberately *not* in the script: they pin properties of the runner this
repo ships (its exact refusal strings, a path under `/app`) and a conformant image built another way has no
reason to satisfy them.

Three rows of the table above it deliberately **cannot** check, and it says so when it finishes: that the pi
version inside matches the pin, that the entrypoint honours the exit-code protocol on every path, and that
the loader flags carry the posture you expect. Running a container can observe behaviour, not intent.

## Graphical applications

A job can run a headed Chromium application on a virtual display, including browser automation and screenshots.
The optional `display` image capability means **headed Chromium with Xvfb and a deterministic rendering probe**.
It does not promise GPU acceleration, a desktop session, or compatibility with every Electron application.
Ordinary headless Playwright already works in the shipped image and needs no virtual display.

The shipped image already contains Chromium, its pinned Playwright, Xvfb and fonts. It does not include `xauth`,
which `xvfb-run` normally requires. This recipe uses Xvfb's `-displayfd` readiness pipe instead: `pi-display`
allocates a private display, waits until it is listening, sets `DISPLAY` for its child, and removes the display
and the child's process group afterwards. Xvfb listens on no TCP port. The job's entrypoint stays the runner;
the flow or repository's test command calls the wrapper when it needs a display.

From a checkout of pi-dispatch, with the base already present on the worker's machine:

```sh
node image/build-display.mjs ghcr.io/edgehero/pi-job:5.3.3 pi-job:display
node .github/scripts/display-smoke.mjs pi-job:display ./display-chromium.png
./image/verify-image.sh pi-job:display
```

`image/Dockerfile.display` is the complete derived-image recipe. The builder inspects the base, builds through
a temporary local tag of that exact image ID, preserves its capability labels and appends `display`. It removes
the temporary tag afterwards. It installs no package at job time. On rootless Podman, run the builder **as the
worker account**, adding `podman` as its third argument, with the base in that account's store. Use `podman` as
the smoke command's third argument too. Build a named product release or digest deliberately; a rebuild is how
the derived image picks up base fixes.

Select it with the existing `run.image`. Inside the job, a typical command is:

```sh
pi-display npm run test:e2e
# Or inspect the known fixture independently of your own suite:
pi-display-probe /workspace/display.png
```

For Playwright API code, use `chromium.launch({ headless: false, chromiumSandbox: false })`. The CLI's
`PLAYWRIGHT_MCP_SANDBOX=false` setting is already baked into the base, but that CLI environment variable is not
a substitute for an API launch option. Direct Chromium and Electron launches need `--no-sandbox`. This disables
the application's inner sandbox: compromised rendered content has the job user's access inside the container.
The container remains the boundary. Keep capabilities dropped, no-new-privileges, the runtime's seccomp policy,
non-root execution and the existing resource bounds. No host display mount, published port, GPU device,
`--ipc=host`, extra capability or per-trigger security exception is needed for the measured Docker recipe.

**Electron variant.** The separate example adds GTK 3 and Electron **39.2.7**. It inherits `display`; doctor
still checks Chromium, so run the Electron fixture too when changing that runtime:

```sh
docker build --pull=false -f image/Dockerfile.display-electron \
  --build-arg BASE=pi-job:display -t pi-job:display-electron .
node .github/scripts/display-smoke.mjs pi-job:display-electron ./display-electron.png local electron
```

For your application's own Electron version, pin it in your build and test it separately. The fixture launches
through Playwright's `_electron.launch({ chromiumSandbox: false, ... })`; a direct launch is
`pi-display /path/to/electron --no-sandbox /path/to/app`. Keep application-specific test orchestration in the
flow or repository. The wrapper returns the application's status, 70 when the display cannot start or dies,
127 when the requested command cannot start, and 143 when interrupted.

**Size and rendering.** Start with the default job size, **4 GiB and CPU size 2**, and one browser at a time.
Docker and Podman use CPU size as a weight, not a two-core ceiling. At this size a job may have 512
processes and threads ([more memory gives more](sizing.md#how-many-processes-a-job-may-have)); `/dev/shm` is
half the job's memory, at most 1 GiB, and counts toward the same memory limit. On Docker 29.8.2 / Linux arm64,
the offline Chromium fixture peaked at 878 MiB and 135 tasks; Electron at 260 MiB and 115 tasks (cgroup v2
`memory.peak` and `pids.peak`, including cache and the probe, without pi or your dev server). These are observations,
not minimum sizes or a guarantee for a suite. Size the project for the runner, dev server and browser together;
limit test parallelism explicitly using `PI_JOB_SIZE_CPUS` where appropriate ([sizing.md](sizing.md)).

The pinned Playwright adds `--disable-dev-shm-usage` for both Chromium and Electron. These measurements therefore
use its `/tmp` fallback and **do not prove** a suite using `/dev/shm` fits. Increasing memory above 2 GiB does not
increase `/dev/shm` above 1 GiB. Reduce concurrent pages, use the tested fallback, or measure the workload. No GPU
is passed through; the fixture proves software-rendered text and page interaction, not WebGL or video acceleration.

**Doctor.** `pi-dispatch doctor --live` checks every distinct configured image/venue pair declaring `display`,
including `run.image` overrides, in that venue's image store. It runs at the **deployment default size**, printed
with the result, not every project's size. Its job-user decision is made for that image. It uses the worker's
container builder, fixture mounts, an empty host-provided environment and no network or credentials. It clicks a
local page, waits for the changed state, checks decoded PNG colors and text-region contrast, and verifies the PNG's
size and digest on the host after stopping the container's writers. A browser exiting zero or a nonempty file is insufficient. This detects a blank image;
it does not perform OCR or certify the appearance of your own application. The image remains trusted code.

Plain doctor starts no display probe. An image without the capability is not probed. A declared display that
fails makes doctor exit 1; an unavailable venue is explicitly unverified. Doctor removes the PNG with its fixture;
the smoke commands above save a copy for you to inspect, and CI uploads its screenshots as artifacts. The default
image does not advertise `display`, so enabling the recipe is an explicit image choice.

| Venue | Evidence and limits |
|---|---|
| Docker (`local`) | Chromium and Electron verified on Docker 29.8.2, Linux arm64 (OrbStack), and on the Linux amd64 [required image CI lane](https://github.com/edgehero/pi-dispatch/actions/runs/44182259226/job/134389555366). Both PNG artifacts were inspected for legible text. Removing Xvfb produces the named failure. |
| Native rootless Podman (`podman`) | Headed Chromium verified on Podman 4.9.3, Linux amd64, with a worker uid of 1234 ([CI measurement](https://github.com/edgehero/pi-dispatch/actions/runs/44182259244/job/134389381228)). The same doctor probe uses `buildPodmanRunArgs`, the decided uid, keep-id, resource bounds and private mount relabelling. The PNG artifact was inspected for legible text. Electron is not measured on this venue. |
| Rootful Podman through its Docker API (`local`) | Uses the local builder and doctor probe. Not measured for graphical applications here; run doctor on that host. |
| OpenShell (`openshell`, `openshell-bind`) | **Unsupported on pinned OpenShell 0.1.4.** Both actual adapters fail with `display-start-failed` and Xvfb's `XKB: Failed to compile keymap` ([CI measurement](https://github.com/edgehero/pi-dispatch/actions/runs/44182259319/job/134389382798)). The advisory lane checks this specific restriction in both modes. Doctor reports `venue-not-probed` for a declaring image; a Docker result does not attest to OpenShell. |

OpenShell 0.1.4's [child seccomp filter](https://github.com/NVIDIA/OpenShell/blob/v0.1.4/crates/openshell-sandbox/src/linux/child_seccomp.rs)
unconditionally denies `setgid` and `setuid`, including calls that keep the current identity. Xvfb's keymap
compiler launcher calls both before executing `xkbcomp`, and exits when either is denied. Reproducing those two
denials locally gives the same XKB failure; the CI fixture also checks the identity-preserving calls return
`EPERM`. This is a vendor restriction, not a missing font, CPU limit or writable-directory setting. There is no
per-trigger setting that lifts it. A vendor change permitting safe identity-preserving calls would need a fresh
graphical measurement; disabling seccomp is not part of this recipe. OpenShell also does not use the
Docker/Podman argv builder, so their shared-memory and pid figures cannot be assumed there.

| Symptom or probe reason | What to check |
|---|---|
| `display-start-failed`, or wrapper exit 70 | Xvfb is present and executable, its display socket can be created under `/tmp`, and the job has process/memory headroom. The wrapper waits for readiness for at most ten seconds. |
| `probe-missing` | The image declares `display` but lacks the executable `pi-display-probe`; rebuild the complete recipe. |
| `browser-start-failed` | Browser binary and shared libraries, readable browser cache, writable home and launch options. Sandbox errors require the inner `--no-sandbox` option, not changes to container privileges. |
| `page-check-failed` | The browser started but page interaction or viewport setup failed. Test the deterministic fixture before the application's suite. |
| `screenshot-invalid`, `probe-result-invalid` | The PNG or bounded result is missing, malformed, too large or inconsistent. A successful process exit is not a rendering pass. |
| `screenshot-blank`, `text-not-rendered` | The expected rendered regions or text contrast are absent. Check fonts and rendering; inspect the saved smoke image for tofu glyphs or unreadable text. |
| `probe-timeout` | Display/browser hung or the job lacked resources. Check task and memory pressure before increasing a timeout. |
| Browser crash, SIGBUS or page closed under load | Possible shared-memory exhaustion, but not proof of it. Check `/dev/shm` usage and whether the application's flags use Playwright's `/tmp` fallback. |
| Exit 137, OOM evidence, or process/thread creation refused | Check the container's memory events and pid bound. Increase the existing project memory size or reduce suite parallelism; do not remove the bounds. Exit 137 alone does not prove OOM. |
| `container-start-failed`, `probe-infrastructure-failed`, `venue-not-local` | No rendering verdict was obtained. Check runtime availability, job-user eligibility and fixture access on the worker's own host. |
| `probe-cleanup-failed` | The container could not be removed. The host does not read its screenshot and retains the fixture until the container is gone; follow the printed cleanup command. |

## Wire it up

1. **Build or pull it on the machine running the worker.** Jobs launch with `--pull=never`, so the worker
   will **never** fetch an image at job time. This is on purpose: an image name is per-trigger config, and
   a typo must not become a silent pull-and-execute of whatever answers to that name in a registry.
   `pi-dispatch up` will do the pull for you (consent prompted per action), but **only for the deployment
   default**, and only when it is absent. With `PI_JOB_IMAGE` unset that is `ghcr.io/edgehero/pi-job:latest`,
   tagged `pi-job:latest`. With `PI_JOB_IMAGE` set (in your shell or in `.env`), it is exactly the image that
   names, pulled under that name with no tag, and `up` prints which image it checked. A short name with no
   registry host (`pi-job:2.1.0`, `my-job:dev`) is never pulled, since a public registry would answer for it,
   and neither is a `localhost/` name, which is one built on the host: build or `docker tag` it on the host, or
   set `PI_JOB_IMAGE` to a registry-qualified name. It never pulls a
   trigger-named `run.image`, and `doctor --fix` does not offer to either. Each custom image is a per-flow
   trust posture you chose, so fetching it stays yours.
2. **Name it** in `triggers.json` as `run.image`.
3. **Check it**: `pi-dispatch doctor` lists every distinct image your triggers name, fails on one that is
   not present, and warns on one whose entrypoint does not look like the runner. It looks in the store the
   trigger's jobs start from: the Docker daemon's for `local`, and this account's own Podman store for the
   `podman` venue ([podman.md](podman.md)).

If the image is missing when a job is picked up, the job is refused **before** it costs anything — no
credential minted, no repo cloned, no budget slot burned — and the refusal names the tag.

Naming an image is an edit to the reviewed `triggers.json`. Neither the `/dispatch` panel nor any
model-callable tool will make that edit for you; the panel shows which image a trigger runs and nothing
more.

## What this project does not check for you

Presence, plus the three declarations an image makes about itself. Nothing computes a conformance **verdict**
from an image's contents at job time, and existence is not conformance. The exceptions are narrow and worth
naming so the boundary is legible: the pre-spend preflight reads those three labels, `doctor` sniffs an
image's entrypoint and warns when it does not look like the runner's `entrypoint.sh`, and `verify-image.sh`
(which you run yourself, on the host, deliberately) does start containers and grep the baked `HARD_RULES.md`.
Only the first of those three is on the job path, and it reads **labels**, not contents. An image you build
carries its own pi version, its own runner, its own guardrails floor and its own loader posture, and a label
is the image's **claim** about the first three, never a measurement of them. See `OQ-012` in
[`specs/open-questions.md`](../specs/open-questions.md) for the honest statement of that gap and what would
close it. Reporting a conformance verdict that had not actually been computed would be worse than reporting
none.

Managed forks require the `fork` image capability. The worker refuses an older image before spend as `job-image-fork-unsupported`. This capability covers `PI_FORK_ENTRY`, `PI_FORK_POSITION` and `PI_THINKING_LEVEL`; the image verification runs the baked branching module against an offline session fixture.

A trigger's `run.thinkingLevel` ([triggers](triggers.md#thinking-level)) requires the `runThinkingLevel` capability
(issue #1409). The runner reads `PI_RUN_THINKING_LEVEL`, hands it to pi, which runs the attempt's model at the nearest
level that model has (never refusing it, unlike a fork's `PI_THINKING_LEVEL`), writes the level onto a resumed transcript
when it differs, and puts the level the session started at on its signed exit line for the run record. An image without
the capability would run the job at pi's default, `medium`, so the worker refuses it before spend as
`job-image-run-thinking-level-unsupported`. A fork's own level needs `fork` alone. The image verification runs the baked
parser and pi's clamp offline.

`approvalGates` declares the terminating `request_approval` tool and persisted decision replay. Gate jobs also require `exitAuth` so only authenticated runner metadata can park an approval. See [approval gates](approval-gates.md).

## pi 1.5.0 upgrade (issue #796)

This image pins pi 1.5.0. Deploy a job image built with pi 1.5.0 together with the updated worker, the image first
([the order](upgrading.md#the-order)); updating host pi alone does not change queued jobs' image. Three things change with pi 1.5.0:

- **Tool arguments are converted.** pi 1.5.0 validates a plain JSON Schema tool with TypeBox's full conversion, so a wrong
  type is quietly changed: `2.7` to `2`, `null` to `"null"`, one object to a one-item array. Every tool the runner defines
  refuses a wrong type before that happens and tells the model, so it can try again (`image/runner/src/exact-arguments.mjs`).
  **MCP tools are not guarded:** their schemas belong to their servers, so a job's MCP tool now receives the converted value.
- **OpenRouter costs are billed totals.** See [costs](costs.md#how-to-read-the-numbers). A job on a BYOK key now counts its
  upstream inference against the cost cap.
- **59 catalog models are gone and 58 are new.** A trigger whose `watch.decide` names a removed model now refuses the
  triggers file, and a job asking for one fails as for any unknown model. Check triggers and agents naming: Radius `gpt-5.5`, `gpt-5.4`, `gpt-5.4-mini`, `gpt-5.3-codex`; OpenRouter
  `openai/o1`, `openai/o3-mini`, `openai/o4-mini`, their `-high` variants, `openai/gpt-3.5-turbo` and `openai/gpt-4-turbo`.
  The rest are on Azure, Google, Hugging Face, Mistral, NVIDIA, OpenAI (`gpt-realtime-2.1`), OpenCode, the Vercel AI Gateway
  and other OpenRouter entries. `pi --list-models` on the image lists what is left.

A staged package whose `pi` object holds only metadata (`changelogPath`, a gallery image) now loads its `extensions/`,
`skills/`, `prompts/` and `themes/` folders; before 1.5.0 it loaded nothing. Doctor's skill lines follow the same rule.

A person who opens pi by hand in a sandbox runs it without `PI_OFFLINE`, as on 1.4.0: pi's model catalog refresh, version
and package checks and install ping are attempted, inside whatever the sandbox's [egress](sandbox.md#egress) allows. Set
`PI_OFFLINE=1` in that shell to turn them off. Jobs always run with it set, so nothing in a job installs or updates anything.

## pi 1.4.0 upgrade (issue #693)

Deploy a job image built with pi 1.4.0 together with the updated worker;
updating host pi alone does not change queued jobs' image. Verify the image digest and its conformance
checks before replacing your deployment's pinned image. The release notes must name pi 1.4.0.

The worker sets `PI_CODEMODE_MAX_WORKERS` from each job's resolved memory: one worker per 512 MiB,
rounded down, with a minimum of one. The default 4 GiB job gets eight; project memory overrides change
that count. Doctor displays the deployment default. This reserves at least half the memory outside
codemode's 256 MiB QuickJS heaps as a sizing heuristic; worker RSS can be larger, child pi processes have
separate pools, and the container remains the hard memory limit. Scripts can wait up to 60 seconds for
a worker, counted against their timeout. Trigger secrets and forwarded host settings cannot override
the count.

Beside it, every job carries its own size: `PI_JOB_SIZE_CPUS` (its CPUs rounded up to a whole number) and
`PI_JOB_SIZE_MEMORY_MIB` (issue #865). A CPU count read inside the container is not the job's size:
`nproc` reads the whole runtime on every venue, and with the job image's Node, on cgroup v2,
`os.availableParallelism()` reads the container's CPU limit rounded down, which on Docker and Podman is
the host's CPU ceiling (the same for every job) and on OpenShell is the size itself. Under one CPU (`0.25`
to `0.99`, which on OpenShell is the size) or on cgroup v1 it reads the whole runtime too. So an image or
a flow that sizes a worker pool (jest's `--maxWorkers`, vitest's `VITEST_MAX_FORKS`, `make -j`) should
read `PI_JOB_SIZE_CPUS` instead
([sizing](sizing.md#how-many-cpus-a-jobs-tools-see)). Both are information: the container's limits are
the bound, and trigger secrets and forwarded host settings cannot set either.

The overlay validator also accepts pi 1.4.0's `compat.imageInput` (`assets`, `images`, or
`state-image-urls`) and boolean `compat.sendImageOptInHeader`, and pi 1.5.2's booleans
`compat.requiresNonNullAssistantContent`, `compat.requiresToolsWithToolHistory` and `compat.supportsMessageThreads`
and `compat.promptCacheKeyMode` (`auto`, `enabled`, or `disabled`), with the types pi checks. Summary cost-cap behavior and Radius's
named refusal are documented in [costs](costs.md#pi-140-summaries-and-radius); resumed tool loadouts are
in [sessions](sessions.md#tools-on-resume).


## Watch isolation capability

`watch` declares the stricter watch loader, explicit read-only tool registry and deterministic classifier path. A
watch job on an image without it refuses before spend. `verify-image.sh` checks the real image with network disabled
and a zero dollar cap: a workspace extension's module body must never execute, only read/grep/find/ls and the trusted
board proposal tool are active, and a deterministic classifier writes its aborted result after the cost guard refuses
its first call. Neither probe calls a provider. The worker separately owns the read-only workspace mount. See
[Watch findings](watch.md).


## Model relay capability

`modelRelay` declares a runner that sends pi's model calls to [the model relay](model-relay.md) of the machine. Where a job's key goes through the
relay, an image without it is refused before spend (`job-image-model-relay-unsupported`), since every one of its calls would fail. An image built
on this release's has it. `verify-image.sh` runs a whole job against a stand-in relay: the key is nowhere in the container, and each call
carries the job's token.

## Questions capability

`questions` (issue #917) declares that the runner reads `PI_AWAIT_INPUT=fresh`, offers `await_human_input` with its `key`,
`cue`, `options` and `question` arguments and the `withdraw_question` tool, and at a completed exit writes
`question.json` beside its session file with its digest (`askDigest`) on the signed exit line. A fresh-mode question
([questions](questions.md)) needs it and `exitAuth`, or its job is refused before spend
(`job-image-questions-unsupported`): an older runner refuses `fresh` as a config error, and the digest is trusted only
on a signed line. `verify-image.sh` checks the baked runner carries the withdraw tool, the fresh mode and the digest.

The request fields (issue #1238) need no capability of their own: the runner offers them on `await_human_input` and
`request_approval` only when its worker writes `PI_REQUEST_FIELDS` (the job's forge as `{ kind, base, repo }`, refused
without `PI_AWAIT_INPUT` and `PI_QUESTION_CHOICE`), and an older runner ignores the variable and offers the tools as
they were. With it, the tools' schemas carry the fields' types and the tool judges every bound itself, one refusal
naming them all ([approval gates](approval-gates.md#a-request-that-explains-itself)); a parked approval writes
`approval.json` beside its session file and its digest (`approvalDigest`) on the signed exit line. A question's
`summary` (issue #1356) needs none either: the runner offers it on `await_human_input` only when its worker also writes
`PI_REQUEST_SUMMARY` (`1`, refused without `PI_REQUEST_FIELDS`), and an older runner ignores the variable. Images in a
request's details (issue #1405) need none either: the runner offers `images` on both tools only when its worker also
writes `PI_REQUEST_IMAGES` (`1`, refused without `PI_REQUEST_FIELDS`), and checks names, counts and captions alone; the
worker judges the files once it has kept them. A [To do](questions.md#a-to-do) (issue #1470) needs none either: the runner
offers cue `action` with options `todo` on `await_human_input` only when its worker also writes `PI_REQUEST_TODO` (`1`,
refused without `PI_REQUEST_FIELDS`), and an older runner ignores the variable. A [set of questions](questions.md#a-set-of-questions)
(issue #1566) needs none either: the runner offers `questions` on `await_human_input` only when its worker also writes
`PI_REQUEST_QUESTIONS` (`1`, refused without `PI_REQUEST_FIELDS`), and an older runner ignores the variable. What a person
[settled](questions.md#what-is-settled) (issue #1568) needs none either: the runner refuses a question on it, and offers `changed`,
only when its worker also writes `PI_REQUEST_SETTLED` (`1`, refused without `PI_REQUEST_FIELDS`). [What pi tried first](questions.md#what-pi-tried-first) (issue #1745)
needs none either: the runner offers `tried`, and `egressHosts` and `changed` on a To do, only when its worker also writes `PI_REQUEST_TRIED` (`1`, refused without `PI_REQUEST_TODO`). It reads the list from `settled` in
`/job/event.json`; an older runner ignores both. [Hosts a question asks to reach](questions.md#hosts-it-asks-to-reach) (issue #1416)
need none either: the runner offers `egressHosts` on `await_human_input` only when its worker also writes `PI_REQUEST_EGRESS` (`1`, refused
without `PI_REQUEST_FIELDS`), and an older runner ignores the variable. [What a question rests on](questions.md#what-it-read) (issue #1706)
needs none either: the runner offers `read` on `await_human_input` only when its worker also writes `PI_REQUEST_READ` (`1`, refused
without `PI_REQUEST_FIELDS`), and an older runner ignores the variable. [A table in a request](questions.md#a-table-in-a-request) (issue #1704) needs none
either: the runner offers `table` in the details of both tools only when its worker also writes `PI_REQUEST_TABLES` (`1`, refused without `PI_REQUEST_FIELDS`), and an older
runner ignores the variable.

The lines a task is [done by](work.md#when-a-task-is-done) (issue #1568) need none either: the runner offers its tool `done_means` only when
its worker also writes `PI_DONE_MEANS` (`1`, only beside a session file and an exit key), on an issue where nobody wrote them. pi calls it once with 1 to 8
lines, and a run that completes names the file it wrote them in on its signed exit line. An older runner ignores the variable, and pi writes none.

## Model pool checks

`modelPoolCheck` (issue #1108) declares the one-call mode of a paid model pool check
([model failover](model-failover.md#random-pool-candidates-checked-before-a-run-draws-them)). The worker refuses an
image without it before reserving a job or dollars (`job-image-model-pool-check-unsupported`). Its
`model-pool-check.json` input is worker-staged, bounded and read-only, and names one model. The runner installs the
normal model and cost guards, makes one chat call with a fixed prompt and at most 16 output tokens, and returns before
loading extensions or creating an agent session. No answer text is kept. The capability's conformance smoke uses no
network and a zero cap, and verifies that no tool or extension executes.

## A job that proposes a view

`viewPropose` (issue #1328) declares that the runner reads `PI_PROPOSE_VIEWS` and offers the job `view_propose`, which writes one
[view of the job's project](project-views.md) to `/outbox/view.json`. It is a gate: a job whose trigger sets `run.proposeViews` on an
image without it is refused before anything is spent (`job-image-view-propose-unsupported`). A forge job has no `/outbox` otherwise;
with this it gets one, for that file alone, and its prompt is told of no chaining.

## Response ids for answer drafts and question grouping

`decisionResponseId` (issue #1097) declares that the runner reads `responseId: true` in a question grouping or answer
draft input and then writes each classify answer's provider id (OpenRouter's generation id, say) beside its result:
`responseId` on a grouping, `responseIds` (`category`, `coverage`) on an answer draft, inside the bytes the draft's
receipt covers. It is not a gate. The worker asks only on an image that declares it, since an older runner refuses the
input key, and it keeps the ids in its own log alone (`question_group_response`, `answer_draft_response`), never in
the draft or group records an older console reads by their exact keys. The capability's conformance smoke sends a
grouping input that asks for them under a zero cap, with no network.

## A skill's steps

`progressSteps` (issue #1355) declares that the runner reads `/job/progress-steps.json`, the
[steps the job's skill declares](workflows.md#say-what-a-skills-steps-are): `report_progress` then takes `step`, an id of
that list, in place of `phase`, and the runner lists the steps above the job's own prompt. The worker writes the file only
for a job with `run.progress`, whose skill declares steps, on an image that declares this. It is not a gate, since steps
are labels: on an image without it the job runs and reports phases as before, its log line (`skill_steps_not_reported`)
and its record say so, and nothing is refused. A runner that finds a file it cannot read logs
`progress_steps_unreadable` and the job goes on, its tool taking phases; the worker ignores those, since it asked for
steps, and the run page says that no step was reported. The capability's conformance check runs three whole jobs of the
baked runner with no network: with the file a listed id is recorded, any other is an error result and the prompt lists the
steps, and without it the tool and the prompt are the ones every other job gets.

## Councils

`council` (issue #1240) declares that the runner reads `/job/council.json` and asks the members of a
[council](council.md) for their votes: chat calls to two to five models in one process, in one or two rounds, under the
job's one cost cap. `councilLooks` (issue #1241) declares that it first asks each member what the request is, where the input
says so. `councilSets` (issue #1566) declares that it reads a [set of questions](council.md#a-set-of-questions) and holds each member's answer to every
question of it. The worker refuses an image without the first two, or without `exitAuth`, and for a set one without the third, before reserving a job or dollars
(`job-image-council-unsupported`). The runner installs the normal model and cost guards and returns before loading
extensions or creating an agent session, so a member has no tool, no repository and no forge token. It bounds the dearest
call any member could make before the first one, and refuses (`council-over-cap`) when the cap has no room for it. After each
vote it writes the result to `/outbox/council.json`, and the signed exit line carries that file's digest however the job
ends. The capability's conformance check runs six councils of the baked runner against a provider on the container's own
loopback, with no network: two models vote twice and the line carries their result's digest, a set is voted on question by question, a flag ends one, and a cap with
no room for a vote sends nothing. A runner that ignores the input fails it.

## Isolated question grouping

`questionGrouping` declares the classifier-only job mode used by Zero touch. The worker refuses an image without
it before reserving a job or dollars. Its private `question-grouping.json` input is worker-staged, bounded and
read-only; the classifier returns a candidate slot and confidence in `question-group.json`, never a name, answer or
summary. The runner installs the normal model and cost guards before the call and returns before loading extensions
or creating an agent session. Its workspace is read-only. The capability's conformance smoke uses no network and a
zero cap, and verifies that no tool or extension executes.


`answerDraft` declares the restricted cited-draft profile: read-only workspace, trusted data readers/classifier,
no builtin or executable context, no posting or parent transcript promotion, and an authenticated structured-output
receipt. The offline image smoke proves input, tools and hostile/no-source refusal; an older image refuses such a
job before spend (`job-image-answer-draft-unsupported`). See [Answer rules](answer-rules.md).

`subscriptionAuth` declares access-only subscription snapshots, verified community adapters and final shaped
request guards. The worker requires it only for a provider owned by an explicit subscription binding; an older
image refuses before credentials, mint, clone or reservations (`job-image-subscription-auth-unsupported`). Its
offline image proof rejects an unverified adapter receipt, validates snapshot expiry and direct endpoints,
and exercises the final payload cost guard before any provider call. It also stages each pinned community
artifact and runs all three supported profiles through the image's normal entrypoint: a valid binding must
reach an initial cost refusal without dispatch, then a synthetic 429 transport verifies authoritative auth,
request shaping, bounded retry and signed subscription evidence. Every probe has networking disabled.
See [Subscription authentication](subscription-auth.md).

`subscriptionLease` (issue #895) declares that the runner accepts renewable subscription leases with a 60-second
expiry margin, instead of the earlier five-minute request cutoff. It is distinct from `credentialRefresh`: images
from before this change can apply replacements but cannot safely use the shorter lease contract. On `local` and
`podman`, the worker requires all three of `subscriptionLease`, `idleWatch` and `credentialRefresh`, a working renewal
path and a read-only drop before it uses a short lease. An image without the new capability keeps full-deadline
coverage. Update the job image with the worker and rebuild derived images on that base; an image label alone does
not update its runner. The offline proof checks a near-expiry request against the declared margin.

`googleAiUltraAuth` (issue #1397) declares that the runner carries a Google AI Ultra plan's access token
([subscription authentication](subscription-auth.md#google-ai-ultra-plan)). pi's credential store gets a stand-in
sign-in that pi never renews, and each request on the plan gets exactly one `Authorization` bearer, the access token
the worker handed the job or the drop renewed, and no Google API key or billing project header; a caller's own is
refused, and so is a call past the lease's deadline. The runner takes the token out of its environment once read, so
no tool or child inherits it. The worker asks it, with `subscriptionLease` and `credentialRefresh`, of a job or a resident whose
model is on a bound `google-ai-ultra`, and refuses an image without them before anything is spent. The offline proof
runs the baked runner's request path against a stub endpoint: one bearer, the token's, then the renewed one, and no
request past the deadline.

## File secrets

A derived image declaring `secretFiles` must verify `PI_SECRET_FILES` before discovering extensions or starting
pi. The comma-separated names point through environment variables to `/run/secrets/<NAME>` (OpenShell copy layout:
`/sandbox/secrets/<NAME>`). The directory must be owned by the job uid with mode `0700`; every file must be regular,
non-symlink, single-linked, owned by that uid, `0600`, and 1 to 65,536 bytes. Consume the flag before tools start.
Unsafe or missing delivery exits 2 with `secret-files-unusable`. Do not read values into the environment or normalize
newlines. The public verifier checks exact content, owner, mode, read-only delivery and early refusal using the
real runner, offline at a zero cost cap. An older image is refused before spend for jobs requiring this capability.
