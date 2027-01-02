# Upgrading a deployment

A deployment is several programs that share one Valkey and a few files: the worker on each host, the receiver, the
console service and every operator's `/dispatch` (both from `@edgehero/pi-dispatch-admin`), the job image, and the
Valkey itself. An upgrade moves all of them, and for a while some run the new release and some the old one. This page
says in which order to move them so that nothing is lost or paid for twice in between, what each release changed in
what they store, and how to go back.

Each guide keeps the notes about its own feature. [The last sections](#notes-kept-in-each-guide) link them.

## Before you start

1. **Read what changed** between your release and the target: the rows below for each release in between
   ([What each release changed in stored state](#what-each-release-changed-in-stored-state)), and their release notes.
   From 5.0.0 on, every release note links this page.
2. **Back up**, with everything stopped ([backup.md](backup.md)). A copy from before the upgrade is the way back for a
   file a newer release has written.
3. **Run `pi-dispatch doctor` on every host** and clear what it fails on, so that a failure afterwards is the
   upgrade's and not one that was already there.
4. **Pick one version for everything.** The packages of one release share its number: `@edgehero/pi-dispatch` (the
   worker and the CLI), `@edgehero/pi-dispatch-receiver`, `@edgehero/pi-dispatch-admin` (the console and `/dispatch`),
   and `@edgehero/pi-dispatch-sandbox-gateway` if you run one. Install them with `npm install --save-exact`, never a
   range, and use the job image of the same release, `ghcr.io/edgehero/pi-job:<version>` ([job-image.md](job-image.md)).
   A receiver you run from `deploy/docker-compose.yml` takes `ghcr.io/edgehero/pi-dispatch-receiver:<version>`, never
   `:latest`, which can run ahead of the workers.
5. **Before 5.0.0** in particular:
   - Shorten every cron trigger's `on.id` that is longer than 176 characters. 5.0.0 refuses a triggers file that holds
     one, and the worker and the receiver do not start on it. Earlier releases accepted any length. A renamed id is a
     new schedule.
   - Remove a top-level `version` you added by hand to the settings file, `pause-windows.json` or `triggers.json`:
     5.0.0 reads it ([backup.md](backup.md#a-key-or-a-file-from-a-newer-release)).
6. **Before 5.2.0**, if you edit `pause-windows.json` by hand: check that no key is written twice
   anywhere in it, such as two `windows` keys or one field twice in a window. 5.2.0 refuses such a file and the
   worker does not start on it. Earlier releases kept the last value, so what applied was not what the file seemed to say.
7. **Before 5.2.1**, check that nothing you configure names `PI_JOB_SIZE_CPUS` or `PI_JOB_SIZE_MEMORY_MIB`: not a
   trigger's `run.secrets`, a secret bundle's `endpoints` or what its resolver returns, an overlay `mcp.json` server, or
   `PI_FORWARD_ENV`. From 5.2.1 the worker sets both in every job and refuses them anywhere else
   ([the 5.2.1 row](#521)).
8. **Before 5.3.0**, the same check for `PI_JOB_IDLE_MS`, `PI_JOB_STALL_MS` and `PI_CREDENTIAL_REFRESH`, which 5.3.0
   sets in jobs itself ([job limits](job-limits.md)). Then plan to rebuild every job image you derived from ours on
   the 5.3.0 image: until it is rebuilt, its jobs keep the 30-minute limit and their credentials are not renewed
   ([the 5.3.0 rows](#530)). The console moves to `http://pi-dispatch.localhost:4790/`, so each browser signs in once more.
9. **Before 5.4.3**, the same check for `PI_JOB_MAX_MS` and `PI_JOB_LEFT_MS`, which 5.4.3 sets in jobs itself
   ([the row](#warnings-before-the-turn-and-time-limits-1055)).
10. **Before 5.6.3**, run `pi-dispatch triggers check` with 5.6.3 on your triggers file. It refuses a near miss of
   `run.thinkingLevel` (such as `run.thinking` or `run.reasoningEffort`), which earlier releases loaded and dropped, and
   the worker, the receiver and the poller do not start on such a file ([the row](#a-triggers-thinking-level-1409)).
11. **Before 5.7.0**, decide whether pi may start follow-ups by itself: they are on after the upgrade, and each is a
   paid job
   ([what to do first](#570-tasks-and-a-page-per-task-follow-ups-that-start-paid-jobs-new-task-and-a-projects-council)).
   Then run `pi-dispatch triggers check` with 5.7.0 on your triggers file. It refuses a near miss of `run.followUp`
   (such as `run.followup`), which earlier releases loaded and dropped.
12. **Before 5.7.1, on macOS**, plan to stop a worker of 5.7.0 or before by hand. Once it has opened its credential store
   (a job on a subscription connection, a credential's renewal, or a plan's usage read), `service stop`, `backup` and
   `restart --drain` cannot stop it: it dies at the start of its stop and launchd starts it again
   ([the 5.7.1 notes](#571-a-task-on-a-folder-a-worker-that-stops-cleanly-and-needs-you-counting-what-waits)).
13. **Before 5.7.3**, run `pi-dispatch triggers check` with 5.7.3 on your triggers file. It refuses a near miss of `off`
   (such as `disabled` or `paused`), and the worker, the receiver and the poller do not start on such a file
   ([the part](#a-name-and-an-off-switch-for-one-automation-1359)).
14. **Before 5.7.4, on macOS**, check after any `service restart` made with 5.7.1 to 5.7.3 that the worker and the console
   run (`launchctl list | grep com.pi-dispatch` shows a pid, not `-`): such a restart could leave either stopped, and
   `launchctl kickstart gui/$UID/com.pi-dispatch.worker` (or `com.pi-dispatch.console`) starts it
   ([the 5.7.4 notes](#574-a-macos-restart-that-leaves-the-worker-running)).
15. **Before 5.7.5**, if an always-on automation will write `request` on its questions, upgrade every worker and every
   console first: an earlier worker refuses that page, and an earlier console shows none of its questions there
   ([the 5.7.5 notes](#575-an-always-on-automations-question-reads-as-a-jobs-and-home-shows-what-ran)).
16. **Before 5.7.7**, if a tool or automation of yours acts on a label that appears on an issue, have it leave
   `pi-working` alone: from 5.7.7 the worker puts it on every issue a job is working on and takes it off again
   ([the 5.7.7 notes](#577-an-issue-says-when-a-job-is-working-on-it)).
17. **Before 5.8.0**, run `pi-dispatch triggers check` with 5.8.0 on your triggers file. It refuses a near miss of
   `run.review` (such as `run.reviews`) or of `run.repositoryLock` (such as `repoLock`), which earlier releases loaded and
   dropped, and the worker, the receiver and the poller do not start on such a file. Then decide whether a review's findings
   may go back to their job: where an automation's follow-ups are on, each is a paid job
   ([what to do first](#580-the-automations-section-and-the-roadmap-pages-in-the-one-layout-a-goal-as-several-tasks-a-review-after-the-checks-and-starters-that-upgrade)).
18. **Before 5.9.0**, look at each machine's free disk: with less than 5% or 10 GB free, whichever is less, its worker
   starts no job. Run `pi-dispatch triggers check` with 5.9.0 on your triggers file, which refuses a near miss of
   `run.requires`, `run.egress`, `run.memory`, `run.cpus`, `run.knowledge`, `run.proposeNotes`, `run.proposeViews` and `run.healthRepair`. And plan to pause once, since each egress proxy is recreated
   ([what to do first](#590-goals-and-parts-of-a-project-merging-you-can-grade-also-on-gitlab-several-logins-and-every-page-in-the-one-layout)).
19. **Before 5.9.0**, look for six names that are pi-dispatch's own from then on, and rename yours:
   - a gate called `protected-change` in `run.gates`: on GitLab, Forgejo and Azure DevOps, and in a file below version 24, the worker and the receiver do not start on
     it, and on GitHub it turns the new gate on ([the notes](#a-change-to-a-protected-file-approved-in-the-console-1571));
   - a secret called `PI_QUESTION_PAUSE` or `PI_WAKE`, in `run.secrets`, a secret profile or a project's secrets: its jobs are refused
     ([the notes](#a-sandbox-that-waits-for-its-answer-1567));
   - a secret called `GITLAB_MERGE_TOKEN`, in a trigger's `run.secrets`, a secret profile, a project's secrets or a resident's environment: the
     name is the worker's own. The worker and the receiver do not start on a triggers file that has it ([the notes](#merging-on-gitlab-1250));
   - a secret whose name starts with `PI_DISPATCH_MCP_TOKEN_`, the same as `PI_WAKE` ([the notes](#sign-in-to-an-mcp-server-1264));
   - a secret called `PI_PROPOSE_NOTES` or `PI_PROPOSE_VIEWS`, the same as `PI_WAKE`;
   - a tool of an extension of yours called `note_propose` or `view_propose`, in `run.excludeExtensionTools`: the worker and the receiver do not start on
     that trigger ([the notes](#projects-a-goal-health-targets-what-a-project-knows-its-views-and-their-pages-1363-1316-1317-1328)).
20. **Before 5.9.0, if you use GitLab, decide about paid jobs.** Its label triggers with `"resume": true` start follow-ups by
   themselves from then on, up to 3 for each merge request, also for ones that are red already ([how to turn them off
   first](#follow-ups-on-gitlab-start-paid-jobs-1443)).
21. **Before 5.9.1**, decide about one thing that costs money by itself: pi looks at your goals, for up to $1.60 a day
   ([what to do first](#591-goals-with-subgoals-the-tasks-you-have-already-pictures-with-a-task-and-when-it-is-done)). Then run `pi-dispatch triggers check` with 5.9.1 on your triggers file. It refuses a `run.agent` other than `"pi"` and words close to it, which
   earlier releases read past ([what is new](#what-each-agent-can-do-in-a-table-1320)).

## The order

**From the console** (issue #1293): once every host runs a release that has it, Fleet offers **Upgrade** on the row of
each host whose worker runs an older release than the console, its page takes any published release, and a job that
waits for its host's upgrade (`newer-release`) has the same button. The preview names every package and version, the
exact pi the release pins, what restarts and what does not, and the mixed-version rules below as they apply to your
fleet. The host's worker then does steps 4 and 5 below for its own host: the `npm install` under `umask 022`, the
receiver's restart and its own drained restart. Its Undo installs the exact versions it replaced. The job image (step
3), the console service on that host, every `/dispatch` (step 6) and doctor (step 7) stay yours, in this order, and
the console upgrades no host whose worker is older than Upgrade: the commands below are the way there, and for a host
the console cannot reach.

**All machines in one go** (issue #1361): the console can do the order below for the whole fleet, one machine at a time, after one
Confirm. It pauses every queue, waits for the running jobs (not for a sandbox that waits for an answer: its worker's restart closes it, and its question stays open), and gives each machine its job image, its packages, its
restarts and a doctor run. The machine the console runs on goes last. You can go on from another console: a console restarts only itself, so the page then names the
ones left for you to restart. It stops by itself when a step fails or doctor finds something new, and the
queues stay paused until you go on or end it. Five things stay yours, and it names each: `service install --force` on Podman, a
console on another machine, a receiver that is not this deployment's service, Windows, and an egress proxy that needs more than this
release's rules: doctor then stops the upgrade there, and `pi-dispatch up` on that machine settles it before you go on. A machine can go back to the
release it had until something new was written that release cannot read. **Back up first.** The page is **Fleet > Upgrade**
([what it shows](console.md#upgrade-the-fleet)). The commands below do the same by hand.

1. **Pause.** `pi-dispatch pause` stops every worker from taking a job. It is stored in the queue, so it holds for the
   whole fleet and across restarts. Deliveries still queue up and wait.
2. **Wait for the running jobs**, until `pi-dispatch status` shows no active job, or no more than its `pausedSandboxes`
   counts: those only wait for an answer, the restart closes them, and their questions stay open. Parked, held and
   recovering runs may stay where they are: none of them holds a container.
3. **Upgrade the job image.** Pull the release's image and point `PI_JOB_IMAGE` at it. An image a trigger names in
   `run.image` moves too, on every host that runs it: point the trigger at the release's image, or rebuild yours from it
   ([job-image.md](job-image.md)). The image goes before the worker ([why](#why-this-order)).
4. **Upgrade and restart every worker.** In each deployment folder, `npm install --save-exact` the release's packages,
   then `pi-dispatch service restart`. On rootless Podman, run `pi-dispatch service install --force` before that
   restart: it rewrites the units this release changed and restarts Valkey when its unit changed
   ([Valkey and BullMQ](#valkey-and-bullmq)).
5. **Upgrade the receivers**, in the same `npm install` as the worker on that host, then
   `pi-dispatch service restart --receiver`. A receiver run from `deploy/docker-compose.yml` (its `receiver` profile)
   moves by its image instead: change the `receiver` service's `image:` line from
   `ghcr.io/edgehero/pi-dispatch-receiver:latest` to `ghcr.io/edgehero/pi-dispatch-receiver:<version>`, then, in the
   deployment folder:

   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml --profile receiver pull receiver
   docker compose --env-file .env -f deploy/docker-compose.yml --profile receiver up -d --no-deps receiver
   ```

   In a folder `/dispatch setup` laid out, add `-p <project>` after `compose`, and `-f deploy/docker-compose.valkey.yml`
   where setup wrote that override. `--no-deps` recreates the receiver alone and leaves the Valkey it depends on as it
   is.
6. **Upgrade the console and every `/dispatch`.** The console service takes the admin package from the same
   `npm install`, then `pi-dispatch service restart --console`. Each operator runs
   `pi install npm:@edgehero/pi-dispatch-admin@<version>` and starts pi again. A sandbox gateway goes now too.
7. **Run `pi-dispatch doctor` on every host.** `fleet.versions` should be quiet, or say that the workers with a live
   row report one version. Act on `state.older` and `dollars.window-reset` if either shows
   ([below](#valkey-and-bullmq), and [costs.md](costs.md#when-a-counter-resets)).
8. **Resume.** `pi-dispatch resume`. Then look for jobs refused as `trigger-skew` or `wait-skew` and run them again:
   an older receiver queued them during the window, without a field the upgraded worker expected.

**On one host**, with the services `pi-dispatch service install` made, steps 1 to 6 shrink to this:

```bash
docker pull ghcr.io/edgehero/pi-job:<version>   # then set PI_JOB_IMAGE=ghcr.io/edgehero/pi-job:<version> in .env
umask 022   # as at install: under 002 npm writes files your group could change, which setup refuses
npm install --save-exact @edgehero/pi-dispatch@<version> @edgehero/pi-dispatch-receiver@<version> @edgehero/pi-dispatch-admin@<version>
pi-dispatch service restart --drain   # pause this host's queues, wait for their running jobs, restart the worker, resume them
pi-dispatch service restart --receiver
pi-dispatch service restart --console
pi install npm:@edgehero/pi-dispatch-admin@<version>   # then start pi again, for /dispatch
pi-dispatch doctor
```

The worker resumes a few seconds before the receiver restarts. A delivery in between is queued by the old receiver,
and if it needs a field the old one drops, the worker refuses it before it spends (`trigger-skew`): run it again.
A receiver run from compose moves as step 5 says.

`--drain` pauses, watches and resumes this host's queues: the shared one and, on a host that sets `PI_WORKER_NAME`, its
own, where its cron, chained and manual runs wait, and the forge deliveries a secret or wait profile routes to it
([several machines](multi-host.md#a-forge-delivery-that-needs-one-particular-machine)). A queue paused before it stays
paused. It is not the fleet's pause, so two hosts need the whole pause instead. On rootless Podman,
`service install --force` restarts Valkey when its unit changed, under any job still running. There, after the
`docker pull` and the `npm install`:

```bash
pi-dispatch pause                     # every queue, this host's own included
pi-dispatch status                    # again, until it shows no active job (or only its pausedSandboxes)
pi-dispatch service install --force   # rootless Podman only
pi-dispatch service restart
pi-dispatch service restart --receiver
pi-dispatch service restart --console
pi-dispatch resume                    # every queue, this host's own included
```

Then `pi install` and `pi-dispatch doctor` as above.

In both blocks doctor runs after the queue has resumed. A `state.older` move that recreates or restarts Valkey is made
while paused, so run `pi-dispatch pause` again first, wait until `pi-dispatch status` shows no active job, make the
move, then `pi-dispatch resume`.

## Why this order

Several guides say to upgrade some parts "together". This is what that means: one window, in this order, and nothing
new used (a key, a field, a role) until every part runs the new release.

- **Workers first**, because the receiver routes a delivery when it queues it, by what each worker says it can serve,
  and a worker says nothing about a feature it predates. An older worker does not offer a secret profile declared
  through the panel, so a newer receiver can send a job that binds one to a host that refuses it
  ([secrets.md](secrets.md)). An upgraded worker also refuses, before it spends, a job whose fields an older receiver
  dropped (`trigger-skew`, `wait-skew`), where an older worker would have run it without them.
- **The receivers right after**, in the same `npm install` as the worker, because a receiver drops every `run` field it
  does not know. The worker catches that for the fields that narrow a job, when it can read the triggers file
  ([triggers.md](triggers.md#limiting-which-models-a-job-may-call), [mcp.md](mcp.md#naming-servers-in-a-trigger),
  [sessions.md](sessions.md#parked-jobs-the-agent-asks-then-waits),
  [wait-for.md](wait-for.md#1-a-receiver-below-the-floor-drops-the-field-and-the-job-runs)). For `run.secrets` it
  cannot, and a job a stale receiver queued runs with the variable unset
  ([secrets.md](secrets.md#six-things-worth-knowing-before-you-wire-one)).
- **The console and every `/dispatch` in the same window**, because they write the files the others read. A `/dispatch`
  from 4.3.1 or earlier drops every settings key it does not know when it writes the file
  ([backup.md](backup.md#a-key-or-a-file-from-a-newer-release)), and an older admin bundles an older trigger
  validator, so it can refuse every trigger edit ([replicas.md](replicas.md#upgrading-and-rolling-back)). When
  backup.md says to upgrade every panel and console first, it means before anyone writes something only the new
  release knows.
- **The job image before the worker**, because a worker reads the counters an older image does not write as missing,
  and settles every capped job at the floor until the image moves ([costs.md](costs.md#a-call-that-reports-no-usage)).
  That overcharges and never undercharges.

**If you cannot pause.** Upgrade in the same order without step 1, and restart each worker only while it runs no
job. A worker restarted while it runs a job stops that job as a worker abort, which is not recovered, not even for a
durable run ([durable-runs.md](durable-runs.md#what-is-not-covered)). Expect `trigger-skew` and `wait-skew` refusals
for what an older receiver queued, and run those jobs again.

## Mixed versions: what is safe

| Running at the same time | What happens | So |
|---|---|---|
| A newer worker, an older job image | The worker reads `costUnreported` and `unmeteredChildren` as missing and settles every capped job at the floor: an overcharge, never an undercharge | Upgrade the image first ([costs.md](costs.md#a-call-that-reports-no-usage)) |
| An older worker, a newer job image | The worker drops what the image added to its exit line | Ship them in one window |
| An older worker, a newer receiver or console | An older worker does not offer a secret profile declared through the panel, so the receiver can route a job that binds it to a host that refuses it | Workers first ([secrets.md](secrets.md)) |
| An older worker, a trigger whose `run.secrets` holds its provider's own API key | A worker from before the provider key could be a run secret refuses every job of that trigger before it spends: `provider-unconfigured` where it holds no key of its own for that provider, `secret-name-reserved` where it does. A random pool or a fallback list there passes over a candidate on that provider while the worker holds no key for it, and a job drawn onto it where the worker holds one is refused the same way. Nothing is stored differently, so nothing moves | Upgrade every worker before a trigger relies on it ([secrets.md](secrets.md#the-provider-key-as-a-run-secret)) |
| An older worker, a random pool mixing subscription and API-key candidates | A worker from before a draw could decide its own billing class refuses every job of such a pool as `auth-mixed-billing` before it starts: nothing is drawn, stored or spent. Where newer workers share its Valkey, a job one of them picks up runs, and one the older worker picks up is refused. Nothing is stored differently, so nothing moves | Upgrade every worker before a pool mixes the classes ([triggers.md](triggers.md#choosing-randomly-from-a-reviewed-pool)) |
| A newer worker, an older job image, a subscription connection without paid extra usage | The worker marks the connection's calls as notional; an image from before issue #1008 ignores the mark and counts every subscription call against the cost cap, as before. A job whose every model is on such a connection reserves nothing in the dollar windows yet runs under its real cap, so it can still stop as `cost-cap` at list price; a job mixing it with API-key calls settles its whole cost, since the image writes no `costNotional`: an overcharge, never an undercharge. Until the image is upgraded, every such subscription-only job logs `dollar_unreserved_spent` at its list price, with `missing: "costNotional"` | Upgrade the image to stop counting those calls ([costs.md](costs.md#what-the-cap-counts)) |
| An older worker, a newer job image, a subscription connection | A worker from before issue #1008 never marks a connection, so the image counts every subscription call against the cap and the windows charge it, as before | Upgrade the workers to stop counting them |
| Workers of different releases on one Valkey, subscription jobs | A worker from issue #1008 on reserves nothing for a job whose every model is on a subscription without paid extra usage and settles a mixed job's billed part only; an older worker reserves the cap and charges the whole metered cost. On one set of dollar windows the two charge differently until every worker is upgraded | Finish the window |
| A newer console, subscription bindings that differ between hosts, an older worker or an older job image | The console's trigger page and its paid previews read the bindings every live host publishes. A provider any host binds to a subscription without paid extra usage is taken as notional: its models skip the cap's first-call check, and a job that reaches only such models previews $0.00 in the dollar windows. A host whose own connections file does not bind that provider runs its calls on an API key under the cap, a worker from before issue #1008 never marks a connection notional, and an image from before it counts every subscription call against the cap, so on such a host the preview can say less than the host then reserves or refuses; the worker still checks every cap at pickup | Bind a provider the same way on every host that runs its jobs, and upgrade the workers and the image together |
| A newer worker, an older job image, a subscription job with a role map | The worker refuses each such job before it spends, `job-image-subscription-roles-unsupported`: that image's runner would start the role child as a separate pi process, which the subscription refuses, and the whole job would stop at the first child call. It refuses one whose role map holds only API-key models too, which would run there, since the worker does not tell the two apart | Upgrade the image before a subscription trigger's scope gets a role map |
| An older worker, a newer job image, a subscription job with a role map | The job runs and its role child runs inside the runner, as with a newer worker. An older worker does not know the refusal `subscription-child-unsupported`, so the record of a run that has one keeps none of its role refusals | Upgrade the workers to keep them |
| A newer worker, an older job image, a trigger with `run.maxSubscriptionUsd` | The worker refuses each job of it before it spends, `job-image-subscription-allowance-unsupported`: that image's runner would ignore the allowance and run the job's subscription calls with no dollar limit | Upgrade the image before a trigger sets an allowance |
| An older worker or receiver, a trigger with `run.maxSubscriptionUsd` | The field needs triggers file version 11, so an older receiver or worker refuses to load such a file, keeping the triggers it had on a live edit. A job of it is queued at job data version 12, which an older worker holds (`newer-release`) until a worker that reads it takes it, spending nothing. A service that dropped the field anyway is caught as `trigger-skew` by a newer worker that reads the triggers file | Upgrade every worker, receiver and console host before a trigger sets an allowance; the trigger's page refuses the edit while a live host reads less |
| An older worker or receiver, a random pool with `weights` | A pool's weights need triggers file version 12, so an older receiver or worker refuses to load such a file, keeping the triggers it had on a live edit. A job of it is queued at job data version 13, which an older worker holds (`newer-release`) until a worker that reads it takes it, spending nothing. A pool without weights keeps versions 6 and 7 | Upgrade every worker, receiver and console host before a pool sets weights; the trigger's page refuses an edit that keeps them while a live host reads less ([weighting the pool](triggers.md#weighting-the-pool)) |
| An older worker, a trigger with `run.auxiliaryModels` or a random pool, and `run.secrets` or a project bundle | A worker from before this change accepts an auxiliary model's `ANTHROPIC_OAUTH_TOKEN`, or a `github-copilot` or `google-vertex` auxiliary model's token, in `run.secrets` or a project bundle and gives that model the value, lets a bundle's `ANTHROPIC_API_KEY` replace the host's key for an `anthropic` auxiliary model, lets a host bearer or OAuth token outrank an auxiliary model's declared key, runs a declared key for an auxiliary provider bound to a subscription and drops it, and hands a pool candidate's API key from `run.secrets` or a project bundle to every draw, a subscription draw too, where a tool can spend it outside the cost meter. A newer worker refuses each of those bindings as `secret-name-reserved` before it spends, so after the upgrade a project bundle carrying any variable of an auxiliary model's provider refuses every job of a trigger that lists that model, and it keeps a pool's key out of draws that do not use it. Nothing is stored differently, so nothing moves | Upgrade every worker. Rename such a bundle variable in the secrets manager, or, for an API key a tool in the job reads under its usual name (`OPENAI_API_KEY` beside an `openai` auxiliary model), bind it in that trigger's own `run.secrets` instead: there it is that model's declared key and tools still see it. `pi-dispatch doctor` does not see this, since its bundle check judges the deployment's provider only: compare the variable names `pi-dispatch doctor --secrets` lists for each bundle with the providers in `run.auxiliaryModels` of the triggers in that bundle's project (`anthropic` reads `ANTHROPIC_API_KEY`, `ANTHROPIC_OAUTH_TOKEN` and `ANTHROPIC_AUTH_TOKEN`) ([secrets.md](secrets.md#the-provider-key-as-a-run-secret)) |
| An older worker, a watch trigger whose `run.secrets` holds its investigation's or its `decide` model's provider's own API key | A worker from before a watch job could declare a key refuses every job of that trigger before it spends: `secret-name-reserved`, or `provider-unconfigured` where it holds no key of its own for that provider. Nothing is stored differently, so nothing moves | Upgrade every worker before a watch rule relies on it ([secrets.md](secrets.md#the-provider-key-as-a-run-secret)) |
| An older worker or receiver, an answer rule or the `zeroTouch` block with `secrets` or `secretsProfile` | The fields need triggers file version 12, so an older worker or receiver refuses to load such a file and keeps the triggers it had on a live edit. A newer worker hands a draft or grouping job its declared keys at pickup; nothing is queued with them, so no job data version moves. A draft or grouping already queued when its rule or the block gains or changes either field ends as `config-changed` (`question-group-config-changed`) and buys nothing | Upgrade every worker, receiver and console host before a rule or the block declares a key; declare its profile on every worker that runs drafts or groupings |
| An older worker, receiver or job image, a trigger with `run.thinkingLevel` | The field needs triggers file version 20, so an older receiver or worker refuses to load such a file, keeping the triggers it had on a live edit. A job of it is queued at job data version 20, which an older worker holds (`newer-release`) until a worker that reads it takes it, spending nothing. A job a stale receiver queued without the level takes it from a newer worker's triggers file at pickup, and a newer worker refuses an older image before spend (`job-image-run-thinking-level-unsupported`). No job runs at `medium` without saying so | Upgrade every worker, receiver and console host and the job image before a trigger sets a level, and run `pi-dispatch triggers check` with the new release first ([thinking level](triggers.md#thinking-level)) |
| An older worker, receiver, poller or console, a trigger with `"off": true` | `triggers.json` needs version 21 for it, so an older worker holds every job while it reads the file, and an older receiver or poller keeps the triggers it had and goes on queuing that trigger's jobs, which an upgraded worker refuses before it spends (`automation-off`) | Upgrade every host before anyone switches a trigger off ([5.7.3](#a-name-and-an-off-switch-for-one-automation-1359)) |
| An older worker, receiver or console, a trigger that says `none` for its turns or its cap, or a setting that says it for the turns | `triggers.json` needs version 21 for it and the settings file version 2, so an older worker holds every job while it reads either, an older receiver keeps the triggers it had, and an older panel or console writes nothing over them. A job with the word is job data version 26, which an older worker holds. `PI_MAX_TURNS=none` in an `.env` has no version: an older worker refuses to start on it | Upgrade every host before anyone writes the word ([5.7.3](#no-limit-on-turns-or-dollars-1456)) |
| An older worker, a follow-up, a council, a run that New task started or a draft of a task | Their jobs are queued at job data version 21 to 24, which an older worker holds (`newer-release`) until one of 5.7.0 takes it, spending nothing | Finish the window; nothing is lost meanwhile ([5.7.0](#570-tasks-and-a-page-per-task-follow-ups-that-start-paid-jobs-new-task-and-a-projects-council)) |
| An older worker, a task on a folder | Its job is queued at job data version 25, which an older worker holds (`newer-release`) until one of 5.7.1 takes it, spending nothing | Finish the window; nothing is lost meanwhile ([5.7.1](#571-a-task-on-a-folder-a-worker-that-stops-cleanly-and-needs-you-counting-what-waits)) |
| An older worker or console, a project with `"followUps": false` or a `council` | The fields need projects file version 3 and 4, so an older worker or console refuses the file: a running worker keeps its last good copy, and one that restarts does not start | Upgrade every worker and console before a project says either, then give every host that keeps a copy of the file the same one |
| An older worker or console, a project with a `goal`, or with `into-now`, `out-of-now` or `drop` in its roadmap's `alone` | The file needs projects file version 5, so an older worker or console refuses it: a running worker keeps its last good copy, and one that restarts does not start. An older worker never makes such a move alone | Upgrade every worker and console before a person sets a goal or turns either switch on, then give every host that keeps a copy of the file the same one ([5.9.0](#a-goal-with-a-day-and-two-more-things-a-roadmap-may-do-alone-1363)) |
| An older worker, console, receiver or poller, a council that decides | `"mode": "decide"` needs projects file version 5, so an older worker or console refuses the file. A run a council let go on is queued at job data version 28, which an older worker holds. An older receiver or poller does not say that a bot sent an event | Upgrade every host before anyone presses **Let the council decide**. While an older worker is live nothing is settled, and every request is yours ([unreleased](#a-council-that-decides-1241)) |
| An older worker, receiver, poller or console, a trigger with `run.repositoryLock` | `triggers.json` needs version 23 for it, so an older worker holds every job while it reads the file and does not start on it, and an older receiver or poller keeps the triggers it had | Upgrade every host before a trigger chooses its lock by repository ([5.8.0](#one-lock-chosen-by-repository-1394)) |
| An older worker or console, an automation's own review or a review's follow-up | Their jobs are queued at job data version 27, which an older worker holds (`newer-release`) until one of 5.8.0 takes it, spending nothing. An older console draws neither the verdicts nor the findings | Upgrade the workers and the consoles together ([5.8.0](#a-review-after-the-checks-1310)) |
| An older worker, receiver, poller or console, an automation with 4 or 5 rounds a task | `triggers.json` needs version 24 for it, so an older worker holds every job while it reads the file, and an older receiver or poller keeps the triggers it had. A follow-up of more than three rounds, and a task's last round, are job data version 28, which an older worker holds (`newer-release`) | Upgrade every host before an automation allows more than three ([5.9.0](#a-task-gets-rounds-and-then-asks-once-how-it-should-end-1568)) |
| An older worker, receiver, poller or console, an answer with files, a review date or a folder, a trigger with `run.knowledge` or `run.proposeNotes`, or a resident with `proposeNotes` | `triggers.json` needs version 24 for it, so an older worker holds every job while it reads the file, an older receiver or poller keeps the triggers it had, and an older console writes nothing over it. Nothing rides the queue | Upgrade every host before anyone adds an answer in the console or turns a switch on, and the job image, a resident's too, before `proposeNotes` ([5.9.0](#what-a-project-knows-1317)) |
| An older worker, receiver, poller or console, a health source, `run.healthRepair` or `run.proposeViews` | `triggers.json` needs version 24 for it, so an older worker holds every job while it reads the file, an older receiver or poller keeps the triggers it had, and an older console writes nothing over it. A job of a trigger with `run.proposeViews` is queued at job data version 28, which an older worker holds (`newer-release`), and a newer worker refuses an older image before it spends | Upgrade every host, and the job image before `run.proposeViews`, before anyone writes one ([health targets](#health-targets-1316), [views](#a-projects-own-views-1328)) |
| An older worker, receiver, poller or console, a project or an automation with hosts of its own (`egress`) | `projects.json` needs version 5 and `triggers.json` version 24 for it, so an older worker holds or refuses rather than run a job without its block: one that runs keeps its last good projects, one that restarts does not start, and it holds every job while it reads such a triggers file | Upgrade every host before a list is written |
| An older worker, receiver or console, a login that a person chose, or a second login | A project's `logins` needs `projects.json` version 5, an automation's `logins` needs `triggers.json` version 24, and a login's `name`, `plan` or `credit`, or a list of `next` logins, needs version 2 of that machine's connections file. An older release refuses each file. A running worker with such a connections file refuses every job it takes (`auth-policy-invalid`), and it holds every job while it reads such a triggers file. With such a projects file it keeps the projects it last read, so **that project's jobs run on the default login** | Upgrade every host before a second login is added or a login is chosen ([several logins](#several-logins-of-one-provider-1605)) |
| An older worker, receiver, poller or console, a grant with `classes`, `together` or a mode for each class, `mergeFloor`, an After a merge automation, or `run.followUp` without `run.resume` | `triggers.json` needs version 25 for it, so an older worker holds every job while it reads the file, an older receiver or poller keeps the triggers it had, and an older console writes nothing over it. A test of main and a follow-up without a session are job data version 29, which an older worker holds (`newer-release`) | Upgrade every host, and the job image before an After a merge automation with a skill, before anyone writes one ([5.9.0](#merge-classes-main-after-a-merge-and-changes-in-several-repositories-1315-1581-1319-1569)) |
| An older worker, receiver, poller or console, a project or an automation held to [only this login or a group](subscription-auth.md#only-this-login) | `onlyLogins` needs `projects.json` version 9 or `triggers.json` version 28, so an older release refuses the file rather than move the work to another login: a running worker keeps its last good projects and holds every job while it reads such a triggers file, and one that restarts does not start. A job of such an automation is job data version 35, which an older worker holds (`newer-release`). `loginGroups` alone needs no version | Upgrade every host before anyone ticks it. Before you go back, take each `onlyLogins` out |
| An older worker, receiver, poller or console, a model or review that names a [shared pool](model-pools.md), or a pool whose models go to [another agent](agents.md) | `triggers.json` needs version 27 for a pool's name and version 29 for `modelAgents` or a pool's `agents`, so an older worker holds every job while it reads the file, and an older receiver or poller keeps the triggers it had. Their jobs are job data version 30 and 36, which an older worker holds (`newer-release`). The block `modelPools` alone needs no version | Upgrade every host before an automation names one |
| An older worker, a new task or a draft [with pictures](work.md) | Its job is job data version 37, which an older worker holds (`newer-release`) until one of 5.9.1 takes it, spending nothing. An older job image drafts from the words alone, and New task says so | Upgrade every worker, then the consoles |
| An older worker or console, a request with a [table, a picture](questions.md#a-table-in-a-request), a photo or steps you can do | It is a question record of version 6 to 9. An older worker or console leaves it alone and says that a newer release wrote it, so nobody can answer it there | Upgrade the workers and the consoles in one window, and an always-on automation's page only after that |
| An older worker, pi's look at the goals, its draft of a goal's tasks or of a To do's steps, and an answer that sends pi another way | Job data version 31 to 34, which an older worker holds (`newer-release`) without spending. An older job image is refused before it spends, with a reason that ends in `-draft-unsupported` | Upgrade the job image with the workers |
| An older worker or console, a project with [parts](progress.md) | `projects.json` needs version 8 for them, so an older worker keeps the projects it last read, or does not start on the file, and an older console refuses it. A week that an older worker closes has no parts and stays "not known" | Upgrade every worker and console before a part is named. The [test of main](progress.md) needs the new job image to say which part broke, and so does [Let pi propose them](progress.md#let-pi-propose-them) |
| An older worker, receiver, poller or console, a schedule with `run.onlyWhenOff`, or a dispatcher with `starts`, `proposes` or `wake.sameFields` | `triggers.json` needs version 26 for it, so an older worker holds every job while it reads the file, an older receiver or poller keeps the triggers it had, and an older console writes nothing over it | Upgrade every host before anyone writes one |
| An older worker, receiver, poller or console, a project with [any site](egress.md#any-site-for-one-project) on | `anySite` needs `projects.json` version 10, so an older release refuses the file rather than drop the switch: a running worker keeps its last good projects, and one that restarts does not start | Upgrade every host before anyone turns it on |
| A newer worker, an egress proxy from before any site | The lists hold as they did, and a job of a project with any site on keeps to them there | `pi-dispatch up` on that host, which recreates the proxy once |
| A newer worker, the new proxy rules beside the old helper (files copied by hand) | The proxy refuses every request. The worker refuses every job before it spends (`egress-helper-outdated`); an older worker starts them, and they fail | `pi-dispatch up` on that host, or copy `deploy/egress-endpoint-grant` over `egress-private/endpoint-grant`, mode 0755 |
| A newer worker, an egress proxy from before the lists | Refusals are not recorded there. A job with a list of its own, and every job once everyone's blocklist names a host, is refused before it spends (`egress-lists-unenforced`); every other job runs as before | `pi-dispatch up` on that host, which recreates the proxy once |
| An older worker, a newer egress proxy | The proxy enforces everyone's allowlist and blocklist. The older worker writes no job's lists and reads no refusals | Upgrade the worker |
| An older worker, a look at [what became of a run's work](outcomes.md) | Its job is queued at job data version 28, which an older worker holds (`newer-release`) until an upgraded one takes it, spending nothing. The runs an older worker ran are not followed | Finish the window; the numbers say which runs were not followed |
| An older worker or receiver, a cron trigger on a repository | It needs triggers file version 17, so an older worker or receiver refuses to load such a file and keeps the triggers it had on a live edit. Its jobs are queued at job data version 16, which an older worker defers (`newer-release`) rather than running as a webhook job with no issue | Upgrade the workers and receivers before writing one ([triggers.md](triggers.md#a-cron-trigger-on-a-repository)) |
| A quota reserve, a host that owns a Claude connection and runs an older worker | A worker from before the reserve reads no `PI_QUOTA_RESERVE_PERCENT` and starts every job on the connections it owns, however full a window is; only that host's jobs are held or not, since jobs on a connection run only on its owner. `run.quotaReserve` is read by the owner's worker from its own triggers file, so no receiver or poller needs it, and every older loader drops it and loads the file | Upgrade every host that owns a Claude connection, set the reserve there, and give it the triggers file ([subscription-auth.md](subscription-auth.md#quota-reserve)) |
| A newer console, a run whose files an older worker kept | A worker from before issue #942 does not answer the console's request for a run's files, so the run page's Artifacts card says that host did not answer in time or runs an earlier version, and its files open only on a console that runs on that host. Nothing is stored differently, so nothing moves | Upgrade every worker, then reload the run page ([a run's artifacts](console.md#a-runs-artifacts)) |
| A newer worker, an older receiver | The receiver drops a `run` field it does not know; the worker refuses such a job before it spends (`trigger-skew`, `wait-skew`) when it can read the triggers file | Receivers right after the workers, in the same `npm install`; run refused jobs again |
| A receiver older than the triggers file | From 5.0.0 on, a receiver refuses a triggers file whose `version` is above what it reads. It does not start on one, and a forge does not send again what it misses while it is down. On a live edit it keeps the triggers it had, so a delivery still matches those and queues its job without what the file now adds. A worker that reads the added field refuses that job (`trigger-skew`) where it can read the file | Upgrade every receiver before any trigger uses a field that needs version 2 ([what a fleet needs](#what-a-fleet-needs-before-a-trigger-leaves-something-out)) |
| A worker older than the settings file, `pause-windows.json` or `triggers.json` | From 5.0.0 on, the worker defers jobs as `newer-release` ("Queued or configured by a newer pi-dispatch: waits for this host's upgrade") and looks again every ten minutes. A 4.x worker ignores `version` and drops what it does not know | `triggers.json` needs more than version 1 for what its version list names ([triggers.md](triggers.md#the-files-version)), the settings file only for `maxTurns` at `none`, and `pause-windows.json` for nothing yet. Doctor's `fleet.store-versions` names the hosts ([multi-host.md](multi-host.md#what-the-panel-and-doctor-show-you)) |
| A job queued by a newer release, on an older worker | From 5.0.0 on, the job waits (`newer-release`). A 4.x worker has no such gate and runs a job by the fields it knows. A canary from the console's Updates page queues job data version 2, which a 4.x worker would run as the trigger's ordinary job, without the candidate package. A job of a trigger that leaves something out queues version 3, which a 4.x worker runs by the fields it knows, so wider than the file says | Every worker on 5.0.0 before anyone runs a canary from the Updates page ([console.md](console.md#updates)) or a trigger leaves something out ([below](#what-a-fleet-needs-before-a-trigger-leaves-something-out)) |
| An older `/dispatch` or console writing the settings file | A `/dispatch` from 4.3.1 or earlier drops every key it does not know (`secretBundles` included). From 5.0.0 on, an unknown key is kept | Write no setting a newer release added until every panel and console is upgraded |
| An older console, a newer tokens file or audit log | 5.0.0 is the first release with the web console. From it on, a console keeps a token of a role it does not know (it signs in nowhere) and reads an audit row with an action it does not know as unknown, not as a broken chain | Upgrade every console before you mint a token of a new role ([console.md](console.md#managing-tokens)) |
| Run records from different releases | From 5.0.0 on, a record carries `"v": 1`, and a reader shows a record a newer release wrote by its core facts only and leaves it out of totals. A 4.x reader reads a newer record in full and ignores fields it does not know | Nothing to do |
| Workers of different releases on one Valkey | Doctor warns: `fleet.versions` names each version the workers with a live row report ("pi-dispatch versions differ", or "pi-dispatch versions cannot all be read" when the only other group is a worker whose version is unknown), and says "this doctor X, this host's worker row reports Y" when the doctor you ran is not the release this host's worker row reports (a worker not restarted since its `npm install`, a doctor from another install, or, for up to 90 seconds, the row a killed worker left) | Finish the window: the same version on every host, each worker restarted while it runs no job, then `pi-dispatch resume` ([multi-host.md](multi-host.md#what-the-panel-and-doctor-show-you)) |
| Workers with different `PI_RUN_MIRROR_MAX_RUNS` | Each trims the shared run mirror to its own cap, so the lowest wins. A 4.x worker trims at 5000 | Set the same value on every host |
| Workers sharing `PI_LOGS_DIR` with different `PI_CONSOLE_AUDIT_RETENTION_DAYS` | Each host's sweep prunes the one `console-audit/` folder, so the shortest wins. A 4.x worker never touches that folder | Set the same value on every host ([console.md](console.md#the-audit-log)) |
| A recovery on a worker older than its checkpoint | The recovery waits for a worker that reads the checkpoint, for up to seven days. Each release reads two checkpoint versions | Let durable runs finish before you skip a release ([durable-runs.md](durable-runs.md#across-versions)) |
| A model role canary on a fleet with older workers | An older worker does not check the canary's exclusive lease | Upgrade every queue consumer before a canary ([canary.md](canary.md#enforced-execution-boundary)) |

Doctor reads only workers. A receiver publishes its version for the console's Connections page instead (from 5.0.0
on; an older receiver publishes nothing), so check the receivers there ([multi-host.md](multi-host.md#receiver-observations)).

### What a fleet needs before a trigger leaves something out

`run.excludeExtensions` and `run.excludeExtensionTools` need `triggers.json` at version 2 and job data at version 3
([exclusions](exclude-tools.md#versions-and-older-hosts)). 5.0.0 is the first release that reads both. Move everything to it
before any trigger uses either. Until then leave both out of the file: `"packages": false` and `run.excludeTools` need neither version.
**Once either is used, no 4.3.1 writer may touch the file**: no `/dispatch` or panel of that release, and no worker of it that can disarm a one-shot.

| Program | On a release from before 5.0.0, 4.3.1 among them | So |
|---|---|---|
| Worker | Reads the file, drops both keys and runs the job wider than the file says, on a clean record | Every worker. Doctor's `fleet.versions` names each version the workers report, and `fleet.store-versions` names one that publishes no version once a 5.0.0 host's file needs version 2 |
| Receiver | Drops both keys from the jobs it queues. A worker that reads them refuses such a job (`trigger-skew`) where it can read the file, and runs it without them where it cannot | Every receiver. Check them on the console's Connections page: doctor cannot see them |
| Panel, console, `/dispatch` | `/dispatch` and its panel write `triggers` alone, so both keys stay and the stamp goes (below). No release this old has a console | Every one that writes this file |

**A file that lost its stamp.** A 4.3.1 `/dispatch` or panel writes `triggers` alone, and so does a 4.3.1 worker's one-shot disarm, and a hand edit can leave
the same shape: either key, with no `"version": 2`. 5.0.0 refuses that file (`run.excludeExtensions needs triggers file version 2`, or the other key's name): a receiver, and a worker with `PI_TRIGGERS_FILE` set, do not start
on it, and a running one keeps what it had. A write from the 5.0.0 console or `/dispatch` puts the stamp back. A 4.3.1 host loads it and drops both keys, and the job runs wider than the file says, on a clean record.

The console's trigger page refuses the change while a live worker reads less or publishes no version, and names it, and while it cannot read which workers are live. It reads live
workers alone: a receiver has no row in the worker registry and a stopped worker's row expires, so neither stops a change, whatever it reads. A hand edit is
not stopped: doctor warns once a host's own file needs the version.

**The job image.** A job with either key on an image whose `dev.pi-dispatch.capabilities` label does not list
`loadExclusions` is refused before it spends (`job-image-load-exclusions-unsupported`). A fleet from 4.3.1 has no role map ([model roles](model-roles.md)). Once a scope has one, an image from before 5.0.0 refuses
its jobs (`job-image-model-roles-unsupported`), and an image built with role maps but without this capability refuses a job there with `run.excludeTools`, even if its trigger never starts a child and no file uses either key: the map is the scope's, and that image would
start a child with every tool the trigger removes. Point `PI_JOB_IMAGE`, or the trigger's `run.image`, at an image from 5.0.0 or later. Pull the published image on each host. Nothing rebuilds an image you built, by `FROM` or from a copy of
`image/Dockerfile`: whoever maintains it rebuilds it from 5.0.0 or later and puts it on each host that runs it ([job-image.md](job-image.md)). A job with neither key, in a scope with no role map, runs on an older image as it did.

## Valkey and BullMQ

**Valkey is pinned to a minor.** Since 5.0.0 every place pi-dispatch starts Valkey names one image, `valkey/valkey:8.1`
(`VALKEY_IMAGE`): `pi-dispatch up`, `deploy/docker-compose.yml` and the rootless Podman Quadlet. Earlier releases named
`valkey/valkey:8`, which moves to each new 8.x minor as it ships. The pin has four reasons: the specs make measured
claims about the Valkey a deployment runs, hosts drift apart across minors, a newer minor's data may not load on an
older one, and an upgrade needs a known starting point. `:8.1` still takes 8.1 patch releases. A later minor is a
release of pi-dispatch, never a pull on your host. On 2026-11-03 `valkey/valkey:8` and `valkey/valkey:8.1` pulled the
same image, Valkey 8.1.11. A host whose `:8` is older than 8.1.11 (it last pulled `:8` before then) moves a patch or a
minor when it takes the pin.

What moves an existing deployment:

- **`pi-dispatch up` (Docker).** `up` leaves a running `pi-dispatch-valkey` container alone, so it keeps the image it
  was made from. While that is `valkey/valkey:8`, doctor's `state.older` names it, and so does `up`'s summary, in a
  `valkey image` row, whenever `up` leaves that container as it is. Both name only a container this deployment's `up`
  started and still runs itself: never one another deployment owns, and never in a folder `/dispatch setup` handed to
  compose, where compose runs the Valkey (the next item). To move it, pause and wait for the running jobs, then run
  this in the deployment folder:

  ```bash
  docker stop pi-dispatch-valkey && docker rm pi-dispatch-valkey && pi-dispatch up
  ```

  Stop it before you remove it, never `docker rm -f`: the normal stop is what makes Valkey write its AOF out and save
  a final snapshot, so the last writes to the queue are kept. `up` then starts `valkey/valkey:8.1` on the same volume,
  `pi-dispatch-valkey-data`, and the queue in it is kept.
- **Compose.** In a folder `/dispatch setup` laid out, `deploy/docker-compose.yml` is a copy no upgrade refreshes.
  Doctor's `state.older` names it while the `valkey` service's `image:` line says `valkey/valkey:8`. Change that line to
  `image: valkey/valkey:8.1` (the installed package's `deploy/docker-compose.yml` has it). Then ask compose, from the
  folder, whether it runs this deployment's Valkey:

  ```bash
  docker compose -p <project> --env-file .env -f deploy/docker-compose.yml ps valkey
  ```

  Where that lists a container, recreate it with the command doctor prints:

  ```bash
  docker compose -p <project> --env-file .env -f deploy/docker-compose.yml up -d valkey
  ```

  Add `-f deploy/docker-compose.valkey.yml` to both where setup wrote that override (doctor's command has it); leave out
  `-p <project>` if you run the file without it. Compose stops the old container first, so it writes its AOF out, and
  keeps the volume and the queue in it. Where `ps` lists nothing, compose does not run this deployment's Valkey (the
  `pi-dispatch-valkey` container `pi-dispatch up` started, above, or one you run yourself does): change the line only,
  since `up -d valkey` would start a second Valkey beside it, on a new and empty volume. Doctor sees the file and not
  the container compose made, so once the file says `8.1`, run `ps`, and the recreate where it lists a container, even
  if no line asks for it. An earlier setup put its copy at the folder's top,
  `docker-compose.yml`, and doctor names that one too while it says `valkey/valkey:8`. Setup no longer runs it: move
  any edits of yours to `deploy/docker-compose.yml` and remove it, or, if you still run it, change its line the same
  way.
- **Rootless Podman.** `pi-dispatch service install --force` rewrites the Quadlet and restarts Valkey on the new image,
  stopped first so it writes its AOF out, on the same volume. Pause first. It restarts the worker and receiver units
  only when the Valkey's password file changed too, so restart them yourself, as steps 4 and 5 of
  [the order](#the-order) say. `pi-dispatch up` leaves a changed unit file as it is, so until the install runs,
  doctor's `state.older` names the installed unit.
- **The console's service setup** refuses with `unsafe-dependencies` while the Podman units on the host differ from
  what this release renders. Run `pi-dispatch service install --force` from a terminal first.

**Where doctor looks.** At the `valkey` service's `image:` line in the compose file in `deploy/` and in the one at the
top of the folder it runs in (another service you added there on `valkey/valkey:8` is yours, and left alone), at the
installed Quadlet unit, and at the `pi-dispatch-valkey` container. It asks docker about the container only where
`local` is in `PI_BACKENDS`, `docker info` answered and `VALKEY_URL` names this host, as read from the service's `.env`
or this shell, and only where `up`'s own reader reads that `.env` without an error and, if the file sets `VALKEY_URL`,
finds the value doctor judges. So not when the file holds a byte systemd refuses to load (on Linux, a NUL or invalid
UTF-8 anywhere in it), nor when it names `VALKEY_URL`, `PI_VALKEY_SHARED` or `VALKEY_PASSWORD` and has a line the
service's loader reads differently or one of those three on a line that reader cannot read, whether this shell sets
`VALKEY_URL` or not, nor when the shell's `VALKEY_URL` and the `.env`'s disagree. `up` refuses each of these on Linux,
and the last everywhere. It names the container only when this deployment's `up` started it and still runs it itself,
the rule `up`'s `valkey image` row follows too (not in a folder handed to compose, never another deployment's). Where
that rule says `up`'s container is this deployment's Valkey, the compose file's fix says to change its `image:` line
and nothing more, without the recreate; where compose runs the Valkey, or doctor cannot tell, the fix keeps the
recreate. Each finding is a `state.older` line of its own, with the step that moves it. Only the exact old name is one
(`valkey/valkey:8`, or `docker.io/valkey/valkey:8` in the unit): an image you chose, such as `valkey/valkey:8.1-alpine`
or a digest, is left alone. A merge left unresolved in the `valkey` service counts both sides: its conflict marker
lines read as blank, and so does the merge base that git's diff3 and zdiff3 styles add between `|||||||` and `=======`,
so an `image:` line on `valkey/valkey:8` on either side is a finding, and one in the merge base alone is not.

**Data across the minors.** Measured on 2026-11-03: Valkey 8.0.2 and 8.1.11 each loaded a data volume the other had
written, through the AOF and through the RDB file alone, with every key, every TTL and the last writes intact. So the
queue survives a move between 8.0 and 8.1 in either direction. That says nothing about a later minor, whose files need
not load in an older one, which is one of the reasons for the pin: before you move Valkey back across a minor nobody
measured, take a copy of its volume ([backup.md](backup.md#stop-copy-start)).

**BullMQ** keeps the queue in Valkey in its own format. pi-dispatch pins it exactly, and 5.0.0 stays on 5.80.4, the
version 4.3.1 runs. From 5.0.0 every BullMQ fact pi-dispatch reads past BullMQ's public API (key names, job fields, the
pause flag, the delayed score, the run ids of a cron trigger) is in one module, `@edgehero/pi-dispatch/bullmq-internals`,
checked against that version by its tests. Never roll back across a release that moved the BullMQ pin while jobs are
queued: an older BullMQ need not read what a newer one wrote. The release notes name such a bump.

## CPU-reserve helpers left by 5.4.2 and earlier

On Docker's `cgroupfs` driver (Docker Desktop, OrbStack), the worker keeps the
[CPU reserve](multi-host.md#the-cpu-reserve-across-all-jobs) through short helper containers. Up to 5.4.2 they had no
name, and when the daemon was too slow to start one within 15 seconds the worker gave up on it and the container
stayed in `created` for good, so a slow daemon collected them (issue #978). 5.4.3 names every helper
(`pi-dispatch-cpu-reserve-<8 hex digits>`, labelled `pi.dispatch.helper=cpu-reserve`; doctor's has `-doctor-` before
the digits and its own process id after them, so no two doctors share one), so at most one is ever left per name, and
it is removed before the next try, and the worker waits longer between tries while the daemon stays slow. A doctor the
worker kills at its two-minute limit leaves at most its one helper, under its process id, and the worker removes it
right away. One left some other way (a doctor you stopped, or one stopped with the worker) is removed by the next
doctor once that process is gone, where the daemon runs on this host; on a daemon on another machine the worker's pass
below removes it once it is ten minutes old. A doctor whose own read did not end cleanly runs one more `docker rm -f`
of its helper at the end of its run, and warns with the command when it is still there (issue #1113). The digits come
from `PI_WORKER_NAME`, so two workers on one daemon (which is
[not supported](multi-host.md#7-one-worker-per-docker-daemon-still-holds)) must declare distinct names; otherwise they
share one helper name, and each can remove the other's helper while it runs.

Its worker also removes the older helpers itself, after it reads the quota back as set, and again after each later
read that holds (every ten minutes), for as long as it runs: a pass a slow daemon cut short or that could not read a
leftover's image, a leftover younger than ten minutes and one the `rm` refused all wait for a later read. Up to 5.4.4
the passes stopped after the first one that left nothing behind, so a helper a doctor left after that stayed until
the worker restarted (issue #1113). A host with nothing that looks like a helper now pays one listing every ten
minutes; a `created` container whose command names `/p/cpu.max` but that does not match costs one container inspect
and one image inspect at each of them, where it was inspected once. Containers that do not match the old helper stay. It takes only containers that never started, are at least ten minutes old and
match the old helper exactly (its command, its one mount of `pidispatch.slice`, its flags, and no label beyond its
image's), with a plain `docker rm`, which never removes a running container. The same pass removes the last helper a
worker left under its old name after you changed its `PI_WORKER_NAME`, and a killed doctor's (the same match, plus
exactly the helper label), never the running worker's own. It logs `cpu_reserve_leftovers_removed` with what that pass listed, removed,
could not remove, left for being too young and kept for not matching: for every pass that removed something, and once
each for a pass that was cut short, could not remove one, or kept some.

On a host that stays on 5.4.2 or earlier for now, list them:

```sh
docker ps -a --filter status=created --no-trunc --format '{{.ID}} {{.CreatedAt}} {{.Command}}' | grep '/p/cpu.max'
```

Then remove the ones older than a few minutes whose command is `cat /p/cpu.max` or
`sh -c 'echo "<number> 100000" > /p/cpu.max'` with `docker rm <ID> ...`. They never ran, so removing them changes
nothing.

## 5.10.0

**One thing starts to use a plan without a new setting**, so look at it first: [automations with `"packages": false` on a Claude login](#automations-without-packages-and-pis-small-jobs-run-on-a-login-1840).

### One project can reach any site (#1876)

A switch in a project's Settings opens every public site to its jobs, apart from what you block ([any site](egress.md#any-site-for-one-project)). It is off for every project,
and nothing changes until a person turns it on.

- **Each machine's proxy is made again once.** Run `pi-dispatch up` and say yes to the new rules and the replacement; on rootless Podman with Quadlet units,
  `pi-dispatch service install --force`, which does not ask. Pause everything first: it cuts what running jobs have open. If you run compose yourself, copy `deploy/egress-proxy.conf` and, as
  `egress-private/endpoint-grant` with mode 0755, `deploy/egress-endpoint-grant`, both, before you recreate it.
- **Until then your lists hold as they did.** A job of a project with the switch on keeps to the lists on that machine. Network and doctor name the machine.
- **Upgrade every worker and console before anyone turns it on.** `projects.json` then says version 10, which an earlier release refuses: a worker that runs keeps the projects it read last, and one
  that starts does not start. To go back, take each `anySite` out and lower the version.
- `egress:reached:*` in Valkey is new: which sites such a project reached, one hash a day for seven days ([backup](backup.md)). Nothing older reads it.

### Give a task something (#1895)

A person can give a task words, pictures and any file ([give a task something](work.md#give-a-task-something)). Nothing changes until somebody does.

- **Upgrade every worker first, then the console.** A worker of an earlier release would run such a task without what it was given and say nothing of it. So while one of them is live, the console
  gives nothing to any task and names that machine.
- **A machine keeps files where it has a files store** (`PI_ARTIFACTS_DIR`, on by default). They stand under `.given/` there. Add that folder to your backup: no forge and no Valkey has a copy.
- **To go back**: an earlier release starts nothing from what was given and shows none of it. The files stay, and nothing of an earlier release removes them: delete `.given/` by hand once you will not upgrade again.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `given:*`: what each task was given, and files on their way to a machine, for an hour at most. It starts empty. An earlier release neither reads nor writes it. |
| `tasks:new` | An ask of the mode `add` may have `given`, the thing its run is for, and then no `body`, at the same version. An earlier worker leaves it alone. |
| Host registry | NEW `given`: `keeps`, `away` or `reads`. Absent from an earlier worker. |
| Queued jobs | Job data version 40: a run that was asked for with something its task was given. An earlier worker leaves it in line. |
| Waiting jobs | NEW reason `given-host`, with the machine in `owner`. An earlier console says that it does not know the reason. |
| Files store | NEW folder `.given/`, a folder a file. An earlier release leaves it alone. |
| Audit log | NEW rows `task-give` and `task-given-away`, which name the task, and `given-file`, which names a file by its id, its size and its machine. None has a word, a name or who sent it. |

### Automations without packages, and pi's small jobs, run on a login (#1840)

**An automation with `"packages": false` whose jobs use a Claude login ran nothing until now: each job was refused as `auth-adapter-disabled`. After the upgrade it runs, and it
uses your Claude plan.** Look in your triggers file for `"packages": false` before you upgrade. To keep such an automation still, turn it off on its page, or leave the login's package out: under **Extensions** on its Edit tab, or by its name in
`run.excludeExtensions`.

It loads the one package that [signs in with the login](global-pi-overlay.md#a-claude-logins-own-package), with its digest checked, and no other.

**pi's small jobs work on a login again**: a look at the goals, every draft, a council, a check of a model pool, and on a Claude login a review before a merge and a watch rule. Until now all of
them were refused on a Claude login, and those with no agent of their own failed as `model-not-allowed` on a ChatGPT or Google AI Ultra login. **What also asks a [decision model](subscription-auth.md#claude-community-compatibility) still needs an
API key**: the grouping of questions, a drafted answer, and a watch rule or a council with a decision model of its own. **So pi's own look at your goals
begins to use your plan as well**, once a day and after a new task ([how to keep it off](goals.md#what-pi-may-do)).

| Which part is new | What happens |
|---|---|
| The worker, with an older job image | A small job on a login is refused before it spends, as `job-image-login-alone-unsupported`. `pi-dispatch doctor` and Goals name the machine. Automations with `"packages": false` run on any image |
| The job image, with an older worker | As before the upgrade: the worker refuses on a Claude login. On a ChatGPT or Google AI Ultra login small jobs work already |
| An older console | It does not say beforehand that a look can't be made. Runs say why |

To go back, put the older worker and image back together. Nothing it stored is in the way.

### A quoted "Done when" is not the task's own (#1837)

A `Done when` in a code block of an issue, such as a template or a log, was taken as [what the task works to](work.md#when-a-task-is-done). It no longer is, so such an issue goes by its own list, or by
the one pi writes where it has none. **A task that ran before the upgrade keeps the lines it works to** until somebody changes them: on the task's page, or by an edit of the issue's own list after the task's first run on this version.
Look at the task's page where you think one of them is quoted.

### Antigravity says that its limits can be shown (#1841)

Where Google's agent Antigravity is on a machine and `PI_ANTIGRAVITY_BIN` is not set, Subscriptions and `pi-dispatch doctor` now name it and give [the line that shows its limits](subscription-auth.md#antigravity-on-a-machine).
Nothing is started until you add that line. A path that names no program is a warning of `doctor`. An older console shows neither.

**You need no such line for the sign-in of a machine's jobs (#1896).** Once you [sign in for them](agents.md#run-jobs-with-antigravity) in the console, the pages show its limits by themselves. Update the worker and the console together: with one of them older, the page shows what it showed before. New in Valkey: a field `<machine>:jobs` in `dispatch:agent-use`, which an older release passes over.

### A To do names the task you make of it (#1860)

[Make a task of it](questions.md#make-a-task-of-it) on a To do opens New task with its words, and the To do then links to the task. It stays open. **Upgrade the workers together with the console**: an older worker makes the task as well, and the To do gets no link to it. To go back needs nothing.

### A To do is finished right under its steps (#1872)

Done stands under the last step of a To do now, wherever you read it, as **Done, tell pi**. The form with three choices is gone: what was in it stands beside the steps. A site that was closed to pi has its button on its own line. [How it looks](console.md#a-to-do-on-its-task).

- **Nothing to do for it.** To dos that are open, their ticks and what was reported stay as they are, and every link you kept still opens.
- **Worker and console are better upgraded together.** With an older worker, pi reads of a To do with one step that the step was not ticked, while you said it is done.
- `egress:opened` in Valkey is new: who opened a site, for 30 days ([backup](backup.md)). Nothing older reads it, and to go back needs nothing.

### A review's finding may be a comment on an issue you have (#1835)

What a review finds beside a task's lines opened an issue each time. Where the same issue is open already it is now [a comment on that one](work.md#one-that-is-there-already), written with the account that opens issues. So that account needs the right to comment
in those repositories, which it has where [Add this to it](work.md#a-task-that-looks-like-one-you-have) works; without it an issue opens as before, and so it does where the worker can't read whether the issue's author may write there: on Forgejo only an administrator of the repository reads that of others, so there it is most often pi-dispatch's own issues that get the comment. Issues that opened before the upgrade stay as they are.

### Who pays for a model is named as it is (#1844)

Models and an automation's page took any login of a provider for the payer. They now go by the worker's own rule, so **a name on them can change while nothing else did**: where they said Claude, they may say Anthropic API, or both. What
your jobs use is the same as before. Look at it once: an automation you took to be on your plan may be on the key, because no machine has that login as its default or because it is fixed to another machine.
[Which work uses which login](subscription-auth.md#which-work-uses-which-login) says how to change that.

- A pool whose jobs are all refused, since its choices leave no login for one of its providers, now says so of each of its models.
- With no triggers file, jobs held to a group of logins wait. The pages called them refused.
- Where the groups of logins can't be read, a pool says of such a model that nobody knows who pays, and names the groups (#1868). It named the plan.
- A project's login names the comment automations of Azure DevOps too, since they take the comments of every repository there (#1865).
- `dispatch_models` GAINS `payers`, and `refused`, `payerUnread` and `loginUnread` on a pool's candidate. One with `payerUnread` has no `onPlan`.

### Jobs can run with Antigravity (#1843)

Google's own agent can run jobs on the models of a Google AI Ultra plan, from the 5 hours and the week that Google gives it beside pi's month. [How to start with it](agents.md#run-jobs-with-antigravity). Nothing changes until somebody signs in for it on a machine **and** its models are set to it.

> **Did you set models to Antigravity already?** Up to now that only kept jobs from running. After you sign in on a machine, they run with it there. Look at Spend > Models > **What runs each model** before you do.

- **Worker, console and job image go together.** An older image can't be tried out, so jobs set to Antigravity are refused on it as [`agent-trial-failed`](reasons.md#agent-trial-failed). pi's jobs run as before. A console of an older release says that no job runs with it.
- **Update every worker before you choose it.** A worker of an older release refuses a new job with these models as [`agent-not-allowed`](reasons.md#agent-not-allowed), and that job does not come back by itself. Once Antigravity has begun a job it is version 39, and an older worker leaves it in line.
- **On disk**: `agent-auth/` beside the settings file, or beside `PI_AUTH_STORE_DIR` where that is set, holds the sign-in. It is made at the first sign-in, and a [backup](backup.md) takes it along as a secret. No folder job may start in it or above it, and a worker does not start where it lies in the overlay, the jobs folder or the sandbox folder.
- **Network**: a job of Antigravity reaches three addresses more than your list has, and no other job does ([which](agents.md#run-jobs-with-antigravity)). To keep them shut, block them.
- **A secret of yours named `PI_AGENT`** is refused now: the worker hands that name to a job itself. Give yours another name.
- **Reasons**, new: `agent-signed-out`, `agent-trial-failed`, `agent-venue-unsupported`, `agent-address-blocked`, `agent-did-nothing`, `agent-stopped`, `agent-tools-lost`, `agent-model-unknown`. A job that waits says `agent-limit`, `agent-busy` or `agent-trial`.
- **pi packages, and extensions in your overlay folder,** keep an automation from Antigravity, unless it has `"packages": false`. `import-pi` may have put yours there.
- `/api/spend` GAINS `agentUse` and `agentRuns`: what was used of Antigravity's limits, as shares. Such a run has no list price.
- **The sign-in is a button** (#1870): Settings > Connections > Subscriptions, under Antigravity. Each machine has its line there. A worker of an older release has none, and says so.
- **Audit log**: two new actions, `host-agent-login` and `host-agent-logout`. Neither holds an account's name or a code.
- **To go back**: let pi run the models again on Models, and let the jobs of Antigravity end. Then press **Sign out** for each machine, or run `pi-dispatch agent sign-out antigravity` on it. An older release reads neither `agent-auth/` nor what these runs used.

### A list that began on a plan never goes on with a key (#1869)

Each try of a job with a list of models now says whether a plan was to pay for it (`onPlan` in `dispatch:model-attempt:*`), and a later try keeps to that. Before, a job could go on with an API key after somebody changed what runs one of its
models between two tries, and a job that went on after an answer or an approval could do so where Antigravity has the first model of its list. It now waits for a plan of its list. With none left it ends, as [`auth-mixed-billing`](reasons.md#auth-mixed-billing), [`auth-connection-missing`](reasons.md#auth-connection-missing) or [`model-failover-no-candidate`](reasons.md#model-failover-no-candidate). A worker of an older release neither writes nor reads the word, so this holds once every worker is updated, and for a question that was asked after that.
A job whose earlier try may have done some of the work also stays with its model and its agent, in a list and in a pool, whatever its last try did. Before, a later try that did nothing could let another model do all of it again. So such a job waits for its own model, and no longer goes to one with more room for text.

### Antigravity is a user of its own (#1842)

**Try another agent** tries Antigravity 1.6.7 now, as a user of its own beside the job, so what a job runs can't read its sign-in. [What was seen](agents.md#try-another-agent).

- **Try it again.** A trial counts for one version, so what you saw of 1.6.5 is shown as an older one. Until then **What runs each model** can't be changed to Antigravity. What was set to it stays set, and waits as it did.
- **Worker and job image go together for a trial.** The image says `agentApart` instead of `agentTrial`. An older worker says that this image is from before a trial, and this worker says it of an older image. Jobs don't ask for either.
- **On disk**: the new trial builds its image again, and takes the one of 1.6.5 away.
- **An image of your own** on ours needs nothing new. Don't give it a user or a group with the number 64321: that is Antigravity's.

### A session can handle requests for you (#1736)

Nothing changes until you let one. Under **Settings > Access > Handling requests for you** you let one agent token read the open requests of the projects you tick, and answer, report, tick or withdraw them on your words, for 90 days at most. You say how many answers a day it
may send and how many dollars their runs may cost. [What it may and may not
do](console.md#a-session-that-handles-your-requests) says what it can never do. The new command is `pi-dispatch requests list | show | answer | report | tick | withdraw`.

| What is new | What it means for you |
|---|---|
| `requestGrant` on an agent's entry in the console's tokens file | An older console keeps the field, and its sessions can do nothing with it. A console of this version that comes back takes the grant up again until its last day, so stop it first if you go back for good |
| `for`, `onWordOf`, `why` and `link` in the audit log | What reads the log as JSON meets more fields: `for` on the rows of such a session, and the other three on any withdrawal that gave them |
| Job data version 38 | The job that takes an answer that a session sent says for whom. An older worker holds that job (`newer-release`) until one of this version takes it, spending nothing. An answer you give yourself is not such a job. Upgrade every worker before you let a session answer |
| `requests:handled:*` in Valkey | Who handled a request for whom, for its pages. [Kept and backed up](backup.md) with the rest |
| `requests:day:*` in Valkey | What each session sent today. Lost, its limits begin again for that day |
| A new token for an operator | Ends the grants that operator gave before it, so give them again |

**A right token no longer uses up the sign-in limit.** The console takes a number of sign-ins a minute, for everybody together. Until now a right token counted too, so a script that signed in for each command could shut everybody out. The first 60 right ones a minute no longer count. A wrong one counts as before.

### Two requests that got lost, and a preview that was too low (#1857, #1856, #1859)

- **A question asked while your last answer still waited for its run was dropped.** It now [opens once that run is over](questions.md#asking-again-and-the-caps).
- **A change to a protected file that you approved and that came back sent no message.** It [sends one](notifications.md#pi_on_needs_person-when-something-waits-for-you) now, and its row says since when it waits this time.
- **A preview said that a run costs nothing where a [model role](model-roles.md) could still pick a paid model.** It now names the cap, as "may cost up to" where the role picks. What a run really costs or reserves did not change.

**Update every worker.** A question that waits behind an answer makes that record version 10. An older worker leaves the record alone, and the answer with it, until a worker of this version takes it. An older console says that a newer release wrote it. To go back, answer what is open first and let
those runs end.

### A hung command no longer ends the whole run (#1850)

A command that does nothing for the idle limit is now stopped by itself, once in a run, and the AI is told so and goes on
([how](job-limits.md#the-hung-command-ends-first)). Until now the whole run ended.

- **This is on after the upgrade**, and there is nothing to set.
- **A run that hangs twice ends after two idle limits**, where it ended after one. If you pay for a slot by the minute, look at `PI_JOB_IDLE_MINUTES`.

### A run that hung says on what (#1850)

A run that ends as `idle` or `stalled` names the tool that was open and what its programs waited on
([what it says](job-limits.md#what-a-stopped-run-was-waiting-on)). Nothing to set.

- **It needs the job image, the worker and the console of this release.** Rebuild the images you made from ours. With an older one of the
  three a run ends as it did, and its page says nothing more.
- **New in stored state**: `limits.hung` and `limits.ended` in a run record, closed words only. An older console ignores it. Going back needs nothing.

### Fixes of the worker, the receiver and the services (#1845, #1846, #1849, #1852, #1864, #1877)

**Two things to do:**

- **On a Mac with Homebrew's Node, install the services once more**: `pi-dispatch service install --force`, and the same with `--receiver` and `--console` where you have those. They name Homebrew's fixed link from now on, so the next `brew upgrade` leaves them working ([service](service.md)). `pi-dispatch doctor` names the ones that need it.
  The **metrics timer** is not one of those services: turn it off and on again in the console. On each computer where you installed the
  sandbox opener, run `pi-dispatch opener install --config sandbox-hosts.json` again.
- **On GitHub, look at how you start a job by label.** The label you add now [picks the trigger](triggers.md#trigger-types-what-fires-each-one-and-what-it-runs). Until now any label on an item that carried a job label started that job again. If you used that to run a job again, take the job label off and put it back.

What else is different:

- **Two job labels put on together start both jobs.** The first trigger in the file used to take both.
- **A job that used its tools ends at any limit of its subscription**, also when the plan shows room right after ([a limit while a job runs](subscription-auth.md#a-limit-while-a-job-runs)). Starting it again could push or comment twice.
- **A ChatGPT plan that says in words alone that it is full counts as full.** Its model rests, and a pool draws another one without losing an attempt.
- **A container that hung while it was starting is tried again**, where it ended as `idle` before.
- **A failed folder run that an event started leaves Needs you** once the same automation worked there again.

There is nothing to move. An older worker or receiver keeps its own rule, so update them together.

### A fix needs five runs from before it (#1652)

Zero touch calls a fix Helping, No change or Worse only where at least 5 runs of the automation came before it, in the same time as after it. A fix with fewer reads
[Observing](zero-touch.md#see-whether-a-fix-helps) from now on, and says how many there were. Where a part of those days is not covered it reads Unknown, as before. Nothing is stored differently.

## 5.9.1: goals with subgoals, the tasks you have already, pictures with a task, and when it is done

5.9.1 ships everything since 5.9.0. First what to do and in which order, then what changes by itself and how to go back. Each new thing has a part of
its own under that.

**One thing starts paid work without a new setting**, so decide about it first: pi looks at your goals by itself, for at most $0.40 a look and
$1.60 a day ([how to keep it off](#pi-looks-at-your-goals-by-itself-and-that-costs-money-1674)). It begins only where there is a goal.

### What to do for 5.9.1, in this order

**Before you upgrade**, look at two things. Your `PI_ON_NEEDS_PERSON` script, if it counts its arguments or names each event
([what it gets now](#a-message-says-where-it-leads-and-a-finished-task-can-send-one-1724)). And your triggers file, with `pi-dispatch triggers check` of this
release. Then back up.

| | Step | What it gives | Until it is done |
|---|---|---|---|
| 1 | **Pause everything**, and wait until no job runs | Nothing is cut off | |
| 2 | **The job image**, on every machine, and the images you made from ours | Tables in a question, steps a person can do, what proved each line, a draft that looks at your pictures, what pi organises and drafts | A job that needs it is refused before it spends anything, and every other job runs as before |
| 3 | **Every worker**. A machine that was switched off: before its worker starts | Goals, times and messages, plans and sign-ins, one run for one issue | It leaves what it does not know in line for a newer one, or refuses a file that has it |
| 4 | **The receivers and pollers** | They read the new fields of the triggers file | They refuse a file that uses one, and keep the rules they had |
| 5 | **Every console and `/dispatch`** | The new pages | It cannot show a request with a picture, a table, a photo or steps |
| 6 | **`pi-dispatch doctor` on every machine, then resume** | | |
| 7 | **Only now use what is new**: a shared pool, `onlyLogins`, `loginGroups`, `modelAgents` and `agents` in the files, pictures with a task, Add this to it, It came back, a goal's tasks, and a version 3, 4 or 5 on the page of an always-on automation | | |

**With all machines on 5.9.0**, [Fleet > Upgrade](#the-order) does steps 1 to 4 and the doctor, one machine at a time. By hand, on one machine, in its deployment folder:

```bash
pi-dispatch pause
pi-dispatch status                    # again, until it shows no active job
docker pull ghcr.io/edgehero/pi-job:<version>   # then set PI_JOB_IMAGE=ghcr.io/edgehero/pi-job:<version> in .env
umask 022
npm install --save-exact @edgehero/pi-dispatch@<version> @edgehero/pi-dispatch-receiver@<version> @edgehero/pi-dispatch-admin@<version>
pi-dispatch triggers check            # the new release's own check: correct what it names before you restart
pi-dispatch service restart
pi-dispatch service restart --receiver   # leave out if you have no receiver
pi-dispatch service restart --console
pi-dispatch doctor
pi install npm:@edgehero/pi-dispatch-admin@<version>   # then start pi again, for /dispatch
pi-dispatch resume
```

On rootless Podman the pull is `podman pull`.

### What 5.9.1 changes by itself

- **pi looks at your goals**, gives a task the goal it is for, and proposes the rest ([below](#pi-looks-at-your-goals-by-itself-and-that-costs-money-1674)).
- **A review has to prove each line of Done when**, and may send back a change that it would have passed before
  ([below](#a-task-that-is-done-says-when-who-merged-it-and-what-proved-it-1699)).
- **Messages you did not get before**: a sign-in that ends soon, a machine that does not answer, and a task that takes much longer than usual. Each kind has a
  [switch](notifications.md#the-switches).
- **The credit that comes with a plan goes first** for every automation with a limit in dollars, unless you set it up before.
- **A roadmap reads 400 open items** of a project, where it read 200, so in a larger project its next run costs more.
- **A job of more than 4 GB may have more processes** ([below](#a-job-with-more-memory-may-have-more-processes-1739)).

### How to go back to 5.9.0

1. **While 5.9.1 runs**, answer or withdraw each request that has a picture, a table, a photo or steps, and each To do that says what pi tried. 5.9.0 shows none of
   them, and their runs wait.
2. **Take out of `triggers.json`** each `modelAgents` block and each `agents` of a pool (version 29), each `onlyLogins` (28), and the name of each shared pool, for
   which its automation gets one model or a pool of its own (27). Then lower its `version`. A login group's `prefer` and `hours` go too.
3. **Take `onlyLogins` out of `projects.json`** (version 9), and lower its `version`.
4. **Let the jobs in line that need 5.9.1 end, or cancel them.** 5.9.0 holds them as `newer-release` and spends nothing.
5. **If machines have a password of their own**, give each the shared one again in its `.env` before you put back the machine that keeps Valkey.
6. Then [the usual steps](#rolling-back). What 5.9.1 wrote and 5.9.0 does not know stays unread, and goes by itself. Your goals from `projects.json` are there again.

### The lifecycle feed says at once that a job was started again (#1780)

- **A program that reads the [lifecycle feed](lifecycle-feed.md#a-job-that-is-started-again)** now finds a `deferred` line after a job's `ended` where a person retried it, and two
  `admitted` lines with one id for a re-run. Take `ended` as final unless a `deferred` or `started` line of the job follows, and count jobs by `jobId`. No new event, field or reason.

### A question can show a picture and a table (#1704)

- **[A table](questions.md#a-table-in-a-request)** can stand in a request where text stood. pi writes one by itself where you have to compare things. Nothing to do, but it needs this release's job image too.
- **[An always-on automation](residents.md#a-picture-or-a-table-with-a-question)** can now show pictures and tables with its questions, from a page of version 4, where its worker says that it reads one
  (`PI_RESIDENT_PAGE_VERSION=4`). Only operators see the pictures.
- **Does your automation keep a picture whose name begins with `ask-` as a page?** That name now means a picture for a question. Such a picture is no longer one of its pages, and its kept copy goes: give it another name.
- **Upgrade the consoles before the workers** that run such an automation. An earlier console says that a newer release wrote its question, and nobody can answer it there.
- **Going back to 5.9.0 while such a question is open?** Take it off the automation's page first, on this release, and ask under another `key` after that: 5.9.0 leaves that one alone for up to 32 days.

### A photo for an always-on automation (#1653)

- **[Its To do](residents.md#a-to-do)** can ask for a photo, as a task's could. It is a file in the automation's `/inbox`, beside the answer that names it, and it is removed when the To do leaves the automation's page.
- **Your automation has to write a page of version 5** for it, where its worker says that it reads one (`PI_RESIDENT_PAGE_VERSION=5`). An automation that asks for no photo changes nothing.
- **Upgrade the consoles before the workers** here too: an earlier console shows such a To do as written by a newer release.
- **Going back to 5.9.0 while such a To do is open?** Do as with a question that shows a picture, above.

### Pictures with a new task (#1697)

- **[Up to 4 pictures](work.md#pictures-with-a-task)** go with a new task, a task on a folder and each task of a goal. pi gets them as files in every run. The issue on the forge says only how many there are.
- **A draft of a task with pictures costs up to $0.15**, in place of $0.05. The button says so. If you set `PI_TASK_DRAFT_COST_USD`, that stays the limit for both.
- **A proxy in front of the console** has to let `POST /api/task-picture` through with a body of 3 MB, as it does for a To do's photo.
- **Upgrade every worker before you use it.** One of an earlier release leaves such a task alone, and it waits for one that brings the pictures along. With none, New task says after 5 minutes that no machine took it.
- **For a draft that looks at them** it needs this release's job image too. With an earlier one pi drafts from your words, and the page says so.

### About when a task is done, and a message when it takes long (#1699)

- **[A task says about when it is done](work.md#about-when-a-task-is-done)**, measured on the last 20 tasks of its automation. The list starts empty, so you see no time until 5 tasks of that automation are finished on this release.
- **One message goes out for a task that takes longer than all of those**, as the event `late` of `PI_ON_NEEDS_PERSON`. It is on after the upgrade. [Turn it off](notifications.md#the-switches) on Settings, or give your script a line for it.
- **Upgrade every worker.** One of an earlier release keeps no time and sends no such message. While both run, any upgraded worker looks at all tasks.
- **Going back is safe.** An earlier release leaves the new keys alone, and they go by themselves.

### A task that is done says when, who merged it and what proved it (#1699)

- **[The page of a finished task](work.md#a-task-that-is-done) leads with its day and time**, how long after your last answer that was, who merged it, each line of Done means with what proved it, and what it cost.
- **What proves a line needs the new job image** ([`reviewProof`](job-image.md)). On an older one a line is true without a proof, and nothing else changes. Rebuild derived images on the new base.
- **A review has to prove each line now.** One it cannot prove counts as not true yet, so a review may send back a change that it would have passed before.
- **It starts from here.** A task that was reviewed before the upgrade shows no proof. One that merged before it says "Merged" without a name, unless a worker still looks at it.

### New task shows tasks that look the same (#1698)

- **[While you write a new task](work.md#a-task-that-looks-like-one-you-have)**, the tasks of the project that say the same stand under your words, open and closed. It costs nothing and no model reads it.
- **It fills up from here.** pi-dispatch lists a task's title from this release on, as the task moves. What the forge has is found from the first day, but for Azure DevOps.
- **Add this to it** puts your words on an open issue as a comment and starts the automation that listens to comments there. **Upgrade every worker before you use it**: one of an earlier release leaves it alone, and with none New task says after 5 minutes that no machine took it.
- **On GitLab** New task and Make a task on a roadmap no longer take a line that begins with a command, such as `/close`. GitLab carried it out, by pi-dispatch's account.
- **It came back**, on one that was fixed, gives pi what was tried, and the third time the preview asks whether pi starts at all. It counts from here: a task that came back before the upgrade counts once.
- **On a goal** an open issue can take the place of one of its tasks. **Upgrade the machine that keeps that roadmap first**: one of an earlier release reads no goal that uses an issue or has one that came back, and after 15 minutes the page says that no machine took it.
- **A proxy in front of the console** has to let `POST /api/same-tasks` through. Without it the part is never there, and all the rest works.

### Two requests for one issue no longer run twice, and a resident's answers keep their numbers (#1737, #1761)

- **A second request for an issue whose job waits on one machine's own queue** now ends beside it. Before, it took that job's place and both ran. While a machine still runs an earlier
  release, it can do so for the requests it picks up, so upgrade the workers together. Nothing to do for what waits already.
- **If a resident of yours has pages, questions or messages**, run `pi-dispatch doctor`: it warns where their folder is in the system's temporary folder, which is emptied by itself. Set
  `PI_RESIDENTS_DIR` to a folder that stays, and move what is there while the worker is stopped.

### A job with more memory may have more processes (#1739)

- **Above `4g` the [limit](sizing.md#how-many-processes-a-job-may-have) grows**, 128 for each GB: 1,024 at `8g`, 1,280 at `10g`, at most 4,096. It was 512 for every size, and a large build
  that reached it could hang without an error. A job of `4g` or less keeps 512. Always-on automations follow the same rule at their next start.
- **A run says when it reached the limit**, under Resources. That needs this release's job image too.

### pi looks at your goals by itself, and that costs money (#1674)

**After this upgrade pi [organises your goals](goals.md#let-pi-organise-them) without being asked, for at most $0.40 a look and 4 looks a day: up to $1.60 a day for the whole
deployment.** It begins only where there is a goal, so also where `projects.json` has one. It gives tasks a goal by itself, with an Undo, and asks you about everything else. It starts no run.

- **To keep it off**, set `PI_GOALS_LOOK_COST_USD=0` for the worker and the console before you upgrade. That turns off your own **Organise with pi** too.
- **To be asked first**, press **Organise with pi** on Goals after the upgrade, and switch off **Look by itself**. Your own press still works. Switch off **Give a task a goal** and pi asks before every change.
- **Upgrade the job image with the workers.** An older image is refused before it spends anything (`job-image-goals-draft-unsupported`), and an older worker leaves the job alone.
- **Each look counts in your budgets**, with its whole cap held before it starts. Where a budget is full there is no look that day.

### What each agent can do, in a table (#1320)

pi still runs every job, and nothing changes for one. [What each agent can do](agents.md) is a new table on Fleet, opened from **All 14 promises**, and an
automation's Edit tab says under **Runs in** what its agent has to do.

- **`run.agent` is a field of a trigger now**, and takes `"pi"` alone. A file that already holds another value there, or a word close to it such as `agents` or
  `runWith`, was read without a word before and is refused now. The check that says so is this release's own: see step 21 of [Before you start](#before-you-start).

### Try another agent, for free (#1320)

Settings > Updates has **Try another agent**: Google's Antigravity on a stand-in model, in a container without a network. [What it does and says](agents.md#try-another-agent). Nothing changes for a job by that.

- **It needs the job image of this release** (its label says `agentTrial`; from 5.10.0 on `agentApart`, [its own part](#antigravity-is-a-user-of-its-own-1842)), and the worker of the machine you pick.
- **New in stored state**: a Valkey hash `agents:trial:antigravity` with a line for each machine, and an image `pi-dispatch-agent-trial` on that machine. An older release reads neither. To take both away:
  `docker image rm` that image, and delete that key.

### A provider's models can have another agent (#1778)

Spend > Models has **What runs each model**, and a pool can hold a model once with each of its agents. [How it works](agents.md#which-agent-runs-a-model). Nothing changes until a person chooses it. In 5.9.1 no job ran with Antigravity: what was
set to it was left out of a pool, or refused as `agent-not-allowed` with nothing spent. [That changed](#jobs-can-run-with-antigravity-1843).

| What | What changed |
|---|---|
| Triggers file | NEW block `modelAgents` and NEW `agents` in a pool, both version 29. An earlier release refuses such a file whole, so a receiver keeps the file it had and a worker holds its jobs. |
| Job data | A job of an automation's own pool with `agents` is version 36, so an earlier worker holds it. Every other job is what it was. |
| A pool's stored draw | NEW `agent` and `agents`, only where the pool has them. |

**To go back**: let pi run the models again on Change models, and take the split out of each pool that has one. Then the file needs no newer version for it.

### Three starter skills that pi left out are used now (#1778)

pi could not read the first lines of `state-of-things` (`founder-weekly`), `voice-check` (`marketing`) and `compliance-check` (`sales`), so runs worked without them: the Monday page of `founder-weekly` had only its one-line task to go by.

- **If you use one of these starters**, open its page after the upgrade: it says that a newer version is out. [Upgrade it](starters.md#upgrading-one) and its next run has the skill.
- **Its runs may do a little more than before**: `marketing` and `sales` now check each draft before they keep it. Their cost caps stay as they are.
- **`support` says the same.** Only the quotes around one description changed there, and nothing it does.

### Settings has a page for what every job gets, and four pages that lead with what matters (#1722)

- **The settings of a job moved to a page of their own**, [Defaults for every job](console.md#defaults-for-every-job) (`/settings/defaults`): every setting, the `.env` file, the pause windows and
  the scoped limits. This browser's times and three switches stay on Settings. Old links and bookmarks open the new page, with the form they opened.
- **Secrets, Access, Updates and the audit log** say in lines what they said in tables. The tables are one click away, on the same page.
- **Nothing is stored in another way**, and no setting, action or permission changed. An older console beside a new one shows the same facts.

### A Google sign-in shows the end that Google named (#1756)

- pi-dispatch said that a Google AI Ultra sign-in lasts a week. Google can end it much sooner: one ended after 75 minutes. **The page now shows the end that Google named** at the
  sign-in or at the last renewal, and a week only where it named none. A sign-in
  that lasts less than a day and a half is not warned of right after you made it: you hear when it has ended. Nothing to do. A login that you signed in to with 5.9.0 gets its end
  at its next renewal, which its machine does by itself, and an older one at its next sign-in.

### A task says who opened it and who replied (#1792)

- **What happened on a task's page begins where the task did**: who opened it, who replied, each with a first sentence, and what picked it up. [Only operators read those words](work.md#what-the-record-holds).
- **It comes with the next look** of an upgraded worker at a task that is still followed. Until then the page says nothing of it. A task on Azure DevOps has none.
- **A look reads the comments of an issue or a pull request once for each change of it**, with the read permission pi-dispatch already has, and starts no run and no model. That is two to four more requests to the forge for an issue, about nine for a pull request on GitHub, and up to one for each of its newest twenty reviews on Forgejo. An item nobody changes is read again after six hours on Forgejo and GitLab, and not at all on GitHub.
- **The words are kept in Valkey** for 35 days after the last look, in a key of their own, `work:sd:`. An older worker or console never reads it.

### Ten more pages say one line a thing (#1792)

Starters and the page of one, Backup, Integrations, Notifications, Always on and a new always-on automation, Answer rules, and a project's Runs and Timeline are drawn anew.
Every address and link still works, and one to a part of the old pages opens what took its place.

- **A change that lets an answer rule do less applies at the press**, with an Undo: only sorting, or one kind of question fewer. Any other still opens a preview.
- **Adding an integration now lets pi read, and nothing else**, until you tick **pi may write too**. What you added before stays as it is. Add one again without the tick, and its `-write` name goes:
  an automation that names it is refused before it starts.
- **An always-on automation has a switch.** Off pauses it at once, as Pause did. On again still opens Resume's preview, since it may spend.
- **Nothing is stored in another way**, and no address, setting or permission changed. An older console beside a new one shows the same facts.

### A message says where it leads, and a finished task can send one (#1724)

- **Your `PI_ON_NEEDS_PERSON` script now always gets eleven arguments** ([which](notifications.md#pi_on_needs_person-when-something-waits-for-you)). The first five are as they were, and `priority` is empty where
  it was left out. A script that reads `$1` to `$5` keeps working. One that counts its arguments, or uses `$#`, has to change.
- **To have a message open the request itself**, use `${10}`, with the braces, in place of `/parked`, as [the example](notifications.md#pushover) does.
- **A finished task sends one only where you pressed Tell me when it is done** on its page, as the event `done`. A script that names each event it knows needs that one too.
- **Upgrade the workers together.** An older one gives the old arguments and never looks at the tasks you asked to hear of.

### A machine that does not answer says so, and an invitation works for a day (#1734)

- **You may get a message you did not get before**: a [machine that has not answered for 10 minutes](multi-host.md#a-machine-that-does-not-answer) while work waits for it, and one when it is back, as the event
  `machine` of `PI_ON_NEEDS_PERSON`. It needs a second machine to send it. Switch it off on **Settings > Notifications**.
- **It starts with the upgrade.** A machine is known from the first beat of a worker of 5.9.1 on. One that was off before that is not mentioned.
- **A link that [invites someone to look along](console.md#invite-someone-to-look-along) works for a day**, where it was 60 seconds, and only its button uses it. The link of an operator still ends after 60 seconds.

### A goal is completed, and then proven (#1723)

- **"Reached" is two steps now**: [completed](goals.md#completed-and-then-proven), its work is done, and proven, it held for 7 days and a test passed. Only a build of `main` from before this change had goals that were reached. One that was so by its parts is proven, on the same day; one you called reached is completed, on the same day.
- **Every goal whose parts work and whose tasks are done is completed** at the first look after the upgrade, on the day that became so. The old rule waited until its parts were proven.
- **Upgrade the workers together.** While an older one runs beside a newer one, each look of the older one forgets the two steps: What happened says "completed" again, the 7 days and the day it was proven start from that look, a goal that
  got a task since is open until that task is done, and a "Not yet" can be lost when the older one writes the goal. Only builds of `main` from before this change do so. 5.9.0 reads none of it.
- **Old links** to Goals with `show=reached` or `news=reached` open Proven.

### Goals have subgoals and a page of their own (#1674)

[Goals](goals.md) is a new page in the sidebar, and each goal has one too: its subgoals, its tasks, its slack from day to day and what happened to it.

- **Your goals are there at once.** The `goal` of each project in `projects.json` is one, and so is every plan of New task that is still kept. Nothing is written to `projects.json`, now or later.
- **A goal is set in another place.** The form on a project's Roadmap tab is gone: a goal is made on Goals, and changed on its own page. A goal that a project no longer has is ended there. From its first
  change in the console what you saved counts, and a later edit of the file changes that goal no more; its page says so where the two have another day.
- **A goal with a task of its own in Later is not in time**, on every page. Give no task to a goal and nothing of its slack changes.
- **A part on [Progress](progress.md) counts its tasks on the roadmap.** 5.9.0 never saw them there, so a part whose tasks were only on the roadmap read as not started. It says planned after the upgrade.
- **A project's Roadmap has a row for each goal** in place of three lanes, and its timeline has a tab of its own. Everything else of the page is behind a line under **The rest of it**. Old links and bookmarks open what they opened.
- **A move that changes a goal asks first.** It used to apply at once. Its preview says the slack of each goal before and after. A project without goals keeps the old way.
- **Needs you puts what holds up the most goals first**, on every page. Without goals its order is as it was.
- **Upgrade the workers before you copy the new example flow.** `roadmap-keeper` may now say for which goal it moves something (`forGoal`), and only where the worker's snapshot has `goalList`. Your own copy of the flow goes on as it is.
- **The story starts with the first check** of an upgraded worker. One worker checks how the goals stand every 10 minutes. That asks no forge and no model, costs nothing and starts nothing. It is another thing than pi's own look.
- **Upgrade the consoles together.** One of 5.9.0 still shows the goals of `projects.json` alone, and its form still writes that file.
- **Going back to 5.9.0**: `projects.json` is as it was, so the goals it holds are back. The goals you made here and the tasks you gave them stay in Valkey, unread, until you upgrade again.

### Home, Tasks and a task are calmer, and every preview asks one question (#1706)

- **Home** has a line to say what pi should do, the first thing that needs you, your goals, the lanes as numbers and today. What stood there before has [its own place](console.md#home), and old links lead there.
- **Needs you is on Tasks**, over the board, with the first request open beside the list. `/parked` is its tab. The tabs Decide, Do and Approve a change are gone: what one button settles stands apart under **One press**.
- **A preview** asks a question, says at most four things, and its button says it again with the most it may pay. All the rest is behind **Every detail**.
- **On a phone** the bar is Home, Goals, Tasks, Ask pi and Menu. Menu has the other sections.
- **Unpin** moved from Home to [every kept page and file](console.md#every-kept-page-and-file), and the agents' writes from Home to [the audit log](console.md#the-audit-log).

### A To do holds the command, the page or the message itself (#1743)

- **[A step](questions.md#a-step-holds-the-thing-itself)** says where it is done and has the command with Copy, the page to open, the message to send or the work by hand. pi gets a step back that only names a file.
- **[Ask pi for the steps](questions.md#ask-pi-for-the-steps)** is new and is paid, for a request that is open already: up to $0.20 a press. Nothing asks for it by itself. `PI_TASK_DRAFT_COST_USD` is its cap where you set that, and 0 turns it off with the drafts.
- **Upgrade the job image with the workers.** An older image writes steps as lines, as before, and is refused before it spends anything where a person asks pi for the steps (`job-image-steps-draft-unsupported`).
- **Upgrade the workers and the consoles together.** A request with such a step is a question record of version 6, which an older worker or console leaves alone and says it cannot read. One whose steps are all lines keeps its version. An ask for steps is a job at data version 33, which an older worker leaves for one that reads it.
- **An always-on automation** writes such a step on a page of version 3, and only where its worker says that it reads one (`PI_RESIDENT_PAGE_VERSION=3`).
- **Your script for what waits for you** gets [two more arguments](notifications.md#pi_on_needs_person-when-something-waits-for-you) for such a To do, behind the priority. One that reads the first five goes on as it is.
- **Going back to 5.9.0**: finish or withdraw the requests that have such a step first, on this release. 5.9.0 shows none of them, and their runs wait.

### You can say no to a To do, and open the site that was closed to pi (#1745)

- **[I don't agree](questions.md#when-you-dont-agree)** is a new answer of every To do, also of one that is open already: pi looks it up, does it itself, does it another way or leaves it out. **Can't do this** moved into it.
- **[What pi tried first](questions.md#what-pi-tried-first)** stands on a To do that pi asks after the upgrade. A site that was closed to it can be opened from there. Nothing opens by itself.
- **Upgrade the workers and the consoles together.** Such an answer, and a To do that says what was tried or names a site, is a question record of version 7, which an older worker or console leaves alone and says it cannot read. The run of
  such an answer is a job at data version 34, which an older worker leaves for one that reads it.
- **Upgrade every machine before you tick Do this every time.** An older worker or console that writes to the project's list of settled answers drops the rules from it.
- **Upgrade the job image with the workers.** An older image does not ask the agent what it tried, and refuses the same To do no second time. All answers work with it.
- **An [always-on automation](residents.md#a-to-do)** may read `lookup`, `self`, `another` or `leave` as `outcome` in its inbox. Look whether yours goes on well with a word it does not know.
- **Going back to 5.9.0**: answer or withdraw the To dos of this release first, on this release, and take back the rules you kept. Sites you opened stay open there too, as every site on a list does.

### New task is a page, and pi can draft a goal's tasks (#1707)

- **[New task](console.md#new-task)** is a page of its own in place of a window over the board. Its address, its options and N are as they were. **Escape no longer leaves it.** It closes an open preview.
- **A task can be for a goal from the start**, on a forge and on a folder, and so can the tasks of a plan.
- **[Draft its tasks](work.md#let-pi-draft-a-goals-tasks)** is new and is paid: up to $0.05 a press, the cap a draft of one task has. Nothing asks for one by itself. `PI_TASK_DRAFT_COST_USD=0` turns both off.
- **Upgrade the job image with the workers.** An older image is refused before it spends anything (`job-image-plan-draft-unsupported`), and an older worker leaves the job alone.
- **Upgrade the job image and the workers** and a question can say what pi read and found there. Until then a task shows the paths alone. No job is refused for it.

### Questions, protected files, faults and main are one kind of request (#1719)

- **main of a project has a page**, `/projects/<id>/main`: whether it works, what was merged, and the question once pi has tried enough. The Overview and Home have one line that leads there. Old links to the card open the page or the line.
- **Upgrade the workers with the console.** The page says what each round of a fix came to, which only an upgraded worker writes down. A round from before the upgrade, or of a worker of 5.9.0, has no line there. Nothing else changes, and going back needs nothing.
- **Several questions at once** end with **Check and send**, which was Submit, and **Something else** is what Type your own was.

### A project of more than 200 open items, and what its goals say (#1688)

- **A roadmap now reads 400 open items of a project**, it was 200. In a project with more than 200 the next update sees the rest for the first time and may move and forecast them, so its snapshot is larger and that run costs more.
- **The days left of a goal are "not known" where open items of one of its projects were not read**: a repository that did not answer, one this worker has no credentials for, or more than 400 open items. Before, the days came from the part that was read, and nothing said so. The goal's page names the project.
- **Right after the upgrade a goal may say "not known" for about half an hour**, until the worker that keeps the roadmap has looked at the forge again. Where the roadmap's automation is switched off nobody looks, and it stays so until it is on. That is where a read from before the upgrade was cut, on GitLab and Forgejo also where only links were not read. That look costs nothing.

### Settings, Connections and Ask pi say one line a thing (#1717)

Settings, Connections and Ask pi are drawn anew, and subscriptions and MCP servers have pages of their own (`/settings/connections/subscriptions`,
`/settings/connections/mcp`). Every address and link still works, and one to a part of the old pages opens what took its place.

- **Two switches turn a kind of message off for every machine** ([the switches](notifications.md#the-switches)): Valkey key `notify:off`, new. Both are on after the upgrade, so nothing changes until you press one.
- **Upgrade every worker before you count on a switch.** A worker of 5.9.0 runs its scripts whatever it says. Each upgraded worker says in its heartbeat that it listens (`notifySwitch`), and Settings names one that does not.
- **Going back to 5.9.0**: its scripts run again whatever the switch said. The key stays, unread, until you upgrade again.

### How full Antigravity is (#1778)

- **New setting `PI_ANTIGRAVITY_BIN`**, off unless you set it: where Google's own agent is on this machine. The worker then asks it [how full its limits are](subscription-auth.md#antigravity-on-a-machine) while a page with a plan is open.
- **New in Valkey:** `dispatch:agent-use`. Older releases do not read it, and a console of an older release shows nothing of Antigravity.

### Each plan says how full it is, and when that was read (#1746)

Subscriptions, Connections, Models, Change models, Spend and `/plans` in `pi-dispatch chat` show [the same numbers](subscription-auth.md#how-full-each-plan-is):
Claude by each limit, Google AI Ultra by its month, and ChatGPT without a percent, since OpenAI gives apps none.

- **The worker reads a plan's use while somebody looks**, at most once in five minutes for each login. Until now it read Claude's only when a job
  asked for it, and Google's never. The read is free. Google's is confirmed on a live account for a month that was used up and not for one in use, holds no job, and says "not known" where it fails.
- **New in Valkey:** `dispatch:plan-use` and `dispatch:plan-use-looked`. Older releases do not read them.
- **A stored quota observation has a `name` for a limit of one family of models.** An older worker reads it as before and leaves the name out.
- **Mixed versions:** a machine on an older release publishes what its quota status measured, and its Google plan shows no number. Upgrade a machine to
  have its plans read when a page is opened.
- **A model of a pool that ran in the last 30 days is no longer called Not checked.** Its newest run says whether it worked.

### Spend and Change models say one line a thing (#1716)

Spend, its Breakdown, Budget split and Capacity, and Change models are drawn anew. Every address and link still works, and one to a part of
the old pages opens what took its place.

- **The day a model retires** is a field of its own in what doctor publishes. A worker of 5.9.0 does not send it, and a console of 5.9.0 passes
  over it: the page then says that the model retires, and names no day. Nothing has to be changed.

### A machine's pages say one line a thing (#1715)

A machine's page, its Settings, and the pages that upgrade, rename and retire one are drawn anew. Every address and link still works, and
one to a part of the old pages opens what took its place. A machine's disk has a page of its own, `/fleet/host/disk`.

- **Move them** is new: it gives the jobs in line for a machine to the others while that machine goes on. The id of a moved job stays known in the line it left, so a
  webhook that is delivered again starts nothing twice, and the next event for the same issue joins the moved job within its ten minutes. `pi-dispatch cancel` and `pi-dispatch steer` of 5.9.0 find that id there and say that the job is over. Upgrade the machine where you type them, or cancel the job in the console. A receiver of 5.9.0 joins the next event to the moved job too, and may tell the issue that its earlier job had ended.
- **An upgrade says how long each machine took.** The console that drives it writes the time down, so one of 5.9.0 leaves it out, and the page then says "done" with no time. The time an upgrade stood still is left out.

### A Mac's list of where git is stops growing (#1823)

- **On a Mac** every run's git added lines to a file of Apple's, `xcrun_db` in your temporary folder: 42 MB on one machine. An upgraded worker adds one line and no more.
- **The file you have stays as it is.** `xcrun --kill-cache` empties it, and macOS fills in again what it needs. On Linux and Windows nothing changes.

## 5.9.0: goals and parts of a project, merging you can grade, also on GitLab, several logins, and every page in the one layout

5.9.0 ships everything since 5.8.1. This part is one story: what to do and in which order, what each step gives, what changes by itself, and how
to go back. Each new thing has a part of its own under it.

**Two things start paid work without a new setting**, so decide about them first: follow-ups on GitLab, and runs that one fault stopped and that start
again once it is over. Both are under [What changes by itself](#what-changes-by-itself), with their switch.

### What to do, in this order

**On GitLab, first decide about paid jobs.** Follow-ups start there by themselves after this upgrade, also for merge requests that are
red already ([how to turn them off first](#follow-ups-on-gitlab-start-paid-jobs-1443)).

**Then look at three things.** The free disk of each machine: from this release on a nearly full one takes no new job. The names under
19 in [Before you start](#before-you-start), of which three stop the worker and the receiver from starting. And whether you keep hosts out of
everyone's list by a rule of your own, since [the lists](egress.md#allow-and-block-a-host) can do that now. Then back up.

| | Step | What it gives | Until it is done |
|---|---|---|---|
| 1 | **Pause everything**, and wait until no job runs | Nothing is cut off: step 5 cuts what running jobs have open | |
| 2 | **The job image**, on every machine | Questions in one set, a sandbox that waits, pi asking for a host, what a run has spent so far, jobs that propose a note or a view of their project | Runs ask one question at a time, and a job that names an MCP server with a sign-in is refused |
| 3 | **Every worker**. A machine that was switched off: before its worker starts | Disks kept free, what runs delivered, jobs placed by venue and label, what the proxies refused, health targets measured, answers held back when their file changed | A machine of an earlier release does none of it, and while there is one a venue chooses no machine |
| 4 | **The receivers and pollers** | They read the new fields of the triggers file | They refuse a file that uses one, and keep the rules they had |
| 5 | **Each machine's network proxy, made again** (`pi-dispatch up`, and yes to the new rules and the replacement) | Hosts of an automation or a project, everyone's blocklist, and the refused hosts on Fleet > Network | Jobs run as before. One with a list of its own is refused before it spends (`egress-lists-unenforced`), and so is every job there once everyone's blocklist names a host. Network says **Not recorded yet** |
| 6 | **Every console and `/dispatch`** | The pages: Fleet, Spend, Models, Network, Outcomes, and Projects with every page of a project | An earlier console shows the earlier pages, and a set of questions as one question in words |
| 7 | **`pi-dispatch doctor` on every machine, then resume** | | |
| 8 | **Only now use what is new in the files**: `run.requires`, `run.memory`, `run.cpus`, `run.egress`, a project's `egress`, `taskKinds`, `progress`, and `custom-views`, `model-relay` or `fix-drafts` in `optOut`, `logins` on a project, an automation or an always-on automation, a second login, a login's name or plan, a list of [next logins](subscription-auth.md#going-on-with-the-next-login) or an included credit ([several logins](#several-logins-of-one-provider-1605)), and of [Projects](#projects-a-goal-health-targets-what-a-project-knows-its-views-and-their-pages-1363-1316-1317-1328) a goal, the switches that let a flow fill Now, health targets, `run.onlyWhenOff`, a dispatcher's `starts`, `proposes` and `wake.sameFields`, `run.knowledge`, `run.proposeNotes`, `run.proposeViews`, an answer added or adopted in the new console, and [merge classes, After a merge, `together` and follow-ups without a session](#merging-by-class-main-after-a-merge-a-change-in-several-repositories-and-follow-ups-beside-a-secret-1315-1581-1319-1569) | | An earlier release refuses such a file, triggers file version 24, 25 or 26 or `projects.json` version 5, 6 or 7, and holds a job with data version 28 or 29. It refuses a connections file of version 2 whole: a running worker then refuses every job, and one that starts does not start |

Then, on a computer from which you open a sandbox with a port, install the opener again.

**With one machine** the steps are the same and all on that machine. In its deployment folder:

```bash
pi-dispatch pause
pi-dispatch status                    # again, until it shows no active job
docker pull ghcr.io/edgehero/pi-job:<version>   # then set PI_JOB_IMAGE=ghcr.io/edgehero/pi-job:<version> in .env
umask 022
npm install --save-exact @edgehero/pi-dispatch@<version> @edgehero/pi-dispatch-receiver@<version> @edgehero/pi-dispatch-admin@<version>
pi-dispatch triggers check            # the new release's own check: correct what it names before you restart
pi-dispatch service restart
pi-dispatch service restart --receiver
pi-dispatch up                        # yes to the new rules and to replacing the proxy; it ends with doctor
pi-dispatch service restart --console
pi install npm:@edgehero/pi-dispatch-admin@<version>   # then start pi again, for /dispatch
pi-dispatch resume
```

On rootless Podman the pull is `podman pull`, and `pi-dispatch service install --force` comes before the first restart: it writes the units
and replaces the proxy without asking, so there `pi-dispatch doctor` takes the place of `up`. Leave out the receiver's line where you have none.
What needs more machines (labels that choose one, Add a machine, the fleet upgrade) is there and waits until you have a second. The page
Fleet > Upgrade cannot do this upgrade: it comes with it.

### What changes by itself

You set nothing for these, and each can be switched off or needs no switch:

- **On GitLab a red merge request goes back to its job**, up to 3 more paid jobs each ([below](#follow-ups-on-gitlab-start-paid-jobs-1443)).
- **Runs that one broken machine, key or forge stopped wait together, and start again by themselves** once it is over. Each is a new paid run, inside its own cap and
  every limit ([below](#several-runs-stopped-by-one-fault-wait-and-go-on-by-themselves)). `PI_FAULT_RUNS=0` switches it off.
- **A machine cleans up its own disk** and takes no new job when it is nearly full ([below](#a-machine-keeps-its-own-disk-free)). `PI_DISK_LOW_PERCENT=0` and
  `PI_DISK_CRITICAL_PERCENT=0` switch it off.
- **Each GitHub and Forgejo run is followed** to its pull request, its checks and its merge, by reading alone. `PI_OUTCOMES=0` switches it off.
- **Runs ask everything at once** where they may ask at all.
- **A trigger with `run.backend` goes to a machine that has that venue.**
- **A pause window for everything holds all paid work**, dispatchers, councils and merge reviews too ([below](#pause-windows-hold-all-paid-work-and-end-on-time-when-the-clock-changes)).
- **A GitHub App token ends with its job**, and no longer up to an hour later ([below](#a-jobs-github-app-token-ends-with-the-job-1311)).
- **A job that waits is refused once its automation is deleted**, before it spends ([below](#a-lost-connection-no-longer-ends-your-running-jobs-1595-and-three-smaller-fixes)).
- **Spend opens on 7 days**, not 30.
- **Projects and a project's Overview are live**, and what a project paid is one number on every page.
- **Roadmap drive is stricter**: ordering Now no longer says who put an item there, an item is paid for once for one move into Now, and
  work waiting on any machine counts ([below](#projects-a-goal-health-targets-what-a-project-knows-its-views-and-their-pages-1363-1316-1317-1328)). There is no switch.
- **A standing answer with a character nobody sees is told to no one** until you write its words clean.
- **A job on a subscription starts on a busy machine too** (#1639). Reading how much of the plan is used gave itself one second, and a wait for the sign-in's
  lock longer than that failed the start as `auth-snapshot-too-short`, while the sign-in was valid.
- **A frozen job no longer outlives its idle limit because of a program it left behind** (#1634, [below](#a-few-signs-of-life-no-longer-keep-a-frozen-job)).

### How to go back to 5.8.1

Do the first two while this release still runs.

1. **Finish what an earlier release cannot go on with**: an open fleet upgrade, rename or retirement; a council that decides (**Back to shadow**);
   proposed changes to a protected file; the open To dos a review left; the questions of tasks on a folder and the To dos that ask for a photo ([both](#a-task-on-a-folder-asks-and-a-photo-in-a-report)). Let jobs that carry labels end, or cancel them.
2. **Take the new fields out of the files, then lower `version`**: from the triggers file `run.requires`, `run.egress`, `run.memory`, `run.cpus`, a lock's
   `whilePaused`, the gate `protected-change`, a `maxTries` above 3, `run.knowledge`, `run.proposeNotes`, `run.proposeViews`, `run.healthRepair`, `run.onlyWhenOff`, a
   dispatcher's `starts`, `proposes` and `wake.sameFields`, a
   resident's `proposeNotes`, `zeroTouch.fixDraft`, `mergeFloor`, `classes`, `together` and a mode for each class of a merge grant, `"mode": "merge"` of each grant on GitLab (back to `"shadow"`), each `after_merge` automation, `run.followUp` where
   there is no `run.resume`, each health source with the rules on it, and from each standing answer `sources`, `adopted`, `reviewAfterDays` and `folder`;
   from `projects.json` each `egress`, each `optOut`, each `taskKinds`, each `progress`, each council that decides, each `goal`, and `into-now`, `out-of-now` and `drop` from what a roadmap may do alone; from
   `mcp.json` each `signIn`. 5.8.1 refuses a triggers file that still says 24, 25 or 26 and a `projects.json` that still says 5, 6, 7 or 8 ([the
   versions](triggers.md#the-files-version)). The hosts, labels and sizes you take out are gone, so keep a copy.
3. **Pause, wait until no job runs, and stop every worker with this release.** That closes the sandboxes that wait for an answer; their questions stay open.
4. **Install 5.8.1's packages and image**, and start the workers, the receivers and the consoles.
5. **Leave the network proxy as it is.** The earlier worker runs beside it, and it goes on refusing what `egress-blocklist.conf` names. Nothing reads what it
   refused any more.

What was written meanwhile and an earlier release does not know, it leaves alone, and it goes by itself. The rows of [5.9.0](#590) say
it for each. For a file you cannot bring back by hand, the backup from before the upgrade is the way.

### pi 1.12.0, and the models its catalog drops

Jobs, the worker and the console move from pi 1.11.0 to 1.12.0, with the job image of this release. Run
`pi-dispatch triggers check` and `pi-dispatch doctor` before you resume: both name a model that is gone.

- **The catalog drops 23 models.** Twelve are Amazon Bedrock names without a region. Put the region before the name, as in
  `us.anthropic.claude-haiku-4-5-20251001-v1:0`, or `global.` or `eu.` where Bedrock has it:
  - `anthropic.claude-fable-5-1`, `anthropic.claude-fable-5-2`, `anthropic.claude-haiku-4-5-20251001-v1:0`,
    `anthropic.claude-opus-4-1-20250805-v1:0`, `anthropic.claude-opus-4-5-20251101-v1:0`, `anthropic.claude-sonnet-4-5-20250929-v1:0`;
  - `amazon.nova-2-lite-v1:0`, `meta.llama4-maverick-17b-instruct-v1:0`, `meta.llama4-scout-17b-instruct-v1:0`,
    `mistral.pixtral-large-2502-v1:0`, `writer.palmyra-x4-v1:0`, `writer.palmyra-x5-v1:0`.
- **The other eleven:**
  - `openrouter`: `inclusionai/ling-3.0-flash`, `nvidia/nemotron-3-nano-30b-a3b`, `scaledown/toolcall-fast:free` (`scaledown/toolcall-fast`
    is new, and paid), `thinkingmachines/inkling-small`, and the decision model `togethercomputer/tev1-4b-experimental`;
  - `huggingface`: `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16`, `thinkingmachines/Inkling-Small`;
  - `vercel-ai-gateway`: `moonshotai/kimi-k2.7-code`, `moonshotai/kimi-k2.7-code-highspeed`;
  - `opencode` and `opencode-go`: `subq-savant-1.4-free` (`subq-savant-1.4` is new, and paid).
- **What a reference to one does** is as [it was for 5.8.1](#581-pi-1110-the-models-its-catalog-drops-and-decision-and-image-models-in-the-overlay):
  a job is refused as `model-unknown` before it spends, and a watch rule or a dispatcher that names the decision model makes
  the whole triggers file refuse to load. No trigger, list, role or limit is changed for you.
- **61 models have another price**, and a cap or a floor counts with the new one. The `google` provider's `gemini-3.5-flash` went
  from $9 to $7.50 a million output tokens; the same model on OpenRouter and Vercel stays at $9. On `cloudflare-ai-gateway`,
  `gpt-5.4`, `gpt-5.4-pro`, `gpt-5.5` and `gpt-5.5-pro` now charge for writing the cache, the two `pro` models for reading it as well,
  and all four charge more for a call over 272,000 input tokens. The most such a call can cost is higher.
- **17 models have another output limit**, and what a call can cost at most, which a cap checks before the call, goes with it. The
  `google` provider's `gemini-4-carbon` and `gemini-4-argon` went from 32,768 to 65,536 tokens, so that most about doubles. The other 15 are
  on OpenRouter and Vercel. A job with a tight cap can be refused a call that it was allowed before: raise the cap, or set the model's
  `maxTokens` in the overlay `models.json`.
- **Stored state** is unchanged, checked: triggers, job data, run records, the overlay `models.json`, sign-ins, Valkey keys and backup paths. A
  Google AI Ultra sign-in stays as it is.

### A set of questions

An agent can ask up to five questions in one call, each with its own choices, and a person answers them together before one
next run starts ([a set of questions](questions.md#a-set-of-questions), #1566). Every trigger that lets its agent ask gets it
with the upgrade: there is no setting. A run that asks one question asks it as it did.

- **Order: the job image, then every worker, then every console**, as [the order](#the-order) has it. An agent is offered a set
  only once both its image and its worker run this release.
- **Finish the consoles in the same window.** A console of an earlier release shows a set as one question in words, with every
  question and choice in its text and one answer box. An answer typed there is sent, and the agent reads it.
- **A skill of yours that says "ask one question at a time"** should now say that the agent asks everything it needs in one
  call. The tool's own words say so too.

### A trigger can choose its machine

**`run.requires` names labels, and `run.backend` a venue** ([which machine runs it](triggers.md#which-machine-runs-it), #1321), by labels you give your
machines and by the venue it names. On more than one machine:

- **Order: every worker before the receiver and the console.** A trigger that names a venue is sent to a machine that runs it
  only once every live worker runs this release. Until then its jobs go where they went.
- **After the upgrade**, a trigger with `run.backend` no longer runs or fails by which worker is free, and doctor on a machine
  without that venue no longer fails for it while another one runs it. You change nothing.
- **Follow-ups, roadmap drive starts and reviews go to the right machine too**, once every live worker runs this release. This
  also closes an older gap: a follow-up or a drive start of a trigger with a [secret or wait profile](multi-host.md) went to
  any machine, and one without the profile refused it.
- **A machine that was off during the upgrade: upgrade it before its worker starts.** An older worker looks for work on the shared
  queue only. It does not see a follow-up, drive start or review that waits on a machine's own queue, and can start it a second
  time, which you pay for twice. If its worker starts by itself with the machine, upgrade right after you switch it on, and look for two runs of
  one task.
- **Write the first `run.requires` when everything that reads the triggers file runs this release.** An earlier receiver, worker
  or console refuses the whole file: a receiver keeps the rules it had, and a worker holds its jobs. A near miss such as
  `run.require` refuses the file from this release on, where it was ignored: run `pi-dispatch triggers check` first.

### A trigger can have its own job size

**Two fields** ([its own job size](triggers.md#its-own-job-size), #1610): `run.memory` and `run.cpus`, which win
over its project's. Nothing changes until you write one.

- **Upgrade every worker and every console together, and the receiver, before you write the first.** An earlier one refuses the whole
  file. An earlier console also reads a run at a trigger's size as a run whose size it does not know, and leaves it out of its
  suggestions. Doctor may suggest a size with `dispatch_trigger_edit`, which takes one from this release on.
- **Look at `PI_CONCURRENCY` once you make jobs smaller.** It becomes the limit when more small jobs fit: two jobs of 10 GiB and two
  of 6 GiB run together only with 4 places. Raise it in `.env` and restart the worker.
- **Too small a size ends a run `oom-killed`**, which is not tried again, and what it spent is spent. Start from the peaks doctor shows
  for that flow.
- **Doctor's lines**: a project whose triggers run several flows can get a line for one of them, where that flow's own runs suggest
  another size. On a fleet, a worker with projects and no triggers file is told that it applies no trigger's size.

### Several runs stopped by one fault wait, and go on by themselves

This is on after the upgrade ([how](reasons.md#what-happens-when-several-runs-stop-for-one-fault), #1580). `PI_FAULT_RUNS=0` in `.env` switches it off.

- **A stopped run can start again without you**, once what stopped it is over. That is a new paid run, under the job's own limits. A
  refusal about the setup, such as a missing job image, can go again too.
- **`PI_ON_FAILURE` is called less often.** It runs for the first runs that stop, and then once for the fault, not for each job behind it.
- **A program that reads our receipts on GitHub** meets a new word, `end=held`: the job waits and runs again. Keep waiting, and leave the label.
- **Workers on the shared queue: upgrade them together.** An earlier one holds nothing. It takes a job that waits for a fault once its wait
  is over, and may start it for nothing.

What it stores is [below](#590).

### A few signs of life no longer keep a frozen job

A command that froze often leaves a headless browser running, and one small burst of its network traffic restarted the whole idle
limit. From this job image on, background CPU and network traffic restart it only when there is enough of them
([how much](job-limits.md#what-is-enough-in-the-background), #1634).

- **Upgrade the job image**, and rebuild the ones you made from it: the image does the judging. Until then a job is judged as before.
- **Look for commands that wait in silence** and check something every three minutes or less often. Such a job may now be stopped as
  `idle`. Have the command print a line each time round. A longer `run.idleTimeoutMinutes` helps only when it is longer than the whole wait.
- **A job that has taken no step for an hour is said**, on its run page, on its task and in `pi-dispatch status` (`noStep`), with what keeps
  it going. It is not stopped. This needs the worker and the console of this release; what keeps it going needs the job image too.
- **In a fleet of mixed versions nothing breaks.** An earlier worker and an earlier console leave the new parts out.

What it stores is the Valkey key `run:no-step:<run>`, for five minutes at a time, and `limits.keptAliveBy` in a run record. Going back needs nothing.

### A script that runs when something waits for you

Off until you set it ([how](notifications.md#pi_on_needs_person-when-something-waits-for-you), #1326). `PI_ON_NEEDS_PERSON` names it.

- **Workers of one queue: upgrade them together.** An earlier one runs no script for what its own runs ask.
- **An existing `PI_ON_FAILURE` script can serve both**: the arguments stand in the same places, and `priority` comes last when there is one.
- **Going back**: remove `PI_ON_NEEDS_PERSON` and `PI_ON_NEEDS_PERSON_TIMEOUT_MS` from `.env`. An earlier worker ignores them; its console does not know them.

### A schedule that only runs when something is off, and the maintenance starter (#1626)

A schedule can name a [health target](triggers.md#only-while-a-health-target-is-off) and end free on a day the target is met. The
`maintenance` starter uses it for its CI triage ([what it measures](starters.md#what-a-starter-measures)).

- **Nothing changes by itself.** A `maintenance` starter you applied earlier shows A newer copy, and its Upgrade shows the two health
  targets, the rule that keeps their issues and the triage's new condition before you confirm. What you changed yourself stays.
- **Create the label `security`** in the repository, or that target reads "not known".
- **Every worker, receiver and console first**, then the upgrade of the starter: a file with `run.onlyWhenOff` says version 26.
- **Going back**: roll the starter back on its own page, or take `run.onlyWhenOff` out by hand. That schedule then runs every day again.

### A machine keeps its own disk free

This is on after the upgrade ([how](sizing.md#a-machine-keeps-its-own-disk-free), #1422).

- **Check each machine's disk first.** Below 5% or 10 GB free, whichever is less, a worker starts no new job, and below 15% or 30 GB it
  cleans up. Set `PI_DISK_CRITICAL_PERCENT=0` or `PI_DISK_LOW_PERCENT=0` in `.env` to switch either off.
- **Pin a kept sandbox you still need.** On a disk under 15% or 30 GB free, sandboxes go before their window is over.
- **Two deployments on one Docker**: upgrade both. One of an earlier release does not say which images it uses.
- **Workers on the shared queue: upgrade them together.** A job a machine lost goes back in line once and keeps the run it was counted
  for. An older worker that takes it from the shared queue does not know that, and counts it a second time against your limit on runs.
- **Images pulled before this release have no mark**, so none of them goes by itself until a person ticks it, on the machine's Settings under Images it may remove.
- **`PI_ON_FAILURE`** is also called when a machine stops taking jobs, at most once a day for a disk, with `host-disk-` and the disk (`host-disk-docker`) where a job's id stands. A script that looks up the job should expect that.
- **Only the worker needs this release** to clean up. The console needs it to say which machine holds its jobs, and to cancel a job that waits for its machine.

What it stores is [below](#590).

### Projects: a goal, health targets, what a project knows, its views, and their pages (#1363, #1316, #1317, #1328)

The Projects list and every page of a project are drawn anew, and four things are new: a goal with a day, health targets, answers
that jobs are given, and views of a project's own.

- **Release the job image, every worker, every receiver and every console together**, as [the order](#the-order) has it.
- **Then write the first of the new fields, not before.** A goal, a switch that lets a flow fill Now, or a project's own hosts makes
  `projects.json` a version 5 file; a health source, an answer added in the new console, or one of the new switches of an automation
  makes `triggers.json` a version 24 file. An earlier release refuses such a file. For `triggers.json` its receiver keeps the rules it
  had and its worker holds the jobs it takes. For `projects.json` a worker that runs keeps the last good projects, and one that
  restarts does not start. Its console does not read either file.
- **Nothing runs, is asked or is paid for until a person sets one of them.** Every switch is off.
- **To go back**, take those fields out first ([rolling back](#rolling-back)). The pages need nothing undone.

What it stores is under [a goal](#a-goal-with-a-day-and-two-more-things-a-roadmap-may-do-alone-1363),
[health targets](#health-targets-1316), [what a project knows](#what-a-project-knows-1317) and
[a project's own views](#a-projects-own-views-1328).

**The pages.** Every address, and every link to a panel of an old page, still opens, and lands on what took its part. The pages are
the console's alone: they change nothing in what is stored, and rolling the console back brings the old ones back.

- **Projects** draws a card a project with its goal, its open tasks, what it delivered, its week's money and its health, what needs a
  person across projects, and **New project** ([the Projects list](console.md#the-projects-list)). Both it and a project's Overview are live now.
- **What a project paid is one number** on the list, its Overview and its Settings, over every machine and by Spend's own rule: a plan's
  use at list price stands beside it, and so does what is held for running jobs. Neither is in the amount.
- **An item a council looks at first says *with its council*** and counts as nobody's to decide yet, on every page.
- **A project's Settings** has its health targets as forms, the name people read, what its network lists allow and block with what its
  jobs were refused, and the runs and triggers of the last 24 hours. What it spent and its newest runs are on its Overview.
- **Knowledge** and **Views** are new pages of a project ([What a project knows](knowledge.md), [A project's views](project-views.md)). An
  automation's Edit tab has the four settings that belong to them, under *What its project knows* and *May propose*.
- **A machine's page lists its health probes**, with a change on the console's own machine. A probe changed there is a line in that
  machine's `.env`: restart its worker to use it.

**A project can have a goal with a day, and a roadmap's flow can be allowed to fill Now** ([roadmaps](roadmaps.md#a-goal-and-its-day),
#1363). The Roadmap tab and Projects, Timeline draw the goal, its slack and the path of items it still needs. Two new switches,
[both off](roadmaps.md#what-the-flow-may-do-in-now), let an update move items into or out of Now, and drop items to Not planned,
without asking.

- **Nothing changes until a person sets a goal or turns a switch on.** Until then an update still asks for each such move.
- **Drive still starts nothing the flow put in Now.** Once you let the flow fill Now, an item that stood in Now since before
  pi-dispatch recorded who put it there waits too, until you pin it to Now, or take it out and move it in again.
- **Ordering Now no longer says who put an item there.** Until now, moving an item up or down inside Now made it yours, and drive
  could start it. Now only a move into Now from another lane, or a pin, does. This holds with both switches off too.
- **Drive pays once for one move into Now.** Until now an item that left Now and came back by an Undo could be started again. Now
  only someone's own move into Now lets it start once more ([real starts](roadmaps.md#real-starts)).
- **Drive sees the work waiting on every machine.** Until now each worker looked at the shared queue and its own, so a job waiting
  for another machine did not hold drive back. A read that is not whole (a queue does not answer, or one holds 1000 jobs or more
  waiting, running or delayed) now starts nothing until the next update.
- **A page a job wrote can no longer ask you to change a roadmap's settings**, its switches among them. Change them on the
  Roadmap tab.
- **If you copied the example flow**, copy its `SKILL.md` again: it reads the goal and the new switches.

**Health targets** ([watch.md](watch.md#health-targets), #1316) measure a project from its triggers file: a red default branch, open
items with a label, or a number from a script of yours. Nothing is measured until a source says `health`.

- **Set `PI_HEALTH_PROBES`** on the machines that hold your scripts, and restart their workers. The other measures need nothing.

**What a project knows** ([knowledge.md](knowledge.md), #1317): a standing answer can say which files it rests on. Once a day a worker looks whether they still are what
they were, and holds the answer back when one changed. Jobs can be given such answers, and can propose new ones for a person to adopt.

- **Your standing answers stay as they are**, with one exception. An answer whose title or text holds a character nobody sees (a zero width
  space, tag characters, a direction mark) is not told to any draft, council or job any more. The file still loads. The worker logs
  `standing_answer_hidden_character` with the answer's id, and the Answer rules page names it. Write its words clean in `triggers.json`.
- **Every answer added or adopted in the new console** makes `triggers.json` a version 24 file, also one added after an answer you sent.
- **Two switches, both off**: `run.knowledge` and `run.proposeNotes`. The second needs the job image of this release.
- **A resident has a switch of its own, off too**: `proposeNotes` in its entry. Rebuild its image from this release's job image first: a start on an
  older one is refused (`image-capability`). No starter turns it on. **If a resident of yours already writes `notes.json` in `/pages`**, that file is
  no longer kept as a page: give it another name.
- **If an extension of yours has a tool named `note_propose`**, a job with `run.proposeNotes` ends before its agent starts (`note-propose-shadowed`). A trigger that
  names `note_propose` in `run.excludeExtensionTools` no longer loads, as with the job's other own tools: take the name out first.

**A project's own views** ([project-views.md](project-views.md), #1328): agents, jobs and always-on automations can propose one, and a
person adopts it. Nothing changes until somebody makes or proposes a view.

- **`run.proposeViews` needs the job image of this release too.** An earlier image is refused as `job-image-view-propose-unsupported`, before
  it spends.

### Hosts a job may reach, at three levels, and what was refused (#1416)

A project and an automation can have hosts of their own, everyone's lists gain a blocklist, and the console can say what the
egress proxy refused ([allow and block a host](egress.md#allow-and-block-a-host)). A job with none of the new lists reaches what
it reached before.

- **Every egress proxy is recreated once.** Run `pi-dispatch up` on each host and say yes to the new rules and the replacement;
  on rootless Podman with Quadlet units, `pi-dispatch service install --force`, which does not ask. Pause everything
  first: it cuts what running jobs have open. Run `pi-dispatch egress render` too where you declare model or private endpoints.
- **If you run compose yourself, take four files and not two.** Before `docker compose up -d`: run `pi-dispatch init`, which writes
  `egress-blocklist.conf` where it is missing (without it Docker makes a folder in its place, and nothing is blocked for
  everyone); copy the new `deploy/docker-compose.yml`, `deploy/egress-proxy.conf` and, as `egress-private/endpoint-grant` with mode
  0755, `deploy/egress-endpoint-grant` from the package. **The new rules beside the old helper refuse every request.** The worker then
  refuses every job before it spends (`egress-helper-outdated`), and doctor names it.
- **Until then nothing more is open there and nothing is recorded.** doctor says so. Do not write a list before every host has its
  new proxy: a job that needs one is refused on a host that cannot hold it (`egress-lists-unenforced`), before it spends.
- **A fix: a burst no longer refuses allowed hosts.** The proxy's helper took 64 questions at once, so of 200 connections opened
  together 51 to 63 of 100 were refused with allowed hosts among them. It takes 1,024 now.
- **The order is the usual one. Write the first `run.egress` or project list when everything that reads those files runs this release**:
  an earlier receiver or poller keeps the rules it had, and an earlier worker or console refuses the file.
- **pi can ask for a host** ([hosts it asks to reach](questions.md#hosts-it-asks-to-reach)). It needs the job image, the worker
  and the console of this release: an older image does not offer it, and a worker of an earlier release never tells the image to.
  A console or worker of an earlier release takes such a question as any other: it shows no hosts, and an answer there opens none.
- **The page is Fleet's Network** (`/fleet/network`). It shows what each proxy refused from the moment that proxy was replaced.

### A sandbox can wait for the answer

This (#1567) is off until a person sets `run.pauseHours` on an automation
([a sandbox that waits](questions.md#a-sandbox-that-waits)). Before you do:

- **Upgrade the job image and every worker first.** On an older image, or where another worker takes the job, the run ends at its question
  as before. The field alone needs no triggers file version. A lock written as an object (`whilePaused`) needs version 24, so a worker or
  a receiver of an earlier release holds that file's jobs or keeps its last good file.
- **The keys stay in the container for as long as it waits** (a GitHub App token does not: [it ends](#a-jobs-github-app-token-ends-with-the-job-1311)): up to 24 hours, and up to 48 hours in all where a person presses Keep a day longer ([secrets](secrets.md#a-sandbox-that-waits-keeps-its-keys)).
- **It needs the host memory budget** ([sizing](sizing.md)), which counts the memory of a waiting sandbox.
- **Every stop of a worker closes the sandboxes that wait on it**, an upgrade's too. The questions stay open. Before you go back to an
  earlier release, stop the workers with this one: it closes them all.
- `pi-dispatch status` counts a waiting sandbox in `active`, and says how many of those there are in the new field `pausedSandboxes`, which is
  there only where there are any. A script that waits for `active` to reach zero should take them off.
- **`PI_QUESTION_PAUSE` and `PI_WAKE` are pi-dispatch's own names now.** A `run.secrets` entry or a project's secret of either name is
  refused; rename it first.
- The console shows the line under a question from this release on. An earlier console shows the question without it, and its answer
  reaches the waiting run all the same.

What it stores is [below](#590).

### A job's GitHub App token ends with the job (#1311)

With `GITHUB_AUTH_SOURCE=app`, an upgraded worker revokes every token it made for a job when the job ends, and when its sandbox goes to wait for an
answer ([job limits](job-limits.md#a-github-app-token-ends-with-its-job)). Until now such a token worked for up to an hour more. You set nothing.

- **If something of yours used a job's token after the job**, it stops working: a program outside the job that the job handed its token to, for example.
  Give it a credential of its own.
- The worker calls `api.github.com/installation/token` once for each token. It already reaches that host.
- NEW in a run's record: `forgeTokenEnd`. An earlier console passes over it.
- A worker of 5.8.1 leaves the tokens of the jobs it runs to end within the hour, as before.

### The model key can stay out of the job (#1311)

NEW: [the model relay](model-relay.md), a second service beside the worker. With it, a job with an Anthropic, OpenAI or OpenRouter key gets a
token of its own that ends with the job. **It is on for every machine that has the relay, and an upgrade alone does not install one.** Until
then jobs hold the key as before.

- **On each machine, once everything runs this release**: `pi-dispatch service install --relay`. Running `pi-dispatch service install` for the
  worker again, `--force` too, does it as well. `PI_MODEL_RELAY=off` in `.env` first keeps it out.
- **Upgrade the job image with the worker.** On a machine with the relay, a job on an older image is refused before it spends
  (`job-image-model-relay-unsupported`). That holds for an image you built yourself: build it again on this release's.
- **From its first answer on, jobs wait for the relay** when it is down. Doctor and Fleet say so.
- **A local task may not work in the deployment folder, or in one that holds it, on a machine with the relay**: the keys of the running jobs
  are in its `model-relay` folder. Such a task is refused before it spends (`local-folder-holds-model-keys`). Give the deployment a folder of its own, or
  leave the relay out there.
- **A script that calls the provider's own address with the job's key gets a 401.** Give it a key of its own
  ([what a job sees](model-relay.md#what-a-job-sees)).
- **After 50 jobs in a row that agree, a machine also holds each job to its cost cap from outside the job.** `PI_MODEL_RELAY=count` keeps it
  from doing that.
- `optOut` in `projects.json` takes the word `model-relay` too, and the file then needs version 7. Write the first one when every machine runs
  this release.
- **Before you go back to an earlier release**: `pi-dispatch service uninstall --relay` on each machine, while this release is still there.
- NEW in a run's record: `credentials` and `relay`. NEW in a machine's row: `modelRelay` and `githubLogin`. An earlier console passes over them.

### Fleet has five views

Machines (`/fleet`), Jobs (`/fleet/jobs`), Venues (`/fleet/venues`), Locks (`/fleet/locks`) and Network (`/fleet/network`)
([console.md](console.md#machines), #1361). There is nothing to do.

- **What was on one page is on two.** Running, queues, held, delayed and failed jobs, the schedules and the pause itself are on
  Jobs; the machines, with doctor's first problem of each, stay on `/fleet`. The rest of a machine's checks are on its own page.
- **An old link still leads to what it named**: `/fleet#p-failed`, `#p-held` and the others go to their place on Jobs or Venues, and
  `/fleet/venue?name=` to that venue. The console's script follows a `#` part; without scripts it opens Machines.
- **A held job can get another time or another check** ([how](console.md#changing-a-held-job)). The audit log names it
  `held-change`.
- **A viewer reads less of a machine's trouble on Fleet**: that a check failed, not its text. The machine's page is as it was.

### What a run delivered is followed

**On after the upgrade** ([outcomes](outcomes.md), #1308). Without a setting, a worker of this release looks after each of its
GitHub and Forgejo runs for up to two weeks: was its pull request merged, did its checks pass, did it hold. It only reads, at most
24 requests a run. `PI_OUTCOMES=0` turns it off for a worker. The numbers start at the upgrade, on Runs > Outcomes, Home, Spend, an
automation's page and a run's page.

### The week of a project, and what the runs taught (#1572, #1327)

**On after the upgrade**, on Runs > Outcomes ([a week](outcomes.md#what-a-week-came-to), [what it learned](outcomes.md#what-it-learned)).

- **Say what your tasks are for**, in each project's Settings, under Kinds of work. Until then every task is "not sorted". The rules
  put `projects.json` at version 7, which an earlier release refuses. So upgrade every machine first.
- **Give each worker the plans' file.** The worker that counts a week reads `PI_SUBSCRIPTIONS_FILE`, or `subscriptions.json` in its folder. Without it, use of
  a plan counts as paid.
- **The first weeks say "at least".** One worker counts the last four at once, from the runs that are still kept. What it learned starts empty: folders
  are kept from the upgrade on.
- **Going back**: take each `taskKinds` out of `projects.json`. The records of the weeks stay in Valkey, are not read, and go after 400 days.

### A learning automation that starts jobs (#1268)

**Off until you list what it may start** ([how](dispatchers.md#what-its-steps-may-start)). Nothing changes for a dispatcher you have.

- **Every worker, receiver and console first, and the job image**, then the list: a file with `starts`, `proposes` or `sameFields` says
  version 26. A step on an image without `dispatcherStarts` is refused before it costs anything.
- **What changes code starts in shadow.** You mark each start right or wrong, and switch each automation on yourself.
- **Going back**: press Stop every start, let the jobs it started end, then take the three fields out by hand. An earlier worker holds a
  job of this kind that is still in line.

### Spend and Models are laid out anew

**Both have a new page and more on it** ([Spend](insights.md), [Models](console.md#models), #1361). There is nothing to do, and links keep working.

- **The pages open on 7 days**, where Spend and Breakdown opened on 30. A link that names its range keeps it.
- **Models says what each model delivered** on the same work, and advises a change when the numbers are clear (#1313). Nothing changes
  until you make the change, on **Change models**, which holds every form the page had. The first advice takes weeks: it needs at
  least 20 merged or closed pull requests on each side.
- **A dollar counter that Valkey lost can be put back** with a button on Spend, once every machine runs this release. With an
  always-on automation that has a day hold it stays work by hand ([when a counter resets](costs.md#when-a-counter-resets)).
- **Plans, model proposals and the portfolio manager have forms.** The portfolio job's snapshot says what each project delivered
  (#1318). If you copied the example manager, copy its flow again to have the report name it.
- **For a dashboard of your own** (#1312): `pi-dispatch metrics` writes a file for Prometheus, off until you turn its timer on
  ([metrics](metrics.md)), and `/api/spend`, `/api/zero-touch` and
  `/api/outcomes` answer a signed-in session.
- **`pi-dispatch backup` takes the portfolio manager's folder**, with the priorities you wrote.

### What agents may do is a person's setting (#1362)

`PI_DISPATCH_RUN_ROOTS`, `PI_DISPATCH_RUN_PER_HOUR` and `PI_DISPATCH_AGENT_WRITES` now count for agents from the machine's `.env` as
well, where you can set them [from any console](console.md#what-agents-may-do-on-a-machine). Before, a pi session and the console took
them only from what they were started with.

- **Look at `PI_DISPATCH_RUN_ROOTS` in each `.env`.** If you set it for the tasks of a folder, agents may now start runs in the same
  folders, held by everything else that holds them: the flow's own `ai-trigger: allow`, a clean repository, the hourly limit and your
  budgets. An agent token's Fire now and re-run also need `PI_DISPATCH_RUN_PER_HOUR` set there.
- **A pi session with nobody at it still changes nothing** until you turn `PI_DISPATCH_AGENT_WRITES` on.

### Manage a machine from any console (#1362)

- **Nothing changes until you ask.** A machine's settings, its secret bundles, its global pi files and a forge's connection can now be
  read or changed [from any console](console.md#host-operations). A worker of an older release says that it has to be upgraded first.
- **Seven new operations** (`settings-read`, `bundle-try`, `updates-look`, `global-files`, `global-write`, `endpoint-set`, `forge-connect`) and seven new
  names in the audit log (`host-settings-read`, `host-bundle-try`, `host-updates-look`, `host-global-read`, `host-global-write`,
  `host-endpoint-set`, `host-forge-connect`), with `setting-everywhere` for one setting on every machine. No Valkey key and no stored file is new.

### Settings in one place (#1362)

- **Nothing to do.** Every address of the pages before opens the part that took its place: Configuration is Settings, General; the deployment
  environment is there too; the failure script has Settings, Notifications; and backups have Settings, Backup.
- **Triggers, projects, MCP servers and packages left the old Configuration page.** They are on Automations, Projects and Settings, Connections.
- **Times** (relative or exact) is chosen for each browser on General, and kept in a cookie of that browser.

### Integrations, and alerts from Alertmanager, Grafana and Sentry (#1323)

Nothing changes until you add one ([integrations](mcp.md#integrations), [alerts](watch.md#alerts-from-alertmanager-grafana-and-sentry)).

- **Every machine's worker needs this release before you add an integration.** An earlier one does not read `mcp.integrations.json`, so a job that
  names the integration there is refused before it starts. The console names a machine that cannot take it.
- **A triggers file with an Alertmanager or Sentry source is version 24**, which an earlier worker or receiver refuses whole. Upgrade both, on every
  machine that reads the file, before you save such a source.
- **To go back to an earlier release**, take those sources out first. `mcp.integrations.json` can stay: an earlier release ignores it.
- One new operation (`mcp-servers`), one new file (`mcp.integrations.json`) and three new names in the audit log (`integration-add`, `mcp-server-add`,
  `integration-remove`).

### A machine's scripts, from any console (#1362)

Nothing changes until you set `PI_SCRIPT_ROOTS` in a machine's `.env`. With it, the machine's failure script, wait checks and health probes can be
chosen from any console, and it runs them only from those folders ([how](multi-host.md#a-machines-own-scripts-from-any-console)).

- **Once it is set, a script outside the folders does not run**, also one you set years ago. Run `pi-dispatch doctor` on the machine
  after the change: it names each one that would not run.
- **Once it is set, a job on a folder that holds the scripts or lies among them is refused**, so choose a folder no automation works in.
- **The machine's worker needs this release.** An earlier one still refuses the change from another console.

### Pause windows hold all paid work, and end on time when the clock changes

- **A pause window for everything (`"scope": "*"`) now holds dispatchers** (#1586): their decisions and workflow steps wait
  until it ends. They ran and spent during it, although it was meant to hold them. If you want a dispatcher to go on during
  quiet hours, give your windows the repositories and folders they are for in place of `"*"`.
- **It holds councils, merge reviews, the grouping of questions and model checks as well** (#1604). A request that comes in at night gets
  no council votes until the window ends; you can still answer it yourself. The 6 hours after which a council or a review is given up
  start when the window ends ([what it holds](pause-windows.md#what-a-window-for-everything-also-holds)).
- **On the night the clocks change a window now follows the clock** (#1587). It could end up to an hour early, so that jobs
  started in it, or up to an hour late ([how it works](pause-windows.md#how-it-works)).

Upgrade every worker, and the console with them. This work waits in the line all workers share, so while one worker still runs an
earlier release it can take it during a window and spend, although System of this release says it is held. That worker also gives up
a review 6 hours after it was asked, whatever window held it.
The files do not change.

### A machine's page, and its Settings (#1361)

A machine's page (`/fleet/host?name=build3`) is laid out anew: what keeps it from work now comes first, its disk stands on it, and
every setting moved to a page of its own, its **Settings** tab beside **Overview** ([a machine](console.md#machine-and-venue)).

- **Links to the old cards still work.** One to Host operations opens the machine's Settings.
- **New on Settings**: Free space now and the images pi-dispatch may remove, Reload the rules and Take the new rules, Pull the job
  image, Check for real, the worker's log, and on Valkey's own machine the address other machines reach it by.
- **The console and the workers in any order.** A worker of an earlier release takes only the requests it knows. The page says
  so for the others and gives the command.
- **Emptying the description, the labels or what a machine asks of a venue takes the setting away** and no longer writes an
  empty value.
- **Four settings of every machine are shown** (#1632): when an idle shell closes, how long run records are kept, whether jobs go
  through the proxy, and whether its extensions load. A machine's worker says them from this release; before it is upgraded the
  page says "not known".

### Pages to add, retire and rename a machine, and to upgrade the fleet (#1361)

- **Fleet > Add a machine** (`/fleet/add`) takes a new machine from Valkey's address to its first beat, and compares it with the others
  ([how](multi-host.md#add-a-machine)).
- **Retire or rename a machine** (`/fleet/host/retire`) is a page of the machine, linked from its Settings and from the page of a machine that is
  gone. It lists what is still bound to the machine, with where to settle each ([how](multi-host.md#rename-or-retire-a-machine)).
- **Fleet > Upgrade** (`/fleet/upgrade`) runs [the order](#the-order) for the whole fleet, one machine at a time, and puts a machine back.
- **Fleet says when it changes itself**: a machine that is being renamed or leaves, how a retirement of the last day ended, and an open upgrade.
- **There is nothing to do.** A machine can be renamed, retired or upgraded from here once its worker runs a release that takes the request. The page
  says so where it does not. The first upgrade to this release goes by the commands, since the page comes with it.
- **Go on and Put it back now say how many sandboxes that wait for an answer they close** (#1567).

### System and Zero touch in the one layout

**System** says in one sentence how the factory runs, then lists every problem with its fix, the machines, what is in line and
why, every limit and Pause everything (#1360, [System](console.md#system)). New on it: every pause that is on, the next one and
the next three schedules, and the limits of single projects, repositories and folders. **Zero touch** has its numbers, the questions, each
project and the fixes in the same layout ([Zero touch](console.md#zero-touch)). Both keep their address and every action they
had, and a link to one of the old cards by its anchor lands on what took its part. Nothing is stored differently, and nothing
needs doing.

### Setup and the first run in the one layout (#1365)

**Home before the first task** is three steps, and **Setup** has a button on every step it can do, in the same layout as every other page
([First run](console.md#first-run)). New on them: several starters in one preview, a row for every service, **Uninstall** for the
worker's and the receiver's service, and the service file in the preview. `/setup` and `/` keep their address, and a link to
one of the old cards by its anchor lands on what took its part. Only the console is needed: nothing is stored differently, and nothing needs doing. Uninstall and the service file need the worker
package of the same release in the deployment's folder, as every setup action does.

### What works in a project, week by week (#1668)

- **A project can have parts**, such as Sign in or Checkout, and a new tab, **Progress**, says which of them work ([the guide](progress.md)). Nothing changes until you name the first one.
- **Upgrade every worker before you name parts.** One worker closes a week for all. An earlier one closes it without the parts, and that week then stays *not known*. An earlier worker,
  receiver or console refuses a `projects.json` with parts in it (version 8), as with every field it would otherwise lose.
- **The test of main answers for each part only on the new job image** ([`mainParts`](job-image.md)). On an older one it runs as before, and the page says that the image needs an update.
- **pi can propose the parts** ([Let pi propose them](progress.md#let-pi-propose-them)): one paid job, at most $0.05 unless you change the cap of a draft, after a person's Confirm. It needs the new job image and the workers
  before the consoles. An older image is refused before it spends anything (`job-image-parts-draft-unsupported`), and an older worker does not take the job.
- **A proxy in front of the console** has to let `POST /api/week-photo` through with a body of 3 MB, as it does for a To do's photo.

### Home stays Home after a month without work, and two answers on other pages (#1651, #1647, #1655)

- **Home** no longer shows the first steps again once every run record has expired. Each worker of this release writes one small key,
  `runs:ever`, after a run and, for a deployment that ran before, at its start. **It needs the workers and the console.** With an earlier
  worker Home is as before, and an earlier console ignores the key. A deployment whose runs have all expired already and left nothing
  else shows the first steps until its next run ends.
- **Read its log on** another machine works for an [always-on automation](residents.md) that moved there. Before, it was always refused.
  Only the console is needed.
- **A run no automation started**, such as a task on a folder, no longer says that its trigger keeps no session. Only the console is needed.

### Several logins of one provider, and more you can do with one (#1605, #1606, #1640, #1641, #1642, #1646)

Nothing changes until you add a second login or change one. Where a worker is older, the page names its machine and the upgrade it needs. No stored file changes shape.

- **Two or more logins of one provider**, such as a private and a company Claude plan ([how](subscription-auth.md#several-logins-of-one-provider)). A project, an automation or a task can
  [say which one it uses](subscription-auth.md#which-work-uses-which-login), and work can [go on with the next login](subscription-auth.md#going-on-with-the-next-login) when one is full.
  Add one only when every machine runs this release: with an earlier worker, **that project's jobs run on the default login**.
- **The API credit that comes with a plan** can be [counted for a login](subscription-auth.md#the-credit-that-comes-with-a-plan).
- **Paid extra usage** can be set and turned off on the card of a Claude or ChatGPT login, or with `pi-dispatch auth extra` and `auth extra-stop`.
- **One login on a second machine**: *Use it on another machine too* on its card, and `auth link` and `auth unlink` for a list of next logins. No credential is
  copied, so you sign in on both.
- **An answer about main that needs no run is done at once.** It no longer waits for the login, a budget, a slot or a pause window.
- **A plan without a 5-hour limit** is shown and judged by the limits it has. It was built from what Claude is expected to send and not tried with such an account:
  if its card says *not known*, jobs still start.

### Follow-ups on GitLab start paid jobs (#1443)

**After this upgrade up to 3 more paid jobs may start by themselves for each merge request your GitLab jobs open.** Until now they were
only recorded there. Every GitLab label trigger with `"resume": true` that does not say otherwise now sends
[follow-ups](follow-ups.md), as on GitHub and Forgejo: when a merge request its job opened goes red, or no longer merges into the default
branch, the work goes back to that job. Each is a job like any other, inside its cap and every budget and limit. **A trigger with no
`maxCostUsd`, on a deployment with no `PI_MAX_COST_USD`, has [no dollar cap](follow-ups.md#what-caps-one) on them either: set one first.**

- **Merge requests that are red already count too.** One that is open, that no one else pushed to, and whose run ended on 5.7.0 or later can
  go back in the first minutes after the worker starts. On its page such a task reads that it *would* go back.
- **To turn them off before you upgrade the first worker**, write `"followUp": { "mode": "off" }` in a trigger's `run`, or `"shadow"` to go on
  recording. For a whole project, `"followUps": false` in projects.json, or the switch in its Settings. A worker of 5.7.0 or later reads both.
- **What a failed check is there**: [where they act](follow-ups.md#where-they-act).
- **Going back**: a worker of 5.8.1 records again and sends nothing. A follow-up that waits in line then ends without running.

### Merging on GitLab (#1250)

A [merge grant](merge-grant.md#on-gitlab) may now be in merge mode on a GitLab trigger. **Nothing merges there until you set it up**: a second GitLab
account in `GITLAB_MERGE_TOKEN`, and the grant put in merge mode by a person, class by class once [its record allows it](merge-grant.md#merging-for-real).
Grants in shadow mode need nothing.

- **Upgrade every worker, receiver and poller before a GitLab grant says `"mode": "merge"`.** An earlier release refuses such a file: its worker does
  not start on it.
- **A secret, a bundle or a resident's variable called `GITLAB_MERGE_TOKEN`** is refused from now on, since the name is the worker's own. Rename yours.
- **Shadow records can change once**: a branch whose protection GitLab itself does not confirm no longer reads as ready, and neither does
  any branch while the jobs' account is an administrator of GitLab, who may merge and push whatever a rule says.
- **`"method": "rebase"` on a GitLab grant** still loads in shadow mode. In merge mode it is refused, so take it out before you switch.

### A merge grant looks once more (#1665, #1250)

Both need only the worker, and there is nothing to do.

- **A merge grant on GitHub or Forgejo reads again after an answer that got lost** (#1665). A pull request that was merged after all is recorded as merged, and an
  approval that stands after all is taken back. Records from before the upgrade stay as they were written.
- **Right before it merges, a grant also checks that the pull request still targets the default branch.** One that was pointed at another branch after it was
  judged is not merged (`not-job-pull-request`).

### Home names the open plan with the nearest date (#1645)

**Coming up** on Home has a line for the open [plan](console.md#a-goal-as-several-tasks) with the nearest date, and the line under Home's heading says
what the first request that needs you holds up. A viewer sees the plan's project and how many tasks are done, not its words or date. Only the
console is needed, and nothing needs doing.

### Home says what your always-on automations did, and which pins are gone

**What pi did** also lists each start, stop and open question of your [always-on automations](residents.md), and a pin whose machine no longer
has the file says **No longer kept** ([Home](console.md#home)). Only the console is needed, and nothing needs doing.

### pi drafts a fix for a question your runs keep asking (#1314)

- **What is new.** Zero touch offers [Draft a fix](zero-touch.md#let-pi-draft-the-fix) on a question group: a paid job, at most $0.20 unless you change it, that
  writes one sentence for the automation's instructions. You read it and confirm it, or leave it.
  [Try on kept runs](zero-touch.md#try-it-on-kept-runs) is a command that replays kept runs with a sentence before you add it. Each fix now
  says [whether it helps](zero-touch.md#see-whether-a-fix-helps).
- **It is on where you keep questions** (`zeroTouch.capture`). Nothing is drafted or paid without a person's Confirm. To turn it off, set the cap of a draft to
  `"0"` under Questions and drafts, or opt a project out in its Settings.
- **The order.** The job image and every worker first, then every console. An older job image is refused before it spends anything (`job-image-fix-draft-unsupported`).
  An older worker does not take a draft's job. The settings of drafts (`zeroTouch.fixDraft`) need triggers file version 24, so an older worker or
  receiver refuses a file that has them. A project that opts out (`fix-drafts` in its `optOut`) needs projects.json version 7, which the console writes.
- **An older console** counts a fix that names the run that drafted it as a missing row, and says its fix history is incomplete.
- **Zero touch's rates can change once.** A canary's replays no longer count as history from before touch tracking began. If you ran a model canary, the page showed no
  days before it; now it does.

### A canary goes through your limits (#1650)

- **What is new.** `pi-dispatch canary`, for a model and for a sentence, now runs where limits, pause windows or a machine budget are set. Each replay counts in
  [the limits](canary.md#limits-pause-windows-and-room) of the run it replays, and a full one ends the canary with what was done. It used to refuse such a deployment whole.
- **It can fill a limit.** A canary's replays now count on the run's own repository, project and model, not only on the deployment.
- **A replay has the skills its automation brought,** as the kept run had them, so an automation made by a starter can be tried.
- **A run without a sandbox no longer stops a model canary** (#1662). It is passed over, so a daily automation can be tried on the runs whose sandbox is still
  kept, and the preview on Models names that number.
- **Worker and console together.** An older console does not know the new reasons a worker can refuse a canary with, and an older worker still refuses beside limits.

### Runs and a kept page in the one layout, and a list of every kept page

**Runs** has its filters, the last 24 hours and the list in the same layout, with the questions runs keep asking beside them for
an operator (#1360, [Finding runs](console.md#finding-runs)). A **kept page** has its facts, Pin and the files kept with it
beside the page, and says what a button on it may send
([a kept file](console.md#a-kept-file-inside-the-console)). Every address, filter and link of both is as it was, and so are the
frame a kept page runs in and what it may ask for.

**Runs > Kept pages** is new (#1271): every page and file the hosts keep, newest first
([every kept page and file](console.md#every-kept-page-and-file)). It needs the worker and the console of this release. A host
that runs an earlier worker is named on the page as one that cannot list what it keeps; its files still open from their run's
page. An earlier console never asks for the list. Nothing new is stored in Valkey or on disk.

### Sandboxes in the one layout, and a port from the console

**Runs > Sandboxes** has its workspaces in one list, and each opens on a card of its own with everything that can be done with
it (#1360, [Opening a sandbox](console.md#opening-a-sandbox)). Its address and every action are as they were, and a link to one
of the old cards by its anchor lands on what took its part.

New on it is **Publish a port**. To use it, **install the opener again on each computer you open sandboxes from**
(`pi-dispatch opener install --config sandbox-hosts.json` with this release): an opener of an earlier release refuses a link
with a port and opens no terminal, and may show nothing. Links without a port open with either. The host must run with its
egress policy off, as `--publish` always needed. A host of this release also refuses a port that something there already
uses, before it starts anything; an earlier one leaves that to docker or podman.

### A sandbox that waits, on Sandboxes and on its run's page

[A sandbox that waits for an answer](questions.md#a-sandbox-that-waits) (#1567) is no longer on its task's page alone (#1360). It needs
the console alone, and nothing new is stored:

- **Runs > Sandboxes** lists every one, over all hosts, under **Waiting for an answer**: its task, the memory and the lock it
  keeps, how long it waits yet, **Keep a day longer** and **Free it now**.
- **Its run's page** says that it waits, where it said that pi was at work, and takes the answer. **Message pi** is not offered
  while nothing in the sandbox can read one.
- **System, Fleet and a host's own page** count such a job in no slot, as the worker does. A host's queue still counts it as running, and
  its line says so.

### A run's page in the one layout, and its raw log

A run's page is drawn anew (#1360), at the one address it had from start to end: [while it goes
on](console.md#the-page-of-a-run-that-still-goes-on) it opens with the state it is in and the one thing that moves it on, and
[once it ended](console.md#the-page-of-an-ended-run) with how it ended and what to do. Everything the old page said is on it,
most of it folded at its side, and a link to an old card by its anchor lands on what took its part. It needs the console
alone, and nothing new is stored. What an operator may look for:

- **Message pi**, **Inbox**, **Its question**, **Run again** and **Fork** are cards of their own. Every action, its preview and
  its Confirm are as they were. Run again and Fork are offered only where the preview would take the run now; where it
  would not, the reason stands there instead. **A run that ended before its container started can no longer be forked**.
- **Two identical forks start one job.** Within 10 minutes, a second fork with the same run, point, message, provider, model
  and thinking level is refused with the job that is there. Before, each press started its own. A console of an earlier
  release beside this one keeps its own rules: a fork it starts is not held against a fork from this one.
- **A run that is still at work or in line cannot be run again or forked**, nor can one that goes on as a recovery. Before,
  the preview took it and a second run started beside the first.
- **An answer is judged again at Confirm.** One whose question was withdrawn, answered or replaced since the preview queues
  nothing.
- **Why a run was refused** and its host are one card now, and a viewer reads it too: the rule, the machine, its queue and
  its doctor result, which Fleet already shows a viewer. The command and Run again stay an operator's.
- **A run at work** has its last steps under Progress and its transcript under Live. The card with the transcript's last
  lines is gone, since the transcript stands beside it.
- **The command `pi-dispatch chat`** stands under What pi did once a run ended. On a run that asks a person it is there only
  where this console would take the answer.

**Where a worker runs with `PI_CAPTURE_JOB_LOGS=1`, know that an operator of the console on that same machine can now read the
end of a run's raw log in the browser**, also of runs from before the upgrade and on a read-only console. Until now it took a
terminal there. No viewer and no agent token can, and the secrets the console finds in the deployment's `.env` and known token
shapes are blanked out, but a secret that only the job held may still stand in it ([the raw log](console.md#the-raw-log)).
There is no switch for the page apart from the capture: a machine that captures none shows none.

### MCP servers that need a sign-in

**MCP servers that take only an OAuth sign-in** ([mcp.md](mcp.md#sign-in-to-a-server), #1264) work from this release: a person
signs in once from Connections, one machine keeps the sign-in, and a job gets a short-lived token. Nothing changes until an
entry in `mcp.json` says `signIn`.

- **Add `signIn` only once every worker and the job image run this release.** An earlier worker refuses an entry with a key it
  does not know, so a job it takes that names the server is refused as `mcp-server-unknown`. An earlier image is refused as
  `job-image-mcp-sign-in-unsupported`.

**The fleet chat is now the Assistant** ([the Assistant](fleet-chat.md), #1364): the same helper with a new name and look, opened
with Ask pi or ⌘K on every page. Nothing you set up is renamed: its entry, `/chat`, its role, its token and `/fleet-chat` stay.

- **Upgrade the job image, its worker and the console together**, as [the order](#the-order) has it. With an earlier job image it
  answers as before and says no cost under an answer. An earlier console shows its earlier page.
- **It can bring nine more changes**: start a run in a folder, run a job again, try failed jobs again or clear them, cancel a job
  that waits, change a setting, change what may be spent or how it is split, and put a split back. Each one waits for your Confirm.
- **A viewer may now open `/chat`** and read its rules. It shows a viewer no conversation, no state and no amount.

**A character that is none, U+FFFE among them, is refused as one nobody sees.** An automation's name, or a council's notes or what a member looks for, that holds one
no longer loads, and its whole file with it: take it out before you upgrade.

**Issues that watch rules keep** ([watch.md](watch.md#issue-escalation-and-quiet-closure), #1316): when the forge refused to create one,
or its answer was lost, no issue was ever made for that finding. Now a later finding makes it, an hour or more after the attempt and
only when a search of the forge found none. An issue that waits like this from before the upgrade can appear about an hour after its
next finding.

### A lost connection no longer ends your running jobs (#1595), and three smaller fixes

You change nothing for these, and they work once every worker runs this release.

- **A worker that loses a connection for good lets its jobs finish**, for at most one hour, before it restarts
  ([queue consumer health](multi-host.md#queue-consumer-health)). Until now every running job was stopped. During that hour it takes no
  new job, so on one machine jobs can wait longer in line. If you have an alert on `consumer_failed` in the log: the restart may now come up to
  an hour after it.
- **A job whose start failed keeps its place in line** (#1617). It stood behind every job that had asked for room in the meantime, for
  hours on a busy machine. A job's age is now when it was due, so the first start after the upgrade may take the oldest jobs first.
- **An answer that waited in line starts no run once its question was withdrawn**, expired, or was asked again for something else (#1601).
- **The console no longer says that nothing was changed when it cannot know** (#1614). Nine changes, Done means and a goal's decision among
  them, said so where Valkey did not answer in time, and the change could stand all the same. They now say that it may or may not have been made.
- **A fork of a run that drew its model from a pool starts** (#1619). It was queued and then always refused. It now runs on the model the run
  drew, or on another of the pool that you pick.
  It takes the console and the workers of this release: with one of the two older, such a fork is refused as before and costs nothing.
- **Run again and a fork run**, also when an earlier job of the same item finished [waiting](wait-for.md) less than 15 minutes ago (#1602).
- **A very long error message no longer holds up the worker** while passwords are taken out of it (#1600).
- **A job that waits is refused once its automation is deleted** (#1542), before it spends, with the reason
  [`automation-gone`](reasons.md#automation-gone). Until now it ran as if the automation were still there. An edited or switched
  off automation's jobs go on as before. A job knows this once the receiver or console that queued it runs this release; a schedule's
  job always does. A machine whose `triggers.json` is an older copy refuses nothing for an automation it was never given.
- **An answer to a question of a run that waits reaches the question** when its automation, or that of another
  running job on the same issue, takes messages (`"steer": true`, #1622). It went to that run as a message, and the question stayed open. It takes the workers and the receivers of this release.

### Merging by class, main after a merge, a change in several repositories, and follow-ups beside a secret (#1315, #1581, #1319, #1569)

Nothing of this starts by itself, and an automation that you leave as it is decides what it decided before. Each needs triggers file version 25,
so write one only once every worker, receiver, poller and console is upgraded.

- **Merge classes** ([low, normal and person](merge-grant.md#low-normal-and-person)): a grant can say which files are harmless and which are always yours, with a
  mode for each class. `mergeFloor` keeps files of your choice off every grant.
- **Merging has to be earned** ([the bar](merge-grant.md#the-bar)): a grant that you switch to `merge` from now on stays in shadow until 9 of its last 10 pull requests came out
  as the gate would have done. **A grant that merges today goes on merging**, until you change it or put it back in shadow. The records from before
  the upgrade do not count towards the bar.
- **Is main still good?** ([After a merge](triggers.md#after-a-merge)): an automation tests the default branch after each merge. While it fails, a grant merges nothing that touches the
  same files, and pi can fix it. Each test and each round is a paid run. The test needs this release's job image.
- **A change in several repositories** ([together](merge-grant.md#merging-a-change-in-several-repositories-together)) merges when all its parts are ready, in order.
- **Follow-ups without a session** ([how](follow-ups.md#without-a-session)): an automation that holds a secret can have them now. They are off until you turn them on.
- **The Assistant and other agents can put a grant back in shadow**, which only makes the worker merge less. A project can opt out of that in its Settings.
- **Optional rights for the jobs' GitHub App**: *Commit statuses: Read and write* for the status on pull requests. Without it the rest works, and doctor says so.

### One audit log for every machine, and more on a run's page (#1382, #1603)

There is no setting, and nothing to move. Settings > Audit log shows what the always-on automations of every machine did, beside what people did
([the audit log](console.md#the-audit-log)). A run's page says who wrote to it, when pi read it, what it has spent so far and how long a
step took last time, and every paid preview says what is left of the tightest dollar limit.

- **Each part needs its own upgrade.** A machine's rows need its worker, and until then the audit page names that machine as
  running an earlier release. What a run has spent so far needs the job image and the worker. Senders and read times need the worker,
  from the next message on.
- **A run from before the upgrade** says that these were not recorded.
- **Always-on automations read more of a pull request** on GitHub and Forgejo: its comments on code too, each with its file and line
  ([what it reads](residents.md), #1383). The newest 20 count over all comments together.

### A task on a folder asks, and a photo in a report

Both (#1474, #1475) need the job image, every worker and every console of this release, and nothing has to be set.

- **pi may ask on every new task on a folder**, and its sandbox waits an hour for you unless you pick another number with the task. A task from before this release waits none: its question ends the run, and your answer starts one more.
- **The run after your answer keeps the login of the run that asked**, and what paid there. It starts on a machine that has the folder and that login; where no machine has both, it is over after about five minutes and your answer comes back. What pi changed is on one machine, so a run that goes on from it starts there or not at all.
- **A schedule's run on a folder still asks nothing.** The refusal of `run.awaitInput` there now says to add a task on the folder instead.
- **A To do may ask for a photo.** Photos are kept in Valkey, at most 100 MB of them, so check its `maxmemory` if you set one, and know that they are in its backups.
- **A proxy in front of the console** has to let `POST /api/todo-photo` through with a body of 3 MB. Many hold a body to 1 MB unless told otherwise, and then the page says that the photo could not be sent and that 3 MB has to get through.

What it stores is [below](#590).

### A file an Apply left open to everyone

From 5.7.1 on, a file or a folder the worker made while a person applied a change to a project's folder could now and then be left
open to every account on that machine (mode 777 instead of 755, #1611). It took two things at the same moment, so it is rare, and
this release makes no more of them. Those made before stay as they are. To look, on each machine whose projects have folders, in
each such folder and in the deployment's own: `find <folder> ! -type l -perm -0002`. Take the right away with `chmod o-w <path>`
(and `g-w` where the group should not have it).

## 5.8.1: pi 1.11.0, the models its catalog drops, and decision and image models in the overlay

5.8.1 ships everything since 5.8.0: pull requests #1563 and #1565. Jobs, the worker and the console move from pi 1.10.0
to 1.11.0. pi 1.11.0's catalog drops 63 models, the overlay `models.json` may declare decision and image models, the Google
AI Ultra plan offers a fifth model, and file tools take a path as written. And a direct OpenAI policy denial stops its job
where it was retried, a retry the queue confirmed is a `deferred` line in the lifecycle feed, and a retried attempt keeps
the earlier attempt's workspace. No file, job or record version moves.

- **Before you upgrade: run `pi-dispatch triggers check` and `pi-dispatch doctor` before you resume.** pi 1.11.0's catalog
  drops 63 models, among them `openai/gpt-5`, `openai/gpt-5-mini`, `openai/gpt-5-nano`, `openai/gpt-5-pro`, `openai/o3`
  and `openai/o3-pro` (and the same ids under `azure` and `cloudflare-ai-gateway`), OpenRouter's decision models
  `nace-ai/drex-max`, `nace-ai/drex-max-finance`, `nace-ai/drex-v1.5` and `nace-ai/drex-v2.0`, and Vercel AI Gateway's
  decision models `nace-ai/drex-max-v1.2` and `subquadratic/subq-snap-1.2`. What a reference to one does after the
  upgrade:
  - a trigger, `PI_MODEL` or a model role that names one still loads, and each of its jobs is refused at pickup as
    `model-unknown`, with a comment, before anything is reserved or a container starts, and is not tried again. doctor
    names each one;
  - on `PI_ALLOWED_MODELS`, every job whose trigger names no list of its own is refused that way, and doctor says so;
  - a model role takes its next candidate (`model-role-unheld` when none is left), and a random pool leaves it out;
  - a resident that lists one is refused at every start (`model-unknown`);
  - a watch rule's `decide` or a dispatcher that names a removed decision model makes the whole triggers file refuse to
    load, so a worker, receiver or poller does not start on it; `triggers check` names the watch rule's row, its id and
    its model, or the dispatcher;
  - a `model:` row in `scoped-limits.json` stays valid, and nothing counts against it any more.
- **Choose each replacement yourself.** `openrouter/openai/gpt-5`, `openrouter/openai/gpt-5-mini` and
  `openrouter/openai/gpt-5-nano` are still in the catalog, and `openai/gpt-5.4-mini` and `openai/gpt-5.4-nano` are on
  OpenAI's own API. `openrouter/nace-ai/drex-max-v2` is drex max under a new id, at the same price. On Vercel AI Gateway,
  `vercel-ai-gateway/nace-ai/drex-max-v2` takes `nace-ai/drex-max-v1.2`'s place at the same $0.04 a million input
  tokens, and `vercel-ai-gateway/subquadratic/subq-snap-1.3` takes `subq-snap-1.2`'s at $0.02 (it was $0.04). Or
  declare the old model, with its price, in the overlay `models.json`. Move a `model:` row in `scoped-limits.json` to
  the id you choose. No trigger, list, role or limit is changed for you.
- **Check an overlay entry with no `type` on a decision or image api** (`typesafe-system-one`, `openai-decisions`,
  `pi-decision`, `openrouter-images` and the like). pi 1.10.0 read it as a chat model; pi 1.11.0 refuses it (`is a
  classifier API`) and drops that provider's whole entry, its `baseUrl` and headers with it. The worker then refuses every
  model of that provider, its catalog ones included (`model-unknown`, why `overlay-provider-invalid`), and doctor names
  it. Add `"type": "classifier"` (and a `contextWindow`, which a decision entry requires) or remove the entry.
- **A decision model's override goes in `classifierModelOverrides`.** pi applies `modelOverrides` to chat models alone,
  as it did before; the worker read a `modelOverrides` entry over a catalog decision model, which pi never did, and no
  longer does.
- **Allow disk space for each retained attempt.** With sandbox retention on, a job that fails for an infrastructure reason
  and has another attempt left keeps that attempt's workspace under an id of its own, `<jobId>.attempt-1` for its first
  ([finding an earlier attempt](sandbox.md#finding-an-earlier-attempt)), where its retry used to replace it. Each entry
  expires on its own clock.
- **The order:** the job image, then every worker and every console together, as [the order](#the-order) describes, then
  every receiver and the poller (their dependency range moves to `^5.8.1`), and the sandbox gateway if you run one, which
  changes in its version alone. The job image changes beyond its version: it runs pi 1.11.0, the runner reads the skills
  a job used from the file pi opened, and it reads a direct OpenAI policy denial as the existing terminal refusal. The
  lifecycle feed's retry line and the retained attempts are the worker's. Rebuild the images you derived from 5.8.0's.
  The receiver's range is needed this time: the triggers loader that a receiver and the poller run judges a watch rule's
  `decide` and a dispatcher's model against the catalog of the pi the worker package pins, so a decision model new in pi
  1.11.0
  (`openrouter/nace-ai/drex-max-v2`, `vercel-ai-gateway/nace-ai/drex-max-v2`, `vercel-ai-gateway/subquadratic/subq-snap-1.3`)
  loads only beside the worker package of 5.8.1. A receiver or poller beside 5.8.0's refuses such a file and does not
  start on it.
- **What changes besides the catalog:**
  - **The overlay `models.json` may declare decision and image models** (pi 1.11.0): an entry with
    `"type": "classifier"` or `"type": "image"`, its own `api` and a `baseUrl` (its own or the provider's; a decision
    entry needs a `contextWindow`), and `classifierModelOverrides` and `imageModelOverrides` beside `modelOverrides`.
    The worker reads them as pi does. Such an entry is never a job's main model (refused `model-unknown`, as a catalog
    decision model is) and may be on a job's list. A resident and the question grouping, answer draft and council
    previews take one as a decision model, held to the input-only rule a catalog one meets; a watch rule's `decide` and a
    dispatcher still take catalog decision models only. Add one only once every worker and console runs 5.8.1
    ([the row](#pi-1110-1563)).
  - **The Google AI Ultra plan offers a fifth model**, `gemini-helium`, pi's default for the plan since 1.11.0. A
    connection offers it once the worker and the job image run this release; setup's suggestions stay
    `gemini-4-hydrogen` and `gemini-3.5-flash-lite`.
  - **File tools take a path as written.** pi 1.11.0 no longer drops a leading `@` or turns Unicode spaces into plain
    ones, and its `read` and `edit` try other spellings of a path that names nothing. The operator session's write guard
    judges every place pi may write and still the rule before 1.11.0, so a console on an older host pi stays guarded,
    and the skills a job used are read from the file pi opened.
  - **A direct OpenAI policy denial stops the job.** The job image now reads the direct OpenAI Responses service's fixed
    request denial as the existing terminal refusal, [`provider-stop-refusal`](reasons.md#provider-stop-refusal): the job
    is not retried and no other model is tried. The same stop from a gateway is not read as this one. Older images still
    retry it.
  - **A retry the queue confirmed is a `deferred` line** in the [lifecycle feed](lifecycle-feed.md), with the existing
    `retry` reason, under the same job id. Its `until` estimates when a known backoff ends, and is null for an immediate
    or unknown delay. A reader keeps the job outstanding until it ends, and counts it as running only after another
    `started` line.
  - **Retained attempts use ordinary manifests with separate ids**: no migration, and existing sandboxes remain readable.
    A later attempt normally keeps the job id; where a name is taken, the new entry has a `.kept-` suffix. Open an
    earlier attempt by the full id `pi-dispatch sandbox --list` shows, and pin the exact entry you want to keep. Opening
    one does not resume a job.
- **In a mixed fleet**, a worker of an earlier release with this job image: a job on a removed model passes the earlier
  worker's catalog, its container starts, and the runner exits 2 before any model call (`unknown model`). An untyped
  overlay entry on a decision or image api passes the earlier worker too, which reads it as a chat model, and pi in the
  job then drops that provider's whole entry, so its catalog models run at their catalog address, without the entry's
  `baseUrl` or headers, and the entry's own models are not there. Upgrade the workers with the image. A worker of 5.8.1
  with an earlier job image still retries a direct OpenAI policy denial. A worker of 5.8.0 writes no `deferred` line for a
  retry, and its retry still replaces the workspace and the pin the earlier attempt kept under the job's id; it lists and
  opens an entry a worker of 5.8.1 kept under an attempt id as any other, by its full id.
- **To go back to 5.8.0**, first take the typed entries out of the overlay `models.json`, or put back the file from before:
  a worker of 5.8.0 reads a typed entry as a chat model and passes over `classifierModelOverrides` and
  `imageModelOverrides`, as pi 1.10.0 does. A model that only pi 1.11.0's catalog has, such as
  `openrouter/nace-ai/drex-max-v2`, `vercel-ai-gateway/subquadratic/subq-snap-1.3` or the plan's `gemini-helium`, is
  unknown to 5.8.0: put back a model it knows wherever you named one. A watch rule's `decide` or a dispatcher that names
  such a decision model makes a worker, receiver or poller of 5.8.0 refuse the whole triggers file. Then [the usual
  steps](#rolling-back). Nothing stored needs undoing: the attempts kept under their own ids stay readable there, and each
  still expires on its own clock.

## 5.8.0: the Automations section and the roadmap pages in the one layout, a goal as several tasks, a review after the checks, and starters that upgrade

5.8.0 ships everything since 5.7.8. Every page of [Automations](console.md#automations) is drawn from its card (issue #1359,
pull requests #1533, #1534, #1538 to #1541, #1545 to #1548, #1550, #1552 and #1553), with an always-on automation's To do
(#1462) and No limit on a run's page (#1456), and so are the five roadmap pages of Projects (issue #1363, pull requests #1556
to #1561). A goal is planned as several tasks and any automation may have a review after the checks (issue #1310, pull
requests #1549, #1551 and #1554). An applied starter upgrades and rolls back (issue #1324, pull request #1544), and a
portfolio job's snapshot holds each project's roadmap and what an item cost (issue #1318, pull request #1555). Beside them:
one lock chosen by repository (issue #1394, pull request #1528), the Google AI Ultra connection card and its monthly
allowance read right (issue #1397, pull requests #1531 and #1536), a child's last ledger write that the meter no longer misses
(issue #1450, pull request #1507), a mixed model pool's paid dollars and plan use told apart (issue #1457, pull requests #1530
and #1532), a To do report read again at its Confirm (issue #1490, pull request #1529), Needs you's requests, a stalled job
that still runs and optional receipt events (pull request #1527), one retry per piece of work in Needs you (pull request
#1537), a note on `model-not-allowed` (issue #1505, pull request #1526) and 5.7.8's record shape (pull request #1525). pi stays
at 1.10.0.

**First, what may cost money without being asked: a review's findings go back to the job.** A merge grant's review now comes
**after** the head's checks passed, where it came before them, so a red build no longer buys a review. Once the job image is
5.8.0's, a review that rejects a head with findings sends them back to the job as a follow-up of the cause `review`, a paid
job, wherever that automation's follow-ups are on, as they are by default on a label trigger with `"resume": true` on
GitHub and Forgejo ([a review's findings](follow-ups.md#what-it-does)). It counts toward the same tries as checks and
conflicts, and `"on": ["conflict"]` still sends a review's findings back. To keep the review and send none of its findings
back, set the follow-up mode to `off` or `shadow`. Nothing else that is new spends by itself: an automation's own review runs
only where its trigger names `run.review`; a goal opens issues and starts nothing (on a roadmap in drive mode, drive starts
each task it puts in Now, as for any item a person puts there, and Keep the goal moving puts more of them in Now for up to 30
days); and Fire now on another machine, Copy and Put back of the triggers file and a starter's upgrade or roll back are each a
person's preview and Confirm.

**What moves, in this order.** Pause first ([the order](#the-order)), and resume only when all of it runs 5.8.0.

1. **Check your triggers file with 5.8.0 before a service starts on it**, after the `npm install` and before the first
   restart. `pi-dispatch triggers check` refuses a near miss of `run.review` (`run.reviews`, `run.reviewer`) and of
   `run.repositoryLock` (`repoLock`, `locksByRepo` and the like, or the field anywhere but inside `run`), which 5.7.8 loaded
   and dropped. A worker does not start on a file that is refused, nor a receiver or a poller.
2. **The job image.** It changes beyond its version: a child's ledger writes lead with a `revision`, the runner reads Google AI
   Ultra's monthly refusal that comes with a short retry hint, and the image declares `reviewFindings`, which a review needs to
   keep its findings. An older image still runs every job, a review too (its verdict is kept with no findings), and nothing
   is refused for one. Rebuild the images you derived from ours.
3. **Every worker and every console, with every `/dispatch`, in one window.** Most of what is new is the console's, and much of
   it asks a worker of the same release: a review and its follow-up, a goal's plan, a host request, the doctor ids an
   automation's Merging tab reads. Where they cannot move at the same moment, two parts pull opposite ways: a resident's To do
   wants every console before the worker of a resident whose page may ask, and a goal wants the workers that keep roadmaps
   with the console or before it. In a short window: a To do asked meanwhile shows once the console moves, and a plan
   confirmed meanwhile says after 15 minutes that no machine took it: nothing was made or spent, but its tasks are not kept,
   so write the goal again. Then run `pi-dispatch doctor` on each worker host (a worker whose doctor runs on its interval does
   it by itself): until it has, an automation's Merging tab reads that machine's merge identity as not in its last doctor
   run, and the Starters page its copy of each starter as not known.
4. **Every receiver and poller**, in the same `npm install`. Their dependency range moves to `^5.8.0`, and this time it is
   needed: a receiver of 5.8.0 imports the lock chosen by repository from the worker package of the same release.
5. **The sandbox gateway** if you run one: it changes in its version alone.
6. **Resume.** Then, and not before every part runs 5.8.0: write the first `run.repositoryLock`, use Fire now, Copy or Put back
   on another machine, and set `PI_LIFECYCLE_RECEIPTS=1` on a worker once the lifecycle feed's other readers know `receipt`.

**In a mixed fleet:**

- A worker of 5.7.8 holds an automation's own review, its looks and a follow-up of the cause `review` (job data version 27),
  with their reason shown, until it is upgraded, and never records a grant's decision for a run no grant covers. A console
  of 5.7.8 draws neither the verdicts nor the findings, and says a follow-up of the cause `review` as one for failed checks.
- A triggers file with `run.repositoryLock` is version 23: a worker of 5.7.8 holds every job while it reads such a file and
  does not start on it, and a receiver or poller of 5.7.8 does not start on it and keeps the triggers it had on a live edit.
- A worker that moves before its console tells its resident it reads page version 2, and a To do it then asks is written where
  no earlier console shows it. A worker of 5.7.8 tells its resident nothing, and a resident that asks for a To do there anyway
  is refused whole and keeps its last good page.
- A plan a console keeps for a worker of 5.7.8 is taken by none, and after 15 minutes it says no machine took it. A worker of
  5.7.8 in drive mode starts the next item of Now whatever blocks it, and a console of 5.7.8 says such a wait as a reason it does
  not know.
- A console of 5.8.0 asks a worker of 5.7.8 for Fire now, Copy, Put back or a log, and is told it does not take them, with how to
  do it on that machine.
- Everything else reads both ways: the console-only pages, the dispatchers' new fields, the portfolio snapshot's blocks, the
  starters' ledgers and the doctor ids. Each part's rows below say what an earlier release does with what it meets.

**To go back to 5.7.8**, before [the usual steps](#rolling-back):

1. While 5.8.0 still runs, take every To do off its page (the worker withdraws it), and finish or cancel the reviews and
   follow-ups of the cause `review` that are in line: a worker of 5.7.8 leaves them waiting.
2. Stop intake and drain the jobs of every trigger with `run.repositoryLock`, its retries included. Put back the triggers file
   from before the field, check it on every host, and only then roll back the readers.
3. Turn `PI_LIFECYCLE_RECEIPTS` off before you roll back the lifecycle feed's readers.
4. Roll back the workers, then the consoles. If you go back for good, delete `roadmap:*:plans` and `alloc:snapshot` by hand.
   Everything else that 5.8.0 stored an earlier release leaves alone or reads, and the rows below say what is lost.

Each part's stored-state changes, mixed-version notes and way back are in [5.8.0](#580) below. What each change brings:

**The Automations section** (issue #1359). Every page of [Automations](console.md#automations) is drawn from its card now. Its
Residents tab is called **Always on**, as the cards call it, at the same address (`/automation/residents`). Every address the
section had before answers with a permanent redirect to its page in one step, its query kept as that page takes it: a bookmark
of a resident's message (`/fleet/resident?name=<name>&message=<id>`, or its page with `?message=`) goes straight to its
Messages tab, a `question` beside the message left behind (it is the Overview's), and a sign-in link that names one returns
there. Spend's Flows map (`/spend/flows`, `/insights/flows`) keeps the map's view, rule, paths and project and leaves Spend's
`range` behind. The week's lane labels on the Automations list take the room the panel has. Page by page:

- **The Automations list** ([the Automations list](console.md#the-automations-list)) shows every kind of automation in one
  list, and takes the place of the Triggers list. `/automation/triggers`, and `/triggers` from before 5.6.0, answer with a
  redirect to `/automation`, their `kind` read as the list's (a schedule's as On a schedule, every forge's as On the forge), so
  a bookmark or a link in an issue keeps working. A rule's own page stays at `/automation/triggers/<row>`. Nothing it stores
  changes: the switch on each row is the `off` field 5.7.3 added. Rolling the console back brings the Triggers list back at its
  address.
- **An automation's own page** has five tabs at `/automation/triggers/<row>`: Overview, Tasks, Edit, Merging and History
  ([An automation's page](console.md#an-automations-page)). The trigger page's cards move to its Edit and History tabs, so a
  link to one of them by its anchor (`/automation/triggers/3#p-trigger-edit`) now opens the Overview, and the card is one tab
  further. The addresses themselves, and `/config/trigger?index=` that redirects to them, keep working. The Merging tab reads,
  per machine and for a GitHub grant, whether each worker has a merge identity from the results doctor publishes
  ([the doctor ids](#doctor-names-a-workers-merge-identity-1359)).
- **New automation and an automation's Edit tab** ([An automation's Edit tab](console.md#an-automations-edit-tab),
  [New automation](console.md#new-automation)) are drawn from their card: each part a line that opens in place, one form and one
  preview for the Edit tab's changes, refusals said under the field they name, and No limit with what still stops a run. The
  person's change of what a trigger's jobs get (`trigger-environment-edit`) now also takes its name, its venue, its turn limit
  and the four run options, so the Edit form and the name's own form are gone from the tab; the operator's pi tools keep
  `dispatch_trigger_edit` and `dispatch_trigger_name` as they were. New automation posts a new console action,
  `automation-add`, a person's: the add tool's own planner with a name and dollar limits on top, audited as `trigger-add`, a
  word every earlier audit page reads. A link kept to an old part of the tab (`#p-trigger-gets`, `#p-trigger-edit`) opens the
  tab at its top. New automation is judged as the Edit tab judges a change, so a machine whose release reads less than the new
  automation needs makes it wait, as it makes a change wait. Lines pasted on New automation are written with
  `"secretBundle": false` unless they name the key, as the form's entry always was. The fleet chat's card for a new automation
  no longer confirms on its own: it opens New automation filled with its fields, and the console refuses a card's ask of
  `trigger-add`; a conversation from before draws its card that way too. A run whose automation lifted its own dollar cap says
  No limit beside what it paid ([the record's key](#no-limit-on-a-runs-page-1456)). Rolling the console back brings the old tab
  back.
- **An automation's History tab** ([Its History tab](console.md#its-history-tab)) is drawn from its card: its day and runs, what
  waits in line, how it starts with a schedule's Fire now, what a change does to a job in line, what its jobs get on each
  machine as a table, and Delete. The form that changes what its jobs get moved to the Edit tab, so a link kept to it on
  History (`/automation/triggers/3/history#p-trigger-gets`) opens History, whose Change it opens the form; the addresses
  themselves keep working. Delete from History is a new console action, `automation-delete`, a person's alone: its preview
  holds the lines it deletes and the tasks in line it cancels, and its Confirm writes the triggers file and then cancels each
  through the queued cancel every console already makes, audited as `trigger-delete`, a word every earlier audit page reads.
  It is the one way to delete an automation: Settings' Delete opens it, and `dispatch_trigger_delete` (the operator's pi tool)
  and the fleet chat now delete nothing and say where a person does it. An add's Undo opens the same Delete, held to the entry
  it added, so a row the file moved since is refused rather than another automation deleted in its place. Rolling the console
  back removes the action and the tab's new parts.
- **[Check an event](console.md#check-an-event)** is drawn from its card, and checks a pasted or chosen triggers file by
  `pi-dispatch triggers check`'s own judge, which the published console carries in its own bundle. Nothing is stored and
  nothing is written: no kept state, backup path, migration or older-state detector changes.
- **Watch and a rule's board** are drawn from their card at the addresses they had (pull request #1533). Nothing is stored that
  was not stored before, and the console takes its two new reads from the worker package of the same release.
- **A watch and a learning automation as forms.** New automation's Watch something and Learning are forms
  ([new automation](console.md#new-automation)): a watch source and the rule on it, and a dispatcher, each added or changed by
  a person after a preview. Watch's forms of JSON are gone; its Change and Add open these. The forms write the triggers file
  through its one funnel, which puts the version a workflow dispatcher needs (17), and a worker older than that holds its jobs
  until it is upgraded, as for a dispatcher written by hand. Nothing stored changes shape.
- **The dispatchers' pages.** `/automation/dispatchers` with no dispatcher named draws every dispatcher
  ([Dispatchers](console.md#one-dispatcher)), where it drew the first one the triggers file declares. Since #1711 they are a
  part of Watch: a bookmark of that address, and `/dispatchers`, open them there. Each opens its own page, whose address (`?id=`,
  and `&wf=` for one workflow) is unchanged. Three fields join what a worker stores
  ([the rows](#the-dispatchers-pages-1359)). A dispatcher's Resume in the console now clears the pause it previewed and no
  other, by a script over the pause key it already wrote, and its Pause writes over no pause stored since its preview; the key
  keeps its format.
- **Automations > Map.** Spend's Flows map is [Automations > Map](console.md#the-map), at `/automation/map`, drawn from its
  card. `/spend/flows`, and `/insights/flows` from before 5.6.0, answer with a redirect to it that keeps a link's `view`,
  `select`, `paths` and `project`, so a bookmark or a link in an issue keeps working, narrowed to its project as before;
  Spend's `range` is left out, since the map counts its runs and its money over one window, the last 30 days of run records,
  where the Flows map drew Spend's range beside them. Spend has four views. Rolling the console back brings the Flows map back
  at its address.
- **Work on other machines.** The console asks the machine that holds something for it
  ([host requests](multi-host.md#host-requests)): Fire now on a schedule another machine serves, Copy the triggers file to a
  machine whose file differs while the schedules are held, its **Put back**, and an always-on automation's log read on the
  machine that runs it. Each is a host request, a person's preview and Confirm, audited as `trigger-fire-elsewhere`,
  `triggers-copy`, `triggers-put-back` and `resident-log-read`. Fire now on another machine is held to that machine's own
  `PI_DISPATCH_RUN_ROOTS`, `PI_DISPATCH_RUN_PER_HOUR` and its flow's `ai-trigger: allow`, as a Fire now on its own console is:
  set them on each machine whose schedules you fire from elsewhere ([the rows](#work-on-other-machines-1359)).

The Automations list, New automation and the Edit tab (but for the run record's key), the History tab, Check an event, Watch
and its forms, the dispatchers' overview, the Map and the section's addresses are the console's alone: nothing is stored that
was not stored before, no worker, receiver or job image needs the console's release for them, and a rollback is the console's
package alone. An automation's own page needs each machine's doctor of 5.8.0 for its merge identity, and work on other
machines and the dispatchers' fields are the workers' too.

**Always-on automations** (issue #1359, and #1462 for the To do).

- **An always-on automation's own page** ([residents](residents.md#in-the-console)) has four views: its Overview at the address
  it had, and Messages, Edit and History beside it (`/automation/residents/<name>/messages`, `/edit`, `/history`). A link to
  one of its messages drawn before (`?message=` on the Overview) answers with a redirect to Messages, and
  `/fleet/resident?name=` still redirects to its Overview. History reads its segment logs on the console's own machine through
  the worker package of the same release (`listResidentLogs`, `readResidentLogTail`), and its Messages tab reads the items its
  worker read for it the same way (`readResidentItemFiles`), so upgrade the console with it. Delete of a pair writes the
  triggers file once, with the fields it already holds, and names the other entries it changed on a second audit row of the
  same ticket, a row every earlier console's audit page reads: nothing is stored that was not stored before, no worker,
  receiver or job image needs the console's release, and rolling the console back leaves a file every earlier release loads.
  An agent token's `/api/state` gains `messages: true` on a resident whose entry declares messages, absent otherwise, as
  `fleetChat` is. Pause applies at once from its button, with its Undo, and `pi-dispatch resident logs` writes out any
  character in a log that would drive a terminal.
- **Its forms.** An always-on automation's Edit tab holds its entry as a form in eight groups, `/automation/residents/new`
  adds one from nothing, and the Always on tab lists them with Needs a look
  ([residents](residents.md#changing-one-in-the-console)). The forms write the triggers file through the planner they wrote
  it through before, with no field it did not hold: no worker, receiver or job image needs the console's release for them, and
  the name `new` is refused only to an entry the console adds.
- **Its [To do](residents.md#a-to-do)** changes what is stored, in three places, and the order matters: every console first,
  then the worker of each resident whose page may ask ([the rows](#a-residents-to-do-1462)).

**Starters** (issue #1324). Every apply writes a starter's ledger at version 2, with each file's digest, so an applied starter
has a state and Upgrade and Roll back on its own page ([starters](starters.md#upgrading-one)); Apply a starter is drawn from the
WorkAutomations card. Doctor publishes each machine's copy, which the Starters page compares. The ledger, its upgrade and the
copies are in [the rows](#a-starters-ledger-version-2-its-upgrade-and-each-machines-copy-1324). The built-in starters now ship
with the console's package (`@edgehero/pi-dispatch-admin`, its `starters/` beside `dist/`). The console's bundles look for
them there, and the package shipped none before, so a console installed from npm listed no built-in starter, applied none and
could upgrade none. So did one run from a checkout of this repository, which runs the same build (`admin/dist/console.mjs`); a
checkout's build now copies them there too. Upgrade the console's package to get them; nothing else moves for it. The worker's
package already ships them (doctor reads an applied copy, never these), and the job image needs none: a starter's desk mounts
the deployment's own `starters/<name>/desk`.

**A goal as several tasks, and a review after the checks** (issue #1310).

- **A goal** ([the delivery chain](workflows.md#the-delivery-chain)) is planned as up to 8 tasks for one project, kept in a new
  key family that the console writes at its Confirm and the worker that keeps the project's roadmap reads on its roadmap tick:
  it opens the plan's issues with its own forge identity, links them, places them and keeps the goal moving
  ([the rows](#a-goal-as-several-tasks-1310)). **Upgrade the workers that keep roadmaps with the console, or first.** GitHub's
  "blocked by" link is written within one repository: it was measured on github.com on 2026-12-21 with a user token of the gh
  login. The GitHub App's token, which a worker mints with Issues write for the one repository the blocked issue is in, is not
  measured yet, and a link to an issue of another repository is the one it may be refused, so a need of another GitHub
  repository stands in the issue's text ("Needs acme/api#12") until it is. What a task needs stands in its text on GitLab and
  Azure DevOps, between two forges, and for an issue whose own id GitHub did not give too. A link GitHub refuses is said on the
  plan's page with its status, for you to add by hand.
- **Drive now waits for what blocks an item**: it starts an item of Now only once its forge's "blocked by" links and what a
  plan says it needs have closed, and the Roadmap's Drive card says which waits for which. **Upgrade every worker that keeps a
  roadmap in drive mode together**: one of an earlier release starts the next item of Now whatever blocks it, and a console of
  an earlier release says such a wait as a reason it does not know.
- **The fleet chat** gains one tool, `dispatch_plan`, whose card is bound to its very body as an answer card is, and the
  console's chat client is rebuilt for it: upgrade the console and the fleet chat's worker together, as for any new tool.
- **An automation's chain** on its page now counts each stage over 30 days: Build from its own runs, the rest from the work
  records its follow-ups are summed from, and Plan from its project's plans: a console-only change, with no stored state of
  its own.
- **A review after the checks.** An automation may name a review of its own, `run.review`
  ([a review after the checks](triggers.md#a-review-after-the-checks)), and a merge grant's review comes after the head's
  checks, as the first part above says. No file version: an older loader drops `run.review` and reviews nothing.
  **Upgrade the workers and the console together**, and the job image for findings ([the rows](#a-review-after-the-checks-1310)).

**The roadmap pages** (issue #1363). The five roadmap pages of Projects are drawn from their cards now
([console.md](console.md#roadmaps-the-timeline-and-lists)): a project's Roadmap tab, one item's page, the newest update's page,
Projects > Timeline and Projects > Lists. Each kept its address and the queries it took, so a bookmark opens as it did. A link
to one of the old pages' panels by its anchor (`#p-roadmap-waiting`, `#p-list-lanes`, `#p-projects-timeline` and the rest)
lands on the panel that took its part, the page's script swapping the fragment in place. The console's timeline bundle no longer
carries the roadmap's old chart or its arrows (`timeline-arrows`), which no page drew since every roadmap's timeline became the
server's. Each is the console's alone: nothing stored changes shape, no worker, receiver or job image needs the console's
release for them, and a rollback is the console's package alone. Page by page:

- **A project's Roadmap tab** ([the Roadmap tab](roadmaps.md#the-roadmap-tab)) is one page of the goals, the lanes, a plan,
  what waits for you, what changed, how the roadmap is kept and its timeline, at the address it had. `?view=timeline` no
  longer swaps the lanes for a chart: it opens the page with the timeline first, and `?range=2w` draws two weeks of it. A link
  to one of the old cards by its anchor (`#p-roadmap-waiting`) lands on what took its part; Needs you and a council's page now
  link to `#p-wrm-waiting`. The project's own timeline is drawn by the server rather than the browser's chart: a row is still
  dragged by its label within its lane, and a long roadmap is drawn for 16 weeks, the rest in its table. A change of the
  settings that only narrows what the flow may do (a lower mode or limit, a box unticked) applies at once with its Undo; one
  that widens it still waits for a Confirm. The snapshot's label trigger rows only gain the project their `run.roadmapDrive`
  names. Rolling the console back brings the old tab back.
- **One roadmap item's own page**, `/projects/<id>/roadmap/<item>` ([One item's page](roadmaps.md#one-items-page)), and every
  item on the Roadmap tab's lanes and in its timeline's table links to it. It reads what the tab reads, the roadmap's log whole
  (its newest 50 rows, where the tab reads 10), the item's work record and what the last portfolio snapshot measured of the
  project's items (`alloc:snapshot`, which Budget split reads). Its item cost shows once a worker of 5.8.0, the release that
  keeps that snapshot (#1318), has run a portfolio job; before that it says no snapshot has measured it. Rolling the console
  back takes the page away, and its address then answers as no page.
- **A roadmap update's own page**, `/projects/<id>/roadmap/update` ([an update's own page](roadmaps.md#an-updates-own-page)):
  each change with its reason and result, what the flow read, the checks and every state a roadmap can be in. Last update on
  the Roadmap tab opens it, where it opened the update's run before. It reads what the roadmap's store and the run history
  already keep. Rolling the console back takes the page away, and Last update opens the run again.
- **Projects > Timeline** ([Projects, Timeline](roadmaps.md#the-timeline)) is a page of the one layout at the address it
  had: every project's roadmap drawn by the server in the marks a project's own timeline has, each central list's band under
  them and Done (14 days) at the foot, then the path to a goal (a tile until #1363), what needs you with what each item holds up
  and Decide, and what is blocked and for how long. The browser's chart no longer draws it, so nothing loads the timeline
  library on a roadmap page; the run timeline still does. It takes `?project=`, `?only=stuck` and `?range=2w`, and the old
  address with no query opens as before; an anchor to its old card (`#p-projects-timeline`) lands on the chart. An operator's
  page reads the titles pi-dispatch keeps of the items on every roadmap, as a project's tab reads its own. Rolling the console
  back brings the old chart back.
- **Projects > Lists** ([central lists](roadmaps.md#central-lists)) is one page at the address it had: the chosen list's board,
  its four lanes side by side with each item's Move behind a round button, over a table of every list, beside what changed
  and who may move its items. A link to one of the old cards by its anchor (`#p-list-lanes`) lands on what took its part. The
  tab now reads every list's lanes for its table (as the Timeline does). Rolling the console back brings the old tab back.
- **A project's roadmap and item cost in the portfolio snapshot** (issue #1318): a portfolio job's snapshot
  (`/job/portfolio.json`) gives each project two more blocks, `roadmap` (its Now, Next and Later, what waits, what is blocked,
  its open pull requests and what was done in 14 days) and `itemCost` (what a finished item cost and how many days it took,
  median and 80th percentile, over 90 days), each null with a word beside it saying why
  ([what the snapshot holds](portfolio-manager.md#what-the-snapshot-holds)). Its `version` stays 1, and a flow that does not
  know the blocks reads the rest as before. Budget split shows each project's Now and Next and an item's cost beside its row, as
  the last snapshot gave them ([Spend views](insights.md)). This one is the worker's too
  ([the rows](#a-projects-roadmap-and-item-cost-in-the-portfolio-snapshot-1318)), in any order.

**Locks, receipts and the meter.**

- **One lock chosen by repository** (issue #1394). Upgrade workers, receivers, pollers and consoles before adding
  [`run.repositoryLock`](locks.md#choose-one-lock-by-repository) ([the rows](#one-lock-chosen-by-repository-1394)).
- **Optional receipt events** (pull request #1527). Update consumers of the
  [lifecycle feed](lifecycle-feed.md#compare-scheduling-receipts) before setting `PI_LIFECYCLE_RECEIPTS=1` on a worker. The
  setting is off by default ([the rows](#receipt-events-in-the-lifecycle-feed)).
- **A child's last ledger write is not missed** (issue #1450). Only the job image's private, short-lived child ledgers change:
  each atomic write now leads with a fixed-width increasing `revision`, so inode reuse within one filesystem clock tick cannot
  hide the latest spend ([the rows](#a-childs-last-ledger-write-is-not-missed-1450)). Upgrade the job image to get the fix; an
  older image still has the metadata-only cache.

**Costs and connections.**

- **The Google AI Ultra connection card** (issue #1397). Update the console and the connection's owning worker in either
  order. The worker adds the client kind, terms acceptance and
  [estimated weekly sign-in end](subscription-auth.md#the-weekly-sign-in) to its 90-second subscription status. An older
  console ignores them. A new console shows missing facts as not published, without guessing from a refresh. No migration, new
  sign-in, job image or rollback step is needed for the card. The policy and credential store are unchanged; the status has no
  writer version and a missing field alone cannot identify an older release for doctor.
- **Google AI Ultra's monthly allowance** (pull request #1536). The runner reads the exact monthly lead sentence of a Google
  Interactions 429 or its stream error, so a monthly refusal that comes with a short retry hint holds the subscription, where
  it was taken for a short per-model rate limit and later jobs picked the same spent plan; the worker then waits for a known
  reset, or lets one job try again after six hours. Ship the job image to get it.
- **A mixed model pool's costs** (issue #1457). A random-pool job not drawn yet names its pool and each billing kind's bound on
  Confirm and New task rather than a single "up to $X", and a drawn job keeps and names its model and plan or key; Spend and
  Home never add paid dollars and plan use together. The work record keeps each run's drawn model for it
  ([the row](#a-runs-model-on-the-work-record-1457)).

**Fixes.** Needs you tells a task from its requests, shows the pull request under review and its linked task, says who acts
next and what answering does, and shows an operator the whole question before the Confirm (pull request #1527). A worker waits
for its own attempt of a job that a queue stall marked, before it publishes the failure, and a running job stays stoppable when
a second pickup displaced its handle; failed entries already there are left as they are. Needs you keeps the latest retry alone
for one piece of work, sets it aside while a new run is in line or running, says when the automation or its follow-up is off,
and links a run with no record to Fleet (pull request #1537). A To do's report or hold reads the record again at its Confirm,
so a second report in line is refused with who reported first (issue #1490). And `docs/reasons.md` says why a job whose test
command calls a model through pi stops as `model-not-allowed` (issue #1505). None of these changes what is stored.

## 5.7.8: a draft is never ready to merge, and a receipt whose post failed is tried again

5.7.8 ships everything since 5.7.7: issue #1520 (pull request #1521), issue #1522 (pull request #1523) and the first part
of issue #1422 (pull request #1506). A pull request
that is still a draft is no longer counted or drawn under Ready to merge, whatever its checks and reviews say, and the
GitLab and Azure DevOps reads of a pull request now say whether it is a draft, as GitHub's and Forgejo's did. And a label
job's receipt ([completion receipts](github.md#completion-receipts-for-polled-label-jobs)) whose post failed, for
example while the forge or the network was down for a few minutes, is tried again after 1, 5 and 15 minutes by the
worker that ended the job, as long as the job still ended that way. And `pi-dispatch doctor` says how much space is free on
the disk behind the jobs, sandbox, logs and artifacts folders, and warns under 15% ([sizing](sizing.md)); it deletes nothing
and holds no job back. pi stays at 1.10.0. Nothing stored changes, and no
file or job version moves.

- **What you will see:** a draft moves from Ready to merge to In review on the console. In the worker's log, three new
  lines may appear: `receipt_posted` when a later try landed, `receipt_post_failed` for a try that did not, and
  `receipt_lost` when the worker gave up, stopped, or found the job had been run again. A tool that reads the receipts
  may meet the same receipt twice when a post that seemed to fail had landed; the newest receipt for a job is its end,
  so a second copy says the same thing. One case reads wrong: a job run again and then removed from the queue within
  those twenty minutes can get its first end's receipt after the retry's own.
- **The usual order:** the job image, then every worker and every console together, then every receiver and the poller
  (their dependency range moves to `^5.7.8`), and the sandbox gateway if you run one. The job image changes in its
  version alone, so images you derived from 5.7.7's keep working until you rebuild them.
- **In a mixed fleet**, a receipt posted by an older worker is still posted once, and an older console still draws a
  green, approved draft under Ready to merge. The other way round, a newer console beside an older worker keeps a
  GitLab or Azure DevOps pull request that was a draft when first found, and was marked ready since, in In review until
  an upgraded worker looks at it again (within 30 minutes). Right after a full upgrade the same holds for one look.
- **To go back to 5.7.7**, nothing needs undoing.

## 5.7.7: an issue says when a job is working on it

5.7.7 ships everything since 5.7.6: issue #1508 (pull requests #1509 to #1513) and issue #1514 (pull requests #1515 and
#1516). While
a job of an issue runs, the issue carries the label `pi-working` (a tag on an Azure DevOps work item): the worker puts it
on as the job's container starts and takes it off when the run ends, unless another job of the same issue still runs
([which issues a job is working on](triggers.md#which-issues-a-job-is-working-on)). And a task whose job started after
its issue or pull request closed, such as a test deploy started on a merged pull request, no longer says that it closed
while pi works, nor offers to cancel it for that reason; a retry, a recovery or an answer of a run that was working when
its item closed still does. pi stays at 1.10.0. Nothing stored changes, and no file or job version moves.

- **What you will see:** a new label on your issues while jobs run. GitHub and GitLab make it the first time it is used,
  and on Forgejo the worker makes it in each repository, as it does `pi-awaiting-input`. It needs no permission beyond
  the write access to issues the status comments use. There is no setting to turn it off. If a tool of yours acts on a
  new label on an issue, have it leave `pi-working` alone.
- **The usual order:** the job image, then every worker and every console together, then every receiver and the poller
  (their dependency range moves to `^5.7.7`), and the sandbox gateway if you run one. The worker puts the label on and
  the console reads the close time; the job image changes in its version alone, so images you derived from 5.7.6's keep
  working until you rebuild them.
- **In a mixed fleet**, a job an older worker runs puts no label on and takes none off, so an issue may keep the label
  after such a job ends while a newer worker's job of it was running too. The next job of that issue to end on an
  upgraded worker takes it off.
- **To go back to 5.7.6**, take the label off any issue that still has it once the older release runs: that release
  never takes it off.

## 5.7.6: a console answer is taken at once

5.7.6 ships everything since 5.7.5, which is one fix (issue #1501, pull request #1502). A console answer to a question, and
the report of a To do, is now taken before the gates that judge a run: it starts no container, so no pause window, slot,
lock, model check or host limit holds it (a report still waits while another job of its item runs), and the run it starts
meets them all ([answering in the console](questions.md#answering-in-the-console-and-the-terminal)). Through 5.7.5, a
deployment whose default model (`PI_PROVIDER`) is on a subscription refused every console answer as
`auth-route-unbounded` before it was recorded, so the question came back. Also in 5.7.6, the queue add of the run an
answer starts is retried when Valkey does not answer, and a refused report says nothing more on its item. pi stays at
1.10.0. Nothing stored changes, and no file or job version moves.

- **The usual order:** the job image, then every worker and every console together, then every receiver and the poller
  (their dependency range moves to `^5.7.6`), and the sandbox gateway if you run one. Only the worker behaves differently:
  the job image changes in its version alone, so images you derived from 5.7.5's keep working until you rebuild them.
- **In a mixed fleet**, a worker of 5.7.5 or earlier that picks up a console answer still judges it as a run. Upgrade every
  worker before you answer a question that one refused; the question is still open, so answer it again then.
- **To go back to 5.7.5**, nothing has to be undone.

## 5.7.5: an always-on automation's question reads as a job's, and Home shows what ran

5.7.5 ships everything since 5.7.4: issue #1495 (pull requests #1496 and #1497) and issue #1476 (pull request #1498). pi
stays at 1.10.0. The job image, the receiver, the gateway and the service files change in their version alone.

A resident's `question` block may carry `request`, the request fields a job's question carries (In short,
priority, what it blocks, what each choice does, pi's suggestion, details and links), and the console draws them as it
draws a job's ([its questions](residents.md#its-questions)). Quoted question words keep their line breaks, an always-on
automation's question is whole on its task's page, and a page in two columns stands in one while the chat is open beside
it, until the window is 1,700 px wide. Home draws What ran, and what is next under Where the work is: the run timeline as
one row per project over the last 3 hours, `?window=1h` or `?window=24h` for another window
([Home](console.md#home)).

- **The usual order:** the job image, then every worker and every console together, then every receiver and the poller
  (their dependency range moves to `^5.7.5`), and the sandbox gateway if you run one.

- **Stored:** a resident's question record keeps `request` as a job's does, with the block's digest as the ask that wrote
  it, and its public view gains the priority and counts. No version moves: an older reader skips the field.
- **Mixed versions:** a worker of an earlier release refuses a page whose question block has `request` (`page-invalid`)
  and keeps the last good page, and a console of an earlier release, which reads the stored page again, refuses it too:
  the resident's page then draws its head and none of its blocks or questions, while Home and Needs you still list the
  questions from the question store, so their Answer opens a page that does not show them. Upgrade every worker and every
  console before a resident writes one.
  A block without `request` is digested as before, so the upgrade asks no open question again.
- **To go back to 5.7.4**, take `request` off the resident's page first, then roll the workers and consoles back; its
  records keep the field until their blocks change, and an earlier console does not draw it. Home's `?window=` is new, so
  an earlier console refuses an address that carries it.

## 5.7.4: a macOS restart that leaves the worker running

5.7.4 ships everything since 5.7.3, which is one fix (issue #1491). On macOS `pi-dispatch service stop` now waits until the
process it signalled is gone, at most 45 seconds, as systemd's stop does, so `service restart`, with or without `--drain`, and
for `--receiver` and `--console` too, starts the unit again instead of leaving it stopped. From 5.7.1 to 5.7.3 the start
came while the worker still drained, launchd took it as done, and the worker's clean exit was left stopped
([the service page](service.md)). pi stays at 1.10.0. Nothing stored changes, and no file or job version moves.

- **The usual order:** the job image, then every worker and every console together, then every receiver and the poller
  (their dependency range moves to `^5.7.4`), and the sandbox gateway if you run one. Only the service commands behave
  differently: the job image changes in its version alone, so images you derived from 5.7.3's keep working until you
  rebuild them.
- **On macOS, the upgrade's own restart** runs the CLI you just installed, so 5.7.4's `service restart` waits for the
  worker of 5.7.3 to stop and then starts the new one. A restart made with 5.7.3's CLI before that can still leave a unit
  stopped: step 14 of [Before you start](#before-you-start) says how to see it and start it.
- **To go back to 5.7.3**, nothing has to be undone.

## 5.7.3: To do, automations you can name and switch off, and runs without a limit

5.7.3 ships everything since 5.7.2. An agent can ask for a To do, something only a person can do outside pi-dispatch,
and a person ticks its steps, says it is ordered until a day and reports it in the console or with `pi-dispatch chat`
([a To do](questions.md#a-to-do), issue #1470). An automation can have a name and be switched off without deleting it
([a name, and switching one off](triggers.md#a-name-and-switching-one-off), issue #1359). An automation may say that its runs
have no turn limit, and no dollar cap of its own ([no limit](triggers.md#no-limit), issue #1456). Check an event says what a
job would meet before it starts, and with `pi-dispatch triggers check` which automations can never start one (issue #1325).
The lists of tasks, requests, runs, jobs, projects and triggers mark a row the same way, and every page gives times as
"14m ago" (issue #1325). pi stays at 1.10.0.

**No file moves by itself:** only when a person switches an automation off or writes `"none"` for a limit. Two kinds of record
are version 3 without a person doing anything: a To do, which an agent may ask for wherever a trigger lets it ask questions,
and a question whose answer came back because the run it started never did. Upgrade everything first, then use what is new.

- **Before you upgrade,** run `pi-dispatch triggers check` with the new release on your triggers file. It refuses a near miss of
  `off` on an entry, such as `disabled` or `paused`: earlier releases passed over such a key and started the trigger all the
  same. A `name` you wrote yourself is read now, and refused where it is longer than 60 characters or on more than one line.
- **The order:** the job image, then every worker and every console together, then every receiver and the poller (their
  dependency range moves to `^5.7.3`), and the sandbox gateway if you run one. A receiver or poller that stays behind keeps
  starting an automation you switch off, so the console refuses the switch while one is older, and names it.
- **Images of your own:** rebuild them on 5.7.3's to let their jobs ask for a To do. Others keep working.
- **An answer to an open question now runs under its automation's limits of today,** where it ran under those of the day it
  was asked. Where the automation that asked was deleted, its question is withdrawn, unless the only other one with the same
  label or phrase and the same skill now stands on its row: that one answers, with its own cap and secrets.
- **A run started by another run keeps that run's number of turns now,** where it had the deployment's.
- **To go back to 5.7.2,** follow [one order](#going-back-from-this-release-in-one-order) where an agent asked for a To do, an automation
  is off or a limit says `"none"`. Otherwise stop every worker and run [the lines under A To do](#a-to-do-1470): they remove questions whose answer came back,
  and print nothing where there are none.

## 5.7.2: Home shows what an always-on automation asks, and sample names throughout

5.7.2 ships everything since 5.7.1. Home's Needs you shows the question an always-on automation asked on its page in its
own words, as the board and the Needs you page already do (issue #1462): Home reads the words of the rows it shows and no
others, at most five at a time, and a viewer, an agent and a viewer's chat still see none of them. The examples in the
documentation, the specs, the tests and the design cards use the repository's sample names throughout. pi stays at
1.10.0. Nothing stored changes, and no file or job version moves.

- **The usual order:** the job image, then every worker and every console together, then every receiver and the poller
  (their dependency range moves to `^5.7.2`), and the sandbox gateway if you run one. Only the console behaves differently:
  the worker changes in comments alone and the job image only in its version, so images you derived from 5.7.1's keep
  working until you rebuild them.
- **On macOS, a worker of 5.7.0 or before** still has to be stopped by hand for the upgrade (step 12 of
  [Before you start](#before-you-start)). A 5.7.1 worker stops cleanly.
- **To go back to 5.7.1**, nothing has to be undone.

## 5.7.1: a task on a folder, a worker that stops cleanly, and Needs you counting what waits

5.7.1 ships everything since 5.7.0. A project whose members are folders can have tasks: pi works on a copy of the
folder and a person applies what it changed ([a task with no forge](work.md#a-task-with-no-forge)). The worker stops
cleanly again: it stops the containers of its jobs, says so in its log and exits 0 (issue #1465). The receiver, the
poller, the console and the sandbox gateway, which never failed this way, keep the same guard. Needs you counts an
always-on automation's question on the issue or pull request it names, in the strip and on the board, and lists every
question by how long it has been open, however often it was asked again (issue #1461). A viewer and an agent's token
now see which item such a question is on, as the lanes count it; never its words. pi stays at 1.10.0. Job data moves to
version 25 for a task on a folder; no file's version moves.

- **On macOS, stop a 5.7.0 worker by hand for this upgrade.** A worker of 5.7.0 or before that has opened its
  credential store (a job on a subscription connection, a credential's renewal, or a plan's usage read) dies at the start
  of its stop, and launchd starts it again at once, so `service stop`, `backup` and `restart --drain` find it still
  running ([what to do](service.md#control-the-worker)). Its death also cuts short the stop of a running job's container,
  so first run `pi-dispatch pause` and wait until `pi-dispatch status` shows no active job. Then
  `launchctl bootout gui/$UID/com.pi-dispatch.worker`, back up and install, and in place of the worker's restart in
  [the order](#the-order) start it with
  `launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.pi-dispatch.worker.plist`, then `pi-dispatch resume`. The
  console's Upgrade on a host's page needs none of this: it restarts the worker without a signal.
- **The job image first, then every worker and every console together.** The image keeps four more kinds of files out
  of a draft by their name ([the row](#a-task-with-no-forge-1358)). Rebuild the images you derived from ours, a display
  image among them: its wrapper's stop has the fix too.
- **Every receiver and poller** in the same `npm install` (their dependency range moves to `^5.7.1`), and the sandbox
  gateway if you run one: their stops have the same fix.
- **Tasks on folders start only on folders you name.** No run starts on a folder that is not under
  `PI_DISPATCH_RUN_ROOTS`, which is empty unless you set it, and at most `PI_DISPATCH_RUN_PER_HOUR` start an hour, 3
  unless you set it. Set both on the worker that has the folder. If you already set them for `dispatch_run`, tasks can
  start on those folders at once, and they share that hour's allowance.
- **Needs you changes nothing that is stored.**
- **To go back to 5.7.0**, apply or drop every task on a folder that waits first, and cancel any still in line: a 5.7.0
  worker applies nothing, puts nothing back and leaves a folder task's job waiting as `newer-release`. It also leaves
  `.folder-changes` under `PI_ARTIFACTS_DIR` alone, so remove it yourself once nothing waits. Then
  [the usual steps](#rolling-back), and on macOS stop the worker by hand again for a backup or a restore.

Each part's stored-state changes and mixed-version notes are in [5.7.1](#571) below.

## 5.7.0: Tasks and a page per task, follow-ups that start paid jobs, New task, and a project's council

5.7.0 ships everything since 5.6.3.

**First, what costs money without being asked: follow-ups are on by default.** After the upgrade up to 3 more paid jobs
may start by themselves for each pull request your jobs open. When such a pull request goes red, or no longer merges
into the default branch, the work goes back to the job that made it. That holds for every label trigger with
`"resume": true`, on GitHub and Forgejo, and for the pull requests of runs that end after the upgrade. Each is a job
like any other, inside its cap and every budget and limit. **A trigger with no `maxCostUsd`, on a deployment with no
`PI_MAX_COST_USD`, has [no dollar cap](follow-ups.md#what-caps-one) on them either: set one first.**

To have none, decide before the first worker moves:

- **For one trigger**, write `"followUp": { "mode": "off" }` in its `run`, or `"shadow"` to record what would be sent
  and start nothing. 5.6.3 loads such a file and ignores the field, so you can write it today. Write it only on a label
  trigger with `"resume": true`: 5.7.0 refuses the file where it stands on any other.
- **For a whole project**, only once every worker and every console runs 5.7.0: turn Follow-ups off in its Settings, or
  write `"followUps": false` on the project and `"version": 3` in projects.json. 5.6.3 refuses such a file.

**Second, pi's draft of a task is on as well, at $0.05 a draft, and it waits for a person.** It spends that only when a
signed-in operator presses **Draft it** in New task and confirms. A draft counts on the project and on the repository it
reads, on their dollars and on their runs a day ([what it costs](costs.md#a-draft-of-a-task)). To have no drafts, set
`PI_TASK_DRAFT_COST_USD=0` for the worker and the console before you upgrade; 5.6.3 does not read it.

Nothing else that is new spends by itself. New task opens an issue for free, and starts the automation you pick after a
Confirm that names the most its run may cost. A council is off until you write one. One repair does: with a `modelRoles`
block in the triggers file, model pool checks, question grouping and a dispatcher's decisions failed before their
container started. They run now, inside the caps they have.

**What moves, in this order.** Pause first ([the order](#the-order)), and resume only when all of it runs 5.7.0.

1. **Check your files with 5.7.0 before a service starts on them**, after the `npm install` and before the first
   restart. `pi-dispatch triggers check` refuses a near miss of `run.followUp` (`followup`, `follow_up`), which 5.6.3
   loaded and dropped. projects.json is refused the same way for a near miss of `followUps` or `council`. A worker does
   not start on either file once it is refused, nor a receiver or a poller on the triggers file. If a `SKILL.md` of
   yours has a `steps:` key of its own in its frontmatter, read
   [what 5.7.0 takes it for](workflows.md#say-what-a-skills-steps-are).
2. **The job image.** A run's declared steps, images in a request, a draft of a task and a council need 5.7.0's, and
   only there does a draft of an answer take no system prompt from the repository. Every other job runs on an older
   image as it did. Rebuild the images you derived from ours.
3. **Every worker.**
4. **Every receiver and poller**, in the same `npm install` (their dependency range moves to `^5.7.0`), and before you
   resume. From 5.7.0 on a job whose issue closed while it waited is dropped. A new request often joins such a job, and
   an older receiver does not leave word of that, so the request would be dropped with it and nobody told
   ([the row](#a-waiting-job-whose-item-closed-is-dropped-1309)).
5. **Every console and every `/dispatch`, in the same window.** Until every worker runs 5.7.0 the console says "at
   least" beside what needs a person, and Fleet says which machine is behind.
6. **Before you resume**, look at the jobs that are held for an issue or a pull request that is closed, and ask again
   for the ones you still want.

**On GitHub, follow-ups read checks.** The App needs Checks and Commit statuses, read-only. An App made before 5.6.0
does not have them until you add both and accept them on its installation
([App permissions](github.md#app-permissions)). Without them no failed check goes back to a job. A conflict still does.

**A job in a folder on the worker's machine fetches nothing for what it reads.** If such a folder is a partial clone that never
took its `.pi/`, run `git sparse-checkout add .pi` there before you resume: its jobs are refused as
[`local-folder-unreadable-repo`](reasons.md#local-folder-unreadable-repo) until then, and that is free. Every other folder
needs nothing ([the rows](#a-job-in-a-folder-on-the-workers-machine)).

**What gets a newer version, and what 5.6.3 does with it.** A file or a job without the new field keeps the version it
had.

| What | Version | Because of | In 5.6.3 |
|---|---|---|---|
| projects.json | 3 | `"followUps": false` on a project | A worker and a console refuse the file. A running worker keeps its last good copy, and one that restarts does not start |
| projects.json | 4 | a `council` on a project | The same |
| A job | 21 | a follow-up | A worker leaves it waiting as `newer-release` and spends nothing; a worker of 5.7.0 takes it |
| A job | 22 | a council's own job | The same |
| A job | 23 | a run that New task started | The same |
| A job | 24 | a draft of a task | The same |
| A run's kept files | 2 | a run whose request shows an image | A worker and a console refuse the whole list of that run's files, so none of them opens there |
| triggers.json | 20, as before | `run.followUp` and `run.council` ask for no version | Both are ignored |

So turn the first project's follow-ups off, and write the first `council`, only once every worker and every console runs
5.7.0.

**What a council may cost, once you write one.** One council costs at most $0.30 and a project's councils together at
most $3.00 a UTC day, unless you set other amounts. The whole $0.30 is set aside before the first vote, and what it did
not use goes back. It counts against the project's and the deployment's own limits too
([what it costs](council.md#what-it-costs)). The limit of every other job is counted as it was. In 5.7.0 a council
settles nothing: a person still decides every request.

**To go back to 5.6.3**, before [the usual steps](#rolling-back):

1. With 5.7.0 still running, turn follow-ups and every council off. Then let the follow-ups, the councils, the runs that
   New task started and the drafts that are in line end, or cancel them: a 5.6.3 worker leaves them waiting.
2. Take `council` and `followUps` out of every project, and have `"version"` at 2 in projects.json where a project has a
   `roadmap`, else at 1. The console writes that version itself when you take them out there.
3. `run.followUp` and `run.council` may stay in the triggers file, since 5.6.3 ignores them.

Each part's stored-state changes and mixed-version notes are in [5.7.0](#570) below.

## 5.6.3: the console's one shell and Home, work records, a trigger's thinking level, the Google AI Ultra plan, and pi 1.10.0

5.6.3 ships everything since 5.6.2. The triggers file moves to version 20 for a trigger with `run.thinkingLevel`, and job
data to version 20 for a job that carries a thinking level; a file or a job without one keeps its version. No projects
file version moves. A run whose job asked for a level gains `thinking` in its record. pi moves to 1.10.0, so again the
job image, the workers and the consoles go together.

- **Run `pi-dispatch triggers check` with 5.6.3 before you restart on an existing triggers file.** 5.6.3 refuses a near
  miss of `run.thinkingLevel` under `run` (`thinking`, `reasoningEffort`, `effort` and the like), which 5.6.2 loaded and
  dropped, and a worker, receiver or poller does not start on such a file. The check and doctor name the key.
- **Run `pi-dispatch doctor` before you resume.** pi 1.10.0 retires `radius/balanced`: a trigger or a resident that
  names it is refused as an unknown model, and doctor names each. Choose its replacement yourself.
- **The job image, every worker and every console together, then reinstall every receiver and the poller** (their
  dependency range moves to `^5.6.3`).
- **Set a trigger's thinking level only once every worker, receiver and console runs 5.6.3 and its job image is 5.6.3's
  or built on it.** A worker of 5.6.2 holds every job of a triggers file of version 20, and a job image of 5.6.2 refuses
  a job that asks for a level before it spends.
- **Add a Google AI Ultra row to the connections file only once every host and every console runs 5.6.3.** A worker of
  5.6.2 refuses the whole file, and with it every subscription job on that host. Jobs on the plan need the 5.6.3 job
  image or one built on it.
- **Work records need nothing.** A worker of 5.6.2 writes none, so until every host runs 5.6.3 an item lists only the
  runs that ended on upgraded hosts. Back up the new `work:` keys with the rest of Valkey.
- **The console's front page is Home**, and every page sits in the one shell. The overview's machinery moved to System
  (`/system`) and its run timeline to a page of its own (`/timeline`), to which an old address with the timeline's query
  is sent on. The addresses of every other page are as they were.

Each part's stored-state changes and mixed-version notes are in [5.6.3](#563) below.

## 5.6.2: named locks, the deployment managed from the browser, backup and restore, a resident's messages, and pi 1.9.0

5.6.2 ships everything since 5.6.1. The triggers file moves to version 18 for a resident entry with `messages` or
`forgeRead` and to 19 for a trigger with `run.locks`, and job data to version 19 for a job that carries locks; a file or
a job without them keeps its version. No projects file or run record version moves. pi moves to 1.9.0, so this time the
job image, the workers and the consoles go together.

- **Run `pi-dispatch doctor` before you upgrade a worker.** pi 1.9.0 drops 22 models from its catalog: a trigger, a
  resident, `PI_MODEL` or `PI_ALLOWED_MODELS` that names one is refused before its job starts (`model-unknown`), and
  doctor names each. An overlay `mcp.json` server whose `description` is longer than 250 characters is refused too.
- **The job image, every worker and every console together, then reinstall every receiver and the poller** (their
  dependency range moves to `^5.6.2`). Most of what is new is the console asking a host's worker to do something
  (Upgrade, Update pi, Run canary, Back up now and Restore, a host's settings and secrets, a subscription's sign-in, the
  GitHub App, Start now): a worker of 5.6.1 answers such a request `unsupported` or does not read it, and nothing is
  done.
- **Name the first lock, or give a resident `messages` or `forgeRead`, only once every worker, receiver and console runs
  5.6.2.** A worker of an earlier release holds every job of a triggers file of version 18 or 19, and a receiver of an
  earlier release keeps its last good file.
- **Rebuild each resident's image from the 5.6.2 job image** before its entry declares `messages` or `forgeRead`. For
  item reads on GitHub, the jobs' GitHub App needs `Issues: read` and `Pull requests: read`.
- **Do not roll a desk's job image back across pi 1.9.0:** pi-durable's document moved from version 3 to 4, which an
  earlier image refuses.
- **Install the services again for their umask:** `pi-dispatch service install --force`, with `--receiver` or
  `--console` for those units. Doctor names each unit an earlier release installed.
- **Set `PI_BACKUP_DIR`** on a host to offer Back up now there, and back up the new `host-seal.key` and
  `console-seal-pins.json` ([backup.md](backup.md)).

Each part's stored-state changes and mixed-version notes are in [5.6.2](#562) below.

## 5.6.1: central lists, the fleet chat across the console, roadmap boards you edit, and every wait explained

5.6.1 ships everything since 5.6.0. No triggers file, projects file, job data or run record version moves. This time
the job image does not go first: upgrade every worker and every console (together, or the workers first), then move
the jobs and the residents to the 5.6.1 job image, then reinstall every receiver and the poller.

- **Workers and consoles first, the job image with them or after.** The job image's closed list of job tools gains
  `roadmap_move`, `roadmap_pin` and `roadmap_drive` (#1286), and its roadmap tools take a central list. A worker of
  5.6.0 cannot read the record of a run of this image that armed a roadmap tool, and refuses a roadmap edit that names
  a list. Build each resident's image again from it once the workers run 5.6.1.
- **The console and the worker move together.** Central lists, adding and making a roadmap's items (#1294), the fleet
  chat's answer cards and writes (#1292), the explained waits (#1298, #1340) and the project ids the console's own pages
  take (#1285) each need both of this release.
- **Reinstall every receiver after the workers.** Its dependency range moves to `^5.6.1`.
- **Run `pi-dispatch doctor` before you upgrade a worker.** A trigger whose `run.excludeExtensionTools` names
  `roadmap_move`, `roadmap_pin` or `roadmap_drive` is refused when a worker of 5.6.1 loads the triggers file (#1286).
- **A central list gives its projects' jobs the roadmap tools.** A job or a resident of a project that a central list
  names is offered the roadmap tools, and may edit that list, even when the project's own roadmap is off or in advise
  mode. There is no switch to turn this off yet: name a project in a list only where its jobs may edit the list.
- **Making an issue from the Roadmap tab on GitHub needs Issues write** for the repository on the jobs' GitHub App
  (#1294); GitLab and Forgejo use the jobs' token. Azure DevOps has no make yet.
- **The fleet chat answers only on a card you confirm.** In the agent policy `parked-answer` and `question-answer` move
  from `person` to `chat-card`: still refused to every tool and agent token, and sent only by the person, from the card
  (#1292).
- **Back up the central lists.** `roadmap-lists` and `roadmap-list:*` in Valkey are declared by a person and kept
  nowhere else ([backup.md](backup.md)).
- **A used-up subscription is counted under Needs you from when it was first found used up** (#1340). Only a worker of
  5.6.1 publishes that time, so until every worker runs 5.6.1 such a subscription is not shown there.

Each part's stored-state changes and mixed-version notes are in [5.6.1](#561) below.

## 5.6.0: roadmaps per project, merge grants, the console in eight sections, starters and the fleet chat

5.6.0 ships everything since 5.5.2. The triggers file moves to version 17, job data to version 18 and the projects file
to version 2, but only for the new things that need them: a file without them keeps its version. Follow
[the normal order](#the-order): the job image first, then every worker, then every receiver and the poller, then the
console. Write nothing new into the files until every part runs 5.6.0.

- **The files: upgrade every part before you use what is new.** A worker or receiver of 5.5.2 refuses a triggers file
  holding a cron trigger on a repository (#834), a model role with `candidates` (#1193) or a resident entry with
  `console` (#1191), and keeps the triggers it had on a live edit. A worker of 5.5.2 refuses to start on a projects file
  holding a `roadmap` block (#1254), and a console of 5.5.2 cannot read it. A job queued at a newer job data version
  waits on an older worker (`newer-release`) and spends nothing.
- **The job image moves with the worker.** Only this release's image runs a merge grant's review (#834), offers the
  roadmap's tools to jobs and residents (#1254), takes a request's priority, choices and recommendation (#1238), runs
  the model pool check (#1108), says which candidate each model role took (#1233), and charges a cut Anthropic stream
  and a Google rate limit as they really are (#1056, #1069). Build each resident's image again from it.
- **Reinstall every receiver after the workers.** Its dependency range moves to `^5.6.0`.
- **The console moves with the worker.** The bar now has eight sections and many pages have new addresses (#1259); every
  old address answers 308 to its new one, so bookmarks keep working. The fleet chat (#1191), starters (#1193), roadmaps
  (#1254), merge grants (#834) and dispatchers (#1097, #789) each need a console of this release.
- **Merge grants need two settings before they merge.** A grant only records what it would merge until a merge identity
  is set up (`pi-dispatch setup github --merge-identity`, or `FORGEJO_MERGE_TOKEN`), and the jobs' GitHub App needs
  Checks and Commit statuses read, which an App made before 5.6.0 must be given in its settings and accepted on its
  installation ([merge grants](merge-grant.md#setup)).
- **A ChatGPT sign-in refuses the models it does not offer before a job starts** (#1252). Run `pi-dispatch doctor` before
  you upgrade a worker bound to one: it names each such model and where the triggers file names it.
- **Doctor makes one request off the host** on every run: the budget of each OpenRouter key a random pool uses, which
  costs nothing (#1108). A host that cannot reach OpenRouter gets a warning.
- **Back up the new stops and logs.** `merge-gate:stop` and `roadmap-drive:stop` in Valkey (a lost one lets merging or
  drive resume), `PI_LOGS_DIR/roadmaps/`, the `starters/` folder beside `triggers.json`, and a merge identity's key
  ([backup.md](backup.md)).

Each part's stored-state changes and mixed-version notes are in [5.6.0](#560) below.

## 5.5.2: kept pages inside the console and pinned to Overview, failed tool calls with their arguments, and pi 1.8.0

5.5.2 ships everything since 5.5.1. It brings no new triggers file, job data or record version, but pi 1.8.0 drops
models from its catalog and the job image, the worker and the console move together, so read this before you upgrade.
Follow [the normal order](#the-order): the job image first, then every worker, then every receiver and the poller, then
the console.

- **Check the models you name.** pi 1.8.0's catalog drops 97 models, among them `anthropic/claude-sonnet-4-5` and
  Google Vertex's `gemini-2.5-flash`, `gemini-2.5-flash-lite` and `gemini-2.5-pro` (#1204). A trigger, a resident,
  `PI_MODEL` or `PI_ALLOWED_MODELS` that names one is refused before its job starts (`model-unknown`), and
  `pi-dispatch doctor` of 5.5.2 names each. Move it to a model the catalog lists, or define it in the overlay's
  `models.json`. A chat completions image model there with `"api": "openrouter-images"` needs
  `"openrouter-chat-images"`.
- **The job image moves with the worker.** Both run pi 1.8.0 (#1204). Only this release's image notes the skills a run
  used (#1201) and gives a resident `pin_page` and `unpin_page` (#1192): build each resident's image again from it. A
  worker of 5.5.1 admits a job naming a dropped model that the new image then refuses.
- **Reinstall every receiver after the workers.** Its dependency range moves to `^5.5.2`.
- **The console moves with the worker** for a failed tool call drawn with what it asked for and a run's last ten failed
  calls (#1201), and for Overview's Pinned row (#1192). A console of 5.5.1 draws no pins and each tool result on its own.
- **Check `PI_ARTIFACTS_RENDER_HTML` in the deployment's `.env`.** The console now reads it, and the new
  `PI_ARTIFACTS_SCRIPTS`, from there (#1192): a line written there did nothing before. With `PI_ARTIFACTS_SCRIPTS`
  unset, a kept page only changes where it opens.

Each part's stored-state changes and mixed-version notes are in [5.5.2](#552) below.

## 5.5.1: a resident's pages, living page and questions, named choices, and six models

5.5.1 ships everything since 5.5.0. Its number is a patch number, but it brings a new triggers file version (15), a
question record version (2) and new Valkey keys, so read this before you upgrade. Follow [the normal order](#the-order):
the job image first, then every worker, then every receiver and the poller, then the console.

- **The job image moves with the worker.** Only this release's image offers a question's named choices
  (`PI_QUESTION_CHOICE`, #1165) and keeps a resident's `/pages` and `/inbox` folders out of what it reads as
  configuration (#1162, #1166). Build each resident's image again from it before you give its entry `pages`.
- **A subscription job with a role map needs a job image of 5.4.3 or later.** A worker of 5.5.1 refuses one on an
  older image before it spends (`job-image-subscription-roles-unsupported`, #1179). A worker of 5.5.0 let it run
  and stop at its first role child.
- **Reinstall every receiver after the workers.** The receiver reads the triggers file with the worker package's loader,
  so its dependency range moves to `^5.5.1`: only that loader reads a version 15 file.
- **Version 15 waits for the whole fleet.** A resident entry with `pages` (#1162), or with more than four models
  (#1163), stamps the triggers file version 15. Add either only once every worker, receiver and console runs 5.5.1: an
  older worker defers or holds such a file's jobs, an older receiver keeps the rules it had, and an older console defers
  or refuses the file.
- **The console moves with the worker** for a resident's living page, its questions, the calmer Residents pages
  (#1164, #1166, #1167, #1168, #1157, #1158) and the model role edit preview's host checks (#1155). A console of
  5.5.0 does not show a question with named choices or a resident's question (both are question records of version 2).
- **Switch a resident's questions on last** (`"pages": {"questions": true}`), once its worker, the consoles and its
  image all run 5.5.1 (#1166).
- **A viewer no longer reads a resident's purpose** in the console or in `/api/state` (#1176).

Each part's stored-state changes and mixed-version notes are in [5.5.1](#551) below.

## 5.5.0: resident services, skill questions and dated requests

5.5.0 ships everything since 5.4.4, and several of its parts move together. Follow [the normal order](#the-order):
the job image first, then every worker, then every receiver and the poller, then the console and the sandbox gateway.

- **The job image moves with the worker.** Both run pi 1.7.0 (#1119). Only this release's image carries a skill's
  questions (#917), counts a subscription call of unknown cost apart (#1058), sends a Google call under a cost cap
  (#1067) and declares the `resident` capability a resident's image needs (#1136).
- **Reinstall every receiver after the workers.** The receiver imports the worker package's lifecycle feed, so its
  dependency range moves to `^5.5.0`, and it writes the new `lifecycle/` folder of the logs folder. With compose, it
  writes there only with the override [the feed's page](lifecycle-feed.md) shows.
- **New triggers file versions wait for the whole fleet.** A fresh-mode question trigger (`run.awaitInput: true` without
  `run.resume`) stamps the file version 13, and a `residents` block version 14. Add either only once every worker,
  receiver and console runs 5.5.0: an older worker defers or holds such a file's jobs, an older receiver keeps the rules
  it had, and an older console defers or refuses the file.
- **New job data versions.** A dated job (`pi:after:<date>`, #1126) carries job data version 14 and a question's answer
  (#917) version 15. An older worker defers such a job as `newer-release`, so upgrade every worker before a receiver
  or a console of this release writes one.
- **The console and the sandbox gateway move together** for the browser terminal's words (#1039, #1048, #1122, #1123,
  #1128, #1129, #1132, #1133).
- **Residents** (#1136): build each resident's image from the 5.5.0 job image before you add a `residents` block. See
  [Residents](residents.md#upgrading).

Each part's stored-state changes and mixed-version notes are in [5.5.0](#550) below.

## 5.4.0: private endpoints

Issue #918 adds private endpoints: a host and one TCP port on your network that only the jobs of the triggers naming
it may reach through the egress proxy. The proxy gains two read-only folder mounts, `egress-private/` (the rendered
rules and the grant helper they run) and this runtime's `egress-grants/` folder, and its rules gain one `include`.
Follow [the normal order](#the-order), then in each deployment folder:

1. `pi-dispatch init` adds `private-endpoints.json`, `egress-private/` and `egress-grants/` (it never overwrites).
2. `pi-dispatch up` offers the rules refresh and the proxy's replacement as one step, asked once, as it did for the
   model endpoints' include. Replacing the proxy cuts off running jobs, so pause first. On the rootless Podman venue,
   `pi-dispatch service install --force` refreshes the account's rules and the unit together. With compose, use the
   new compose file, then `docker compose ... --profile egress up -d` recreates the proxy.

Until then, the proxy keeps the rules it has and nothing changes for any job; `pi-dispatch egress render` refuses to
write a private endpoint the running proxy cannot carry, and doctor names the step. A job whose trigger names a
private endpoint is refused before it spends (`private-endpoint-proxy-outdated`) until the proxy is replaced.

Before a trigger names one (`run.privateEndpoints`), upgrade every worker, receiver and console to 5.4.0: the field
needs `triggers.json` version 7 and its jobs carry data version 8, which an older service refuses or holds. An older
receiver that read the file at an older version would drop the field, and the worker refuses such a job
(`trigger-skew`) rather than run it without the device.

One more refusal: a name starting `PI_DISPATCH_ENDPOINT_` is now reserved for the worker. A `run.secrets` key with
that prefix refuses the triggers file, a project bundle variable with it refuses its jobs (`secret-name-reserved`),
and `PI_FORWARD_ENV` naming one refuses the boot. Rename any such variable before you upgrade. `up` puts the package's grant
helper back whenever this folder's copy differs, keeping the old one beside it. No existing file is rewritten, and
nothing older is detected: these are new stores.

One new boot refusal: the worker no longer starts while `egress-private/` or a folder in `egress-grants/` lies inside a
cron trigger's `run.folder`, a `PI_DISPATCH_RUN_ROOTS` root, a `run.skillsDir` or `PI_GLOBAL_PI_DIR` (a deployment
folder inside one of them, say), or is a symlink, because a job there could grant itself a private endpoint. Run
`pi-dispatch doctor` before you restart the worker: it names the folder and the path. See
[Private endpoints](egress.md#private-endpoints).

## 5.3.3: trigger merge permission

Issue #908 adds opt-in `run.mayMerge` to reviewed forge-flow triggers. Before adding it, follow
[the normal order](#the-order): image first, every worker, receivers, then every console and `/dispatch`.
The image must declare `mergePolicy`; rebuild derived images too. An enabled job on an older image refuses
before spending, because that image would retain an unconditional prohibition in its system prompt.

The trigger field needs file version 4. Enabled queued jobs carry `mayMerge: true` and a `mayMergePolicy` digest
at job data version 5. Older services refuse the newer file or defer the newer job, rather than silently dropping
the permission. A receiver retaining an older configuration cannot grant permission to a job; the upgraded worker
never promotes an unflagged job from the current file. Finish the upgrade before changing triggers, and rerun a
job refused because its trigger changed. See [the setting and its prerequisites](triggers.md#allowing-a-job-to-land-its-change).

No existing state is rewritten. Files and jobs without the new fields remain valid current shapes, so they are
not `state.older` findings. The per-container `merge-policy.json` selector is an ordinary temporary job input,
covered by the existing job-directory lifecycle, not a new persistent store. The run record gains the refusal
reasons `merge-policy-invalid`, `merge-policy-unavailable`, `merge-policy-changed` and
`job-image-merge-policy-unsupported`; its field shape is unchanged.

Before rolling back, pause and let active enabled jobs finish or cancel them, remove the setting from triggers
using a current writer, and finish or cancel queued, parked and recovering jobs carrying data version 5. Do not
lower a version by hand. A rollback does not undo completed merges or requests already accepted by the forge;
cancel pending automatic landing at the forge when that is intended. Existing unflagged jobs do not need a
migration, and the older behavior remains their default.

## 5.3.2: refused and cancelled jobs

Issue #899 changes the lifetime of a forge job's semantic duplicate window. A terminal policy refusal or an active
cancellation releases its owned window after the worker finishes processing and cleanup. A new event for the same
target and flow can then start a job inside the usual ten minutes. The original retained delivery still resolves to
its original job. A queued or held cancellation already removes its owned window with the job.

Follow [the normal order](#the-order): upgrade every worker, then the receiver/poller, using the release's matching
packages. New workers release windows as jobs end, including jobs an older receiver queued. New receiver/poller
processes repair a completed policy job's window on the next event, including one left by an older worker or a
failed completion cleanup. An old receiver with an old worker can still suppress that event until the window ends;
a mixed fleet therefore needs both upgrades. A cancellation still in progress, a live or deferred job, an ordinary
successful run, and recovery handoffs retain their existing window behavior.

No queued-job, run-record or key-format migration is needed, and no new persistent state is added. The duplicate
window remains ten minutes and delivery retention stays unchanged. Rolling back restores the old window-release
behavior; already released keys are not recreated. Fix the original refusal, wait for cancellation to finish when
applicable, then send a new event ([triggers](triggers.md#when-another-event-starts-a-job)).

## 5.3.1: subscription renewal

Issue #895 removes the recurring authentication wait and premature credential stops for subscription jobs. Move
the job image before the worker, following [the normal order](#the-order), and rebuild derived images. The image
must declare `subscriptionLease` beside `idleWatch` and `credentialRefresh`; the new worker deliberately retains
the earlier full-deadline coverage on an older image. The short-lease path is available on `local` and `podman`.

Regular jobs now default to idle-only time limits: `PI_JOB_STALL_MINUTES` defaults to 0 instead of 240, and there is
still no default `maxMinutes`. A busy tool can keep running without an AI step for as long as needed. Explicit stall
and maximum-time settings remain effective, and Watch jobs keep their 30-minute ceiling. To retain the former stall
behavior, set `PI_JOB_STALL_MINUTES=240`. Credential failures, spend limits and legacy-image fallbacks still apply.

No credential-store, queued-job or defer-record migration is needed. The same host-owned refresh grant stays in its
private store. `pi-dispatch status` gains additive `waitingDetails`, and a remaining authentication hold is logged
as `subscription_auth_hold`. See [subscription renewal](subscription-auth.md#admission-and-renewal),
[job limits](job-limits.md#credentials-that-expire-while-a-job-runs) and [status output](service.md#status-output).

## What each release changed in stored state

Release numbers come from the git tags.

### 5.9.1

#### A picture and a table with a question (#1704)

| Stored state | What changes and how to move it |
|---|---|
| `run:question:*` in Valkey | An always-on automation's question that shows a picture is written at version 8. An earlier worker or console leaves it alone and says that a newer release wrote it. Every other question keeps its version. |
| Question and approval records | A request's private `details[]` may carry `table`, always beside a `body` with the same table as plain lines. No version: an earlier release reads the lines. |
| `page.json` of an always-on automation | NEW version 4, for a picture or a table in a question's `request`. An earlier worker refuses such a page whole (`page-invalid`) and keeps the last good one. |
| Kept files (`PI_ARTIFACTS_DIR`) | NEW `.asks/<question>/`, the pictures of an always-on automation's open questions, laid out as a run's files. An earlier release never reads or removes them. After a rollback you can delete the folder. |
| Job environment | NEW `PI_REQUEST_TABLES`, `1`, wherever `PI_REQUEST_FIELDS` is written. An earlier job image ignores it, and an earlier worker never writes it. |
| Artifacts channel | A request may name `ask`. A machine of an earlier release does not know it, and the console says that it runs an earlier version. |

#### A photo for an always-on automation (#1653)

| Stored state | What changes and how to move it |
|---|---|
| `run:question:*` in Valkey | A To do of an always-on automation that asks for a photo is written at version 9. An earlier worker or console leaves it alone and says that a newer release wrote it. |
| `page.json` of an always-on automation | NEW version 5, for `photo` in a To do's `report`. An earlier worker refuses such a page whole (`page-invalid`) and keeps the last good one. |
| `/inbox` of an always-on automation | NEW beside an answer: its photo, `<number>-<id>.jpg`, `.png` or `.webp`. The answer's `report.photo` is its path. An earlier worker never writes one and leaves one that is there; delete it by hand after a rollback. |

#### Pictures with a new task (#1697)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:pic:<item>`, which pictures a task has, as long as its work record; and `run:question:photo:task-<id>`, each picture, beside a To do's photos and in the same 100 MB. An earlier release never reads them. Delete them and a run is told that its pictures are gone. |
| `tasks:new`, `tasks:drafts` | A new task and a draft with pictures are written at version 2, and one without stays at 1. An earlier release starts neither. A console of one also takes a draft with pictures away as soon as somebody asks it for another draft: what it cost stays counted, and the words are still in the tab. |
| `tasks:folder` | A task on a folder that came with pictures is version 4 for as long as it stands. An earlier worker or console does not show it and starts nothing on it. |
| `roadmap:<project>:plans` | A task of a goal may hold `pictures` until its issue is made. An earlier release leaves such a plan alone. |
| Job data | The first run of a task with pictures, every run of one on a folder and a draft with them are version 37, which an earlier worker holds (`newer-release`). A later run of an issue's task is not: on an earlier worker it runs without the pictures and says nothing of them, so upgrade every worker first. |
| Job image | NEW capability `taskDraftPictures`, which only a draft with pictures looks for. |
| Audit log | NEW row `task-picture`: who added one, its type and its digest, never the picture or the words under it. |

#### About when a task is done (#1699)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:c:<item>`, how long a task is worked on, as long as its work record; `work:took:<mark>`, the last 20 finished tasks of an automation, 180 days after the last one; `work:clock:look`, which machine looks this minute; and `needs:late`, the tasks that take longer than usual. An earlier release reads and writes none of them. |
| `notify:off` in Valkey | May hold `late`. An earlier console does not show that switch, and an earlier worker sends no such message. |
| Run records, `pausedMs` | NEW, how long the run waited in its own sandbox for a person, and absent where it did not. An earlier release ignores it. |

#### A task that is done (#1699)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:mb:<item>`, who merged a task's pull request, as long as its work record. An earlier release never reads it. |
| `work:dm:<item>` | `judged` may hold `proof` and `proofHead`, at the same version. An earlier worker that writes the lines again leaves them out, and an earlier console does not show them. |
| `main:check:<id>` | A merge may hold `worksAt`, when main first worked with it, at the same version. NEW `past`, the word on up to 400 merges that left the list of 40, `pastTo`, the newest merge when that was written, and `forgot`, up to when nothing is known. For a merge that was tested before this release there is no time, and its page keeps the steps. An earlier worker keeps these fields and adds nothing to them, so what it drops is not known. |
| `work:fd:<item>` | A review may hold `bare`, the lines it had no room to name, at the same version. An earlier release ignores it. |
| `work:i:<item>` | `gate` may hold `pr`, the pull request the merge grant decided on, at the same version. An earlier release ignores it. |
| Job image | NEW capability `reviewProof`, not a gate. A worker hands `merge-review.json` version 6 only to an image that has it. An earlier worker hands a new image what it reads itself. |

#### Tasks that look the same (#1698)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:titles:<repository>`, which items have a title kept, 35 days after the last one, and `tasks:same*`, what a page asks a forge for, a minute at most, with what GitHub said is left of its budget, an hour at most. The first starts empty. An earlier release reads neither and writes no title into the list. |
| `tasks:new` | An ask may have the mode `add`, words for an issue that is there, at the same version. An earlier worker or console leaves it alone. An ask of a new task may have `back`, what was tried before, at the same version: an earlier worker makes that task all the same, whose text says it, and keeps nothing for the next time. |
| Valkey keys | NEW `work:back:<item>`, what a task came back from, a year. It starts empty. An earlier release neither reads nor writes it. |
| `tasks:folder` | Unchanged. What a task on a folder came back from is in its text and in `work:back:<item>`. |
| `roadmap:<project>:plans` | A task of a goal may have `use`, the issue that takes its place, `back`, what was tried before, and `unsaid`, at the same version. An earlier release reads no goal that has one, so its page there says that it could not be read. It reads it again once this release is back. |
| Audit log | NEW row `task-add`: who added words, and to which issue, never the words. |

#### A wait's holder and a resident's numbers (#1737, #1761)

| Stored state | What changes and how to move it |
|---|---|
| `wait:key:*` in Valkey | Names the queue before the job's id, only for a job that waits on a machine's own queue. An earlier release beside it does not find that job and takes its place, as it did before. A wait that an earlier release began names no queue. A second request for that item then asks again every 15 seconds, until this release picks the first one up or one of the two goes on. |
| `wait:job:*` in Valkey | NEW `leaseQueue`: the queue the job waits on, empty for the shared one. An earlier release ignores it. |
| `resident:inbox-seq:*` in Valkey | NEW: the highest number of each resident's answers and messages ([backup](backup.md)). The first answer after the upgrade goes on from `inbox.seq` in the residents' folder, which is still written. |
| Rolling back | Nothing to do: an earlier release goes on from the file. |

#### Starts refused by the process limit (#1739)

| Stored state | What changes and how to move it |
|---|---|
| Run records, `resources` | NEW `pidsRefused`, null on a run of an older job image. An earlier worker leaves it out of the records it writes, and an earlier console does not show it. |
| Everything else | Nothing. |

#### Goals with subgoals (#1674)

| Stored state | What changes and how to move it |
|---|---|
| `goals:all`, `goals:items`, `goals:now`, `goals:done`, `goals:events`, `goals:events:*`, `goals:slack:*`, `goals:rev`, `goals:look` in Valkey | NEW ([what each holds](backup.md)). Written by a person's change and by one worker's look. An earlier release reads none of them. A goal carries `v: 1`; one with a higher number is shown by none and changed by none. |
| Roadmap audit | NEW rows for a change to a goal. An earlier release reads none of them. |
| `projects.json` | Nothing, and it is never written: a project's `goal` is read as before. |
| `goals:pi`, `goals:pi:*` and `goals:drafts*` in Valkey | NEW: what pi may do alone, what you did not want, what it saw, and its looks of the last week. An earlier release reads none of them. |
| Job data | A look at the goals (`taskDraft.goals`) is version 31, which an earlier worker holds (`newer-release`) without spending. No other job moves. |
| Settings | NEW `PI_GOALS_LOOK_COST_USD`, $0.40 where it is not set. The worker refuses to start on one it cannot read or over 1.00. |
| Job image | NEW capability `goalsDraft`, which only a look at the goals needs. |
| Tasks written in New task (`tasks:new`) | NEW, optional: `goal`. An earlier worker leaves it out, and the task has no goal until somebody gives it one. |
| Triggers file | Nothing. |
| The roadmap snapshot (`/job/roadmap.json`) | `goal` is the first goal with a day that names the project or a part of it, in the same two fields, and null where there is none. NEW `goalList`, and `goal` on each item. |
| `roadmap:<p>` in Valkey | NEW, only after a person moved an item that has a forecast: `shifts`, the forecasts of the newest 10 moves, for their Undo. An earlier release ignores it and keeps the roadmap as it reads it; the flow's next update writes one without it. |
| `/outbox/roadmap.json` and the roadmap's log | NEW `forGoal` in an update, and `goal` beside a change of the log. A worker of an earlier release refuses an update that holds `forGoal` whole, so a flow writes it only where the snapshot has `goalList`. An earlier console ignores the log's. |


#### The calm Home, Tasks and a task (#1706)

| Stored state | What changes and how to move it |
|---|---|
| `needs:passed` in Valkey | NEW, only after somebody passes a request on: who has it and who gave it, for 90 days after the last pass. An earlier console ignores it. |
| A question's record | NEW, optional: `read`, the files pi says it rests on. An earlier worker offers it to no job, and an earlier console does not show it. |
| Audit log | NEW rows `request-pass`. |

#### A machine with one line, and a password for each (#1762)

| Stored state | What changes and how to move it |
|---|---|
| A fleet that runs already | Nothing to do. Every machine keeps the shared password until you press **Give it its own** in its Settings. |
| `valkey-machines.json` beside the triggers file | NEW, on the machine that has Valkey, once a line was made: which machines have a password of their own, as hashes ([backup](backup.md)). |
| `.env` of a machine | With a password of its own, its `VALKEY_URL` names a user (`redis://machine-...@10.0.0.5:6379`), and `VALKEY_PASSWORD` is that user's. |
| Users in Valkey | NEW: `machine-<8>` for each such machine, and `join-<4>` for an hour while a line waits. pi-dispatch changes no other user. |
| `pi-dispatch:join:*`, `pi-dispatch:joined:*` in Valkey | NEW: what waits for a line, encrypted, and the name that a machine took. |
| `host:*` in Valkey | NEW, optional: `valkeyUser`, which user a machine signs in as. An earlier console ignores it. |
| Host requests | NEW `valkey-own`. A worker of an earlier release refuses it, and the page says to upgrade that machine first. |
| Audit log | NEW rows `host-join-line`, `host-join-drop`, `host-own-password` and `host-key-send`, none with a code, a password or a key. |
| `/fleet/add` | Opens on the one line. The four steps are at `/fleet/add?by=hand`, and an address into one of them goes there, with the machine's name it had. |
| Mixed versions | Upgrade Valkey's own machine first: its worker and its console give the users back after Valkey restarts. |
| Rolling back | Before you put Valkey's own machine back to an earlier release, give each machine the shared password again in its `.env` (no user in `VALKEY_URL`, the shared `VALKEY_PASSWORD`). An earlier release does not know the list, so at Valkey's next restart they would be shut out. Start each worker again after that. The console refuses to put that machine back until then. For a machine that went back itself, take its own password off on its Settings first. |

#### Setting up is a subscription and a talk (#1762)

| Stored state | What changes and how to move it |
|---|---|
| A deployment that runs already | Nothing to do. `/setup` is the list of steps, and Home says nothing about setting up. |
| `setup-ready.json`, `setup-listen.json` beside the `.env` | NEW, written after the yes of `up --console` in a new deployment. A console starts the worker, the proxy and the job image by itself only where the first one is there. An earlier release reads neither. |
| `setup-talk.json`, `setup-talk-undo.json` beside the `.env` | NEW: the answers of the talk, and the files as they were before it set anything up ([backup](backup.md)). An earlier release reads neither. |
| `.env` | `up --console` in a new deployment, or else a first sign-in from the console, adds `PI_AUTH_CONNECTIONS_FILE` and `PI_GLOBAL_PI_DIR` where they are missing, and connecting GitHub without a webhook adds `POLL_WITH_RECEIVER=1` ([polling](polling.md)). Set it up in the talk also writes `POLL_REPOS`, the repositories picked there, where pi asks GitHub for news itself and that list is empty. |
| Starters | NEW parts: `sort` of the development team, which sorts new issues each morning, and docs nightly for a repository. An installed starter does not change by itself. On Azure DevOps a starter's label and comment rules now name the repository they work in, as the triggers file asks: before, one could not be applied there. |
| Services on a Mac | A service finds Docker and Podman where their installers put them, also when launchd's `PATH` does not name that folder. It comes last, so a `PATH` of your own still decides. |
| `/setup` addresses | An address into the old page opens the list, and the old steps on Home open the talk. |
| `up --console` | Its list names the worker too, and the page opens before the job image is there. |
| Rolling back | Nothing to do. An earlier console shows the old list. A talk that is halfway stands still. |

#### Signing in again before it ends (#1756)

| Stored state | What changes and how to move it |
|---|---|
| A login's file in `PI_AUTH_STORE_DIR` | NEW, optional: the day of the sign-in, the one its provider named and a mark of its account, which only this file can compare (`signInKnown`), and since when it is signed out (`outSince`). An earlier release keeps them at a renewal and signs in the way it did, after which they count for nothing until the next sign-in here. |
| A login that is signed in now | Nothing to do. When it ends is not known until its next sign-in, or for ChatGPT until its next renewal (Google's day was kept before). |
| `dispatch:subscription-status:<host>` in Valkey | NEW, optional: `loginEnds` and `outSince`. An earlier console ignores them. Beside a worker of an earlier release this console says that the day is not known, and that signing in logs the login out first. |
| `host:login-now:<host>` in Valkey | NEW: which sign-in a machine runs now, gone with it ([backup](backup.md)). An earlier release reads none of it. |
| `PI_ON_NEEDS_PERSON` | NEW event `sign-in`, with `ends` or `ended`, and a login's id where a job's stands. A script that looks a job up by its first argument has to let this event through. |
| ChatGPT logins | Each machine renews its own once a week, also when no job used it. |
| Job data, triggers file, `projects.json`, settings | Nothing. |
| Rolling back | Nothing to do. |

#### A full Fable limit, and the credit first (#1751)

What pays changes where a login has a credit, a list of next logins or paid extra usage. Look at **When one is full** on Subscriptions after the upgrade.

| What | What changes and how to move it |
|---|---|
| A full Fable week | Stops the Fable models alone. Opus, Sonnet and Haiku on that login go on, where before only `claude-opus-5-5` did. A job with one model or a role, whose allowed models also name a Fable model, still waits for it unless you allowed paid extra usage: it may call each of them. A pool and a fallback list go on with their next model. |
| The order at a start | The credit of the job's own login is now used before the plan of a next login, and each next login's credit before the one after it. Paid extra usage goes last: a job of a login with both a credit and paid extra usage spends the credit first. |
| A credit that is there | Keeps who may use it. One with no `usedBy` in the connections file is for marked automations, as before. |
| A new credit | Is for every automation with a dollar limit of its own, unless you choose Automations I mark. A command or a script that adds one and wants the old way passes `--used-by marked`. |
| `triggers.json`, `run.planCredit: false` | NEW meaning: it turns the credit off for that automation, also one that is for every automation. Before it said the same as nothing. Look for it in a file you wrote by hand. The console never wrote it. |
| A run that goes on | One that began on the plan waits for the plan, also where paid extra usage is on. Before, it could go on on your bill. |
| Pools, fallback lists and roles | A model that could only start on paid extra usage is taken last, after every other model and after the next login. |
| Changing or deleting an automation | Its jobs that are still in line use no credit then, since it may have turned the credit off. They go on with the next login, or wait. |
| Valkey `dispatch:job-logins:<hash>`, `moved.<provider>.part` | NEW: a job that moved to a next login because some of its models were full. An earlier release does not read it, and may put the job back on its own login. |
| Valkey `dispatch:job-logins:<hash>`, `extra` | NEW: which runs started on paid extra usage. A run from before the upgrade has none, so it waits for its plan. |
| Commands | `pi-dispatch auth credit`, `credit-stop`, `credit-count`, `extra`, `extra-stop`, `link` and `unlink` now work. The command line refused them. |
| Published login status, run records, job data, settings | Nothing. |
| Workers and consoles of two releases | Each worker goes by its own order. Update the console with the workers, or its pages say another order than the one that is used. |
| Rolling back | Nothing to do, and an older release ignores `extra`. An automation that turned the credit off uses it again where the credit is for every automation. |

#### Only this login, and groups of logins (#1778)

Nothing changes until you hold a project or an automation to a login. Upgrade every host first.

| Stored state | What changes and how to move it |
|---|---|
| `projects.json` | NEW, optional: `onlyLogins` on a project, at version 9. A file without it keeps its version. |
| `triggers.json` | NEW, optional: `run.onlyLogins`, at version 28, and `loginGroups` at the top, which needs no version. `pi-dispatch triggers check` refuses a near miss, such as `onlyLogin` or `loginGroup`. |
| Job data | `onlyLoginsAsked` on a job of an automation that is held, at version 35, which an earlier worker holds (`newer-release`) without spending. |
| `dispatch:job-logins:*` in Valkey | NEW, optional: `allowed`, the logins the run is held to. The record is then `v` 2, and an earlier worker leaves such a run waiting (`newer-release`). |
| Run records | The reasons [`login-not-allowed`](reasons.md#login-not-allowed) and [`login-group-unknown`](reasons.md#login-group-unknown). |
| Audit log | NEW rows `login-group`. |
| Rolling back | Take each `onlyLogins` out first, and let the jobs of those automations end. The work can then move to a next login again. |

#### The login with the most room (#1778)

Nothing changes until you give a group of logins `prefer` or `hours`. Upgrade every host first.

| Stored state | What changes and how to move it |
|---|---|
| `triggers.json` | NEW, optional: `prefer` and `hours` in a group of `loginGroups`. They need no version of their own: a build that knows groups and not these refuses the file and names the group. |
| `dispatch:job-logins:*` in Valkey | NEW, optional: `prefer`, and `how`, why it is that login. They move no version. An earlier worker reads the record without them. |
| `defer:job:*` in Valkey | NEW, optional: `passed`, the other logins a waiting job could not start on. |
| Run records | NEW, optional: `how` in a row of `logins`. An earlier console leaves it out. |
| Rolling back | Take `prefer` and `hours` out of the groups first. |

#### New task and a goal's tasks (#1707)

| Stored state | What changes and how to move it |
|---|---|
| `projects:plan-drafts*` in Valkey | NEW: the tasks pi drafted for a goal, for a day ([what it holds](backup.md)). An earlier release reads none of it. |
| Job data | A draft of a goal's tasks (`taskDraft.plan`) is version 32, which an earlier worker holds (`newer-release`) without spending. No other job moves. |
| Job image | NEW capability `planDraft`, which only that draft needs. |
| A plan (`roadmap:<p>:plans`) | NEW, optional: `aim`, the goal its tasks are for, or `helps`, the goal it helps. An earlier release reads the plan and leaves them out, so it takes the plan for a goal of its own. Once the worker is on this release the tasks are for the right goal again; what the earlier one kept as a goal stays on Goals, with the tasks that were finished meanwhile, for you to end. |
| Audit log | NEW rows `plan-draft` and `plan-draft-stop`. |
| Job data, triggers file, `projects.json`, settings | Nothing. |
| Rolling back | Nothing to do. Bookmarks of `/parked?pick=` and `/tasks?goal=` open the page without the request or the filter. |

#### Calmer project pages (#1708)

| Stored state | What changes and how to move it |
|---|---|
| `skills:*` in Valkey | NEW, optional: `what` beside a skill, the first sentence of its description. An earlier console ignores it, and beside an earlier worker the page shows the name alone. Kept 30 minutes. |
| `projects.json` | Nothing in the file. `new` is a page of the console now, so the Overview of a project with that id is at `/projects/new/overview`. No new project can take the id. |
| Rolling back | Nothing to do. |

#### 400 open items a project (#1688)

| Stored state | What changes and how to move it |
|---|---|
| `roadmap:<p>` and `roadmap:<p>:items` in Valkey | Up to 400 items, it was 200. NEW `itemsWhole` on a repository of the last read that was cut by links alone. An earlier release ignores the field and reads the rest; its own next read keeps 200 items again. |
| `/job/roadmap.json` | At most 256 KiB, it was 128. |
| `/outbox/roadmap.json` | At most 128 KiB, it was 64, and at most 400 waits. A worker of an earlier release refuses a larger one whole, so upgrade the worker that keeps the roadmap first. The job image does not matter to this. |

#### Shared model pools (#1683)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | NEW block `modelPools`, which needs no version. NEW version 27, only where `run.modelSelection`, `run.review` or `run.mergeGrant.review` names a pool. An earlier release refuses such a file whole, so a receiver keeps the file it had and a worker does not start on it. Every other file stays byte for byte what it was. |
| Job data | A job that names a pool is version 30, which an earlier worker holds (`newer-release`) without spending. No other job moves. |
| `dispatch:model-selection:v1:*` in Valkey | Two new fields on the draw of a job that names a pool: `pool` and `weights`. Its version stays 1, since only a worker that reads such a job reads its draw. |
| Run records | `modelSelection` of such a run gains `pool`, and `weights` where the pool has them. An earlier release shows the models without the name. |
| Reviews | A review without a pool keeps its identity, so no head is reviewed a second time. A review whose automation draws from a pool was refused as `model-selection-state-unavailable` before this release (#1687), and runs from now on, also one that is already in line. |
| Job image, `projects.json`, settings | Nothing. |
| Rolling back | Give every automation and review that names a pool one model or a pool of its own first, and let the jobs in line that name one finish or remove them. The console then writes the file at the version it needs. By hand, set `version` back too. An earlier release reads past a `modelPools` block that nothing names. |

### 5.9.0

#### Questions of a task on a folder, and photos (#1474, #1475)

| Stored state | What changes and how to move it |
|---|---|
| `tasks:folder` in Valkey | A task whose sandbox may wait (`pauseHours`), or that has a `question`, is written at version 3. An earlier worker or console reads no task there and leaves it alone; its page there says that there is no such task. Every other task keeps its version. |
| `run:question:q:*` | Version 5, only for a question of a task on a folder and for a To do that asks for a photo. The first has `kind: "local"`, and with its answer `by` and `base`; a returned one keeps what was `said`. An earlier worker or console changes no such record and shows none. |
| `run:question:photo:<id>`, `run:question:photos` | NEW. A photo with its size, type and digest, for as long as its question's record, or an hour where it was never reported; and the count of what all take. |
| `run:question:pause:*` | The same. A folder's task uses it as a forge's does. |
| Job image | NEW capability `folderQuestions`. Without it a run on a folder's task asks nothing, as before. |
| Triggers file, job data, `projects.json`, settings | No version moves. |
| Audit log | NEW row `todo-photo`: who added one, its type and its digest, never the picture. An answer to a folder's task is a `question-answer` or `todo-report` row as any other. |
| Rolling back | While this release runs, answer or withdraw the questions of folder tasks and the To dos that ask for a photo, and apply or drop the tasks that are still open: an earlier release shows none of them. Then stop the workers and **delete what is left of the version 5 records with the delete under [5.7.3](#573)**, with 5 in place of 3, and the photos with it. Left there, an open one holds its key for good, and a run that asks under it is paid for and ends with `question-state-unavailable`. |

#### A goal with a day, and two more things a roadmap may do alone (#1363)

| Stored state | What changes and how to move it |
|---|---|
| `projects.json` | Version 5, only for a file where a project has the new `goal` (`{ name, date }`) or whose `roadmap.alone` holds `into-now` with `out-of-now`, or `drop`. Every other file keeps the version it has. `alone` left out still means the first three. |
| `roadmap:<p>` in Valkey | New field `noted`, true once the roadmap was written with who put each item in Now. A roadmap from before has none until its next write. |
| `roadmap:<p>:placed` in Valkey | New fields `_id` (the roadmap it was written with) and `_b:<ref>` (who had put an item in Now before it left, for Undo, the newest 200), and the new word `unrecorded` for an item that stood in Now before this was kept. The key is the same. |
| `roadmap:<p>:drive:claims` in Valkey | The key and its shape are the same. A claim now stays after its item leaves Now, and goes when someone moves the item into Now again, or once the item is on no lane any more and who had placed it is forgotten. An earlier worker still drops it as the item leaves. |
| `roadmap:<p>:items` in Valkey | An item may say `linksUnread`, where the forge did not give its links whole. Its goal's slack is then not known. |
| `/job/roadmap.json` | New field `goal`, the project's or null. A flow that does not read it works as before. |
| Triggers file, job data, run records, settings | No version moves. |
| Audit log | Setting, changing or clearing a goal is a `project-edit` row. |
| Rolling back | Clear every goal and turn both switches off in the console first: it then writes the file at the lowest version it needs. By hand, take out `goal` and the three words, and set `version` back to 4 unless a project has `egress` or a council in `decide`. In Valkey nothing is to be undone: an earlier worker ignores the new fields and does not start an item marked `unrecorded` until a person moves it or pins it to Now. |

#### Merge classes, main after a merge, and changes in several repositories (#1315, #1581, #1319, #1569)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | NEW version 25, for top-level `mergeFloor`; `classes`, `together` and a mode for each class on `run.mergeGrant`; the start `after_merge` with `run.main`; and `run.followUp` without `run.resume`. An earlier release refuses such a file whole. A file with none of them stays byte for byte what it was. |
| `projects.json` | NEW version 6, only for a file where a project has the new `optOut`. Every other file keeps the version it has. |
| Job data | A test of main (`mainCheck`) and a follow-up without a session (`followUp.fresh`) are version 29, which an earlier worker holds (`newer-release`). No other job moves. |
| Valkey | NEW keys `main:*` and `workset:*`, and under the merge gate's own the record each class keeps ([backup](backup.md)). A decision may hold the new facts `main` and `set`, a file's `class` and new reason words, which an earlier console shows as the word. |
| Merge grants that merge today | Their mode stands. One counts as from before the bar until its next edit, or its first time back in shadow. |
| Run records | NEW: `followUp.fresh`. No version moves. |
| Job image | NEW capabilities `mainVerdict` and `mergeVerdictPerson`. A test of main on an image without the first is refused before it spends; without the second a review approves or rejects as before. |
| Audit log | NEW rows `main-test`, `main-let-go`, `main-set` and `merge-floor-add`. A project's switch is a `project-edit` row. |
| Rolling back | Take the new fields out first ([how](#how-to-go-back-to-581)). A task that pi opened to fix main stays on the forge. In Valkey nothing is to be undone: an earlier worker reads none of the new keys. **Going back also ends the bar**: an earlier worker merges for every grant that says `merge`. Put a grant back in shadow first where you do not want that. |

#### What works in a project, week by week (#1668)

| Stored state | What changes and how to move it |
|---|---|
| `projects.json` | Version 8, only for a file where a project has the new `progress`. Every other file keeps the version it has. |
| Valkey | NEW keys `progress:*` ([backup](backup.md)). An earlier release reads none of them. |
| `week:p:*` | A week's record gains `progress` where the project has parts. An earlier console ignores it. A week that an earlier worker closed has none, and its parts are not known. |
| Files store | NEW `.weeks/<project>.<Monday>/`, one picture of at most 1 MB for each project and week, kept a year. An earlier worker never sweeps it. |
| Job image | NEW capability `mainParts`, not a gate, and `partsDraft`, a gate for proposed parts alone. |
| Job input | NEW `PI_MAIN_PARTS`, only for a test of main on such an image. |
| Valkey | NEW `projects:part-drafts*`, what pi proposed, for a day. An earlier release reads none of it. |
| Job data | Version 29 for a job that proposes parts, which an earlier worker leaves in the queue. Every other job keeps its version. |
| Triggers file, settings | No version moves. |
| Audit log | NEW kinds of row `part-mark`, `week-photo`, `parts-draft` and `parts-draft-stop`. A part that is added, changed or removed is a `project-edit` row. |
| Rolling back | Take `progress` out of `projects.json` first, and its `version` with it if nothing else needs it. The keys go by themselves, and the pictures can be deleted. |

#### The week, a push for a person, pages of your own, and what a dispatcher starts (#1572, #1326, #1329, #1626, #1268)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | Version 26 for a file with `run.onlyWhenOff`, or a dispatcher with `starts`, `proposes` or `wake.sameFields`. Every other file keeps the version it has. |
| `projects.json` | Version 7 for a project with `taskKinds`, or with `custom-views` in `optOut`. |
| Job data | A label automation that a dispatcher started carries `dispatcherStart`, and is version 29, which an earlier worker holds (`newer-release`). A dispatcher's investigation is a watch job of the phase `start`, which an earlier worker refuses. |
| Job input | `/job/workflow.json` is version 2 where the dispatcher lists starts or may propose. The image needs the capability `dispatcherStarts`. |
| Valkey | NEW keys `week:*`, `needs:*`, `outcome:folders:*`, `outcome:later:*`, `project-views:*:pages`, `project-views:*:file-pages`, `project-views:*:opens`, `dispatcher:start:*`, `dispatcher:propose:*`, `hook:n:*` ([backup](backup.md)). An earlier release reads none of them. |
| `dispatcher:wf:*` | A workflow's record gains `event`, `same` and `children`. One that was open at the upgrade has none until its next event, so its steps can start nothing before that. |
| Run records, work records | `startedBy` may say `dispatcher`, with `dispatcherStart`, and a work record's cause may too. |
| Files | NEW `<PI_LOGS_DIR>/dispatcher-starts/`, one file a month. |
| Environment | NEW `PI_ON_NEEDS_PERSON`, `PI_ON_NEEDS_PERSON_TIMEOUT_MS` and `PI_CUSTOM_VIEWS`. |
| Audit log | New kinds of `write` row, `project-custom-views`, `project-task-kinds`, `learned-later` and `merge-grant-person`, and six of dispatchers: `dispatcher-start-mark`, `dispatcher-start-on`, `dispatcher-start-off`, `dispatcher-starts-stop`, `dispatcher-starts-resume` and `dispatcher-proposal-dismiss`. |
| Rolling back | Press Stop every start and let the jobs it started end. Take the new fields out of both files first, and their `version` with them if nothing else needs it. The keys go by themselves, except the pages people adopted, which an earlier release does not read. |

**Custom views are on, and draw nothing until you turn page scripts on.** A page somebody drew may show as a view of a project, with that
project's numbers: ids, amounts, fixed words and times. A person adopts each one first. It draws only on a console whose machine sets
`PI_ARTIFACTS_RENDER_HTML=1` and `PI_ARTIFACTS_SCRIPTS=1`. If you set both already for kept pages, custom views work after the upgrade.
To keep them out, set `PI_CUSTOM_VIEWS=0` on that machine, or turn **Custom views** off in a project's Settings. Read [what stays
possible](project-views.md#a-page-of-your-own) before you adopt one.

#### Health targets (#1316)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | NEW `watchSources.<name>.health` and, on a label trigger, `run.healthRepair`. Either makes the file version 24, which an earlier release refuses whole. A file with neither stays byte for byte what it was. |
| Valkey | NEW keys `health:*` ([backup](backup.md)): each target's last answer, one mark an interval, and the repair record. They end by themselves after 35 days. |
| `watch:issue:*` | An issue's row gains `health`, the target it is for, only for a health source's rule. While its create has no answer it has `askedAt` and `firstAskedAt`, the times of the last and the first attempt. An earlier release ignores all three. |
| The host's registry row | `caps` gains the names of that worker's probes (`h:<name>`), never a path. An earlier release skips them. |
| Environment | NEW `PI_HEALTH_PROBES`, on a worker's own machine. |
| Audit log | One new kind of `write` row, `health-set`. |
| Rolling back | Take the health sources, the rules on them and `run.healthRepair` out of the triggers file first. Issues they opened stay open. |

#### What a project knows (#1317)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | `standingAnswers[]` gains `sources`, `adopted`, `reviewAfterDays` and `folder`, and a trigger's `run` gains `knowledge` and `proposeNotes`. A resident's entry gains `proposeNotes`. Any of them makes the file version 24, which an earlier release refuses whole. A file with none stays byte for byte what it was. `adoptedAt` is still read. |
| Valkey | NEW keys `knowledge:*` ([backup](backup.md)): each host's last look at the files, the notes that wait (30 days) and the daily check's own marks. NEW `answerer:cited:*`, the ids of the files a draft cites, for as long as the draft. NEW `resident:notes:*`, how many notes a resident proposed today and what became of its last file (40 days). An answer kept for a whole project (`work:sp:*`) gains `run`, the run that asked. One kept before has none and still counts. An earlier release ignores the field, and drops it from every answer of a list it writes. |
| Job input | NEW `/job/knowledge.md` and one sentence that names it, only for a trigger with `run.knowledge`. |
| Job environment | NEW `PI_PROPOSE_NOTES`, `1`, or `only` for a forge job, only for a trigger with `run.proposeNotes`. The name is refused as a binding of `run.secrets`, a secret profile or `PI_FORWARD_ENV`. |
| Job tools | NEW `note_propose`, offered with that flag alone. |
| Residents | NEW `PI_RESIDENT_PROPOSE_NOTES`, `1`, only for an entry with `proposeNotes`. `notes.json` is a reserved name in `/pages`, never kept as a page, and in `/inbox`, where its worker answers. |
| Run records | `knowledge` and `notes`, counts and closed words, only on a run of such a trigger. An earlier release ignores both. |
| Audit log | Three new kinds of `write` row, `knowledge-adopt`, `knowledge-dismiss` and `knowledge-reconfirm`. |
| Job data | UNCHANGED, checked. |
| Rolling back | Take the switches, a resident's `proposeNotes` among them, and the four fields out of `triggers.json` first, and its `version` with them if nothing else needs 24. Notes that wait are lost after 30 days. |

#### A project's own views (#1328)

| Stored state | What changes and how to move it |
|---|---|
| Valkey | NEW keys `project-views:*`, `project-views-lock:*`, `project-views-reading:*`, `project-views-projects` and `resident:views:*` ([backup](backup.md)). `project-views:<project>` holds what people adopted and is kept nowhere else, so back it up. |
| `<PI_LOGS_DIR>/project-views/` | NEW folder: a row before each change to a project's views, with ids, who and when, and none of a view's words. |
| Triggers file | NEW `run.proposeViews`. It makes the file version 24, which an earlier release refuses whole. A file without it stays byte for byte what it was. |
| Job data | A job of such a trigger is stamped version 28, so an earlier worker holds it. Every other job is what it was. |
| Job environment | New `PI_PROPOSE_VIEWS`, `1`, only for such a job. The name is refused as a binding of `run.secrets`, a secret profile or `PI_FORWARD_ENV`. |
| Run records | NEW `viewProposal`, only where a job proposed a view: closed words and ids. |
| An always-on automation's `/pages/views.json` | Read as its views where its entry names a project. A page an automation kept under that name is no longer kept as one: rename it. |
| Audit log | Seven new kinds of `write` row, `project-view-*`. |
| Two releases side by side | A view or a proposal another release wrote and this one cannot read is said to be unreadable on its page, kept as it is and written back unchanged. |
| Rolling back | Take `run.proposeViews` out of the triggers file first. The views stay in Valkey, unread by an earlier release, and are there again after the next upgrade. |

#### The metrics file (#1312)

| Stored state | What changes and how to move it |
|---|---|
| `metrics/pi-dispatch.prom` in the deployment folder | NEW, and only where a metrics timer is on or `pi-dispatch metrics --out` is run. It holds nothing that cannot be made again, so a backup leaves it out and removing it loses nothing. |

#### Delivered work in the portfolio snapshot (#1318)

| Stored state | What changes and how to move it |
|---|---|
| `/job/portfolio.json` | Per project `outcomes30d`, with `outcomes30dWhy` beside a null one, and `fleet.outcomesOmitted` where it was left out for the 64 KiB. The version stays 1: a manager's flow that does not know the key reads the rest as before. Copy the example flow again to have its report name the numbers. |
| `alloc:snapshot` | The same block per project, its version still 1. An older console passes over it; this console says "not in the last snapshot" beside a copy an older worker wrote. |

#### One audit log, and more on a run's page (#1382, #1603)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW: `resident:audit:<machine>` and `resident:audit-hosts` (at most 35 days), `run:messages:<run>` (as long as the run is listed), `run:spent:<run>` (8 days) and `run:step-times:<digest>` (35 days) ([backup](backup.md)). Nothing to move. Each is a copy or a display: a lost one costs words on a page. |
| Valkey `run:inbox:state:<run>` | Two more fields a message: who sent it and when pi read it. An older worker or console leaves them alone. |
| Valkey `run:no-step:<run>`, run records | NEW: since when a run at work has taken no step and what keeps it going, five minutes at a time (#1634). A record's `limits` gains `keptAliveBy`, additive, no version. An older reader leaves both out. |
| Valkey `run:steps:<run>`, run records | `lastTook` beside a run's steps, and `skillSteps.took` in its record: how long each step took. Additive, no version. An older reader leaves them out. |
| Files | UNCHANGED, checked: `PI_LOGS_DIR/residents/audit/` stays the record of what an always-on automation did, and the console's audit chain keeps its rows and its check. |
| Mixed versions | Safe in any order. An older worker writes none of these, and an older job image does not say what a run has spent: the page says so. |

#### A subscription's limit after a job began to work (#1592)

| Stored state | What changes and how to move it |
|---|---|
| Run records | A new reason, [`subscription-limit-after-tools`](reasons.md#subscription-limit-after-tools), for a job that met its subscription's limit after it used its tools. Until now the worker started such a job again from the beginning, up to its last attempt. Additive, no version. A console from before this release shows the word as it is. |
| The failure command (`on_failure`) | Called once with that reason, where it was called with `container-infra-exit` after the last attempt. |
| Private sign-in store (`subscription-auth/<connection>.json`) | A new field, `signIn`, written by each sign-in to a subscription from now on: a random id that a renewal keeps. The file stays version 1, and there is nothing to move: a connection signed in before works on without it. A release from before this one reads such a file, and when it signs in or renews, the id no longer counts. |
| Mixed versions | Each worker decides for the jobs it runs, so an older one still starts such a job again. Do not use an older release's sign-in beside this one on the same host: on a connection with no id that counts, it looks like a renewal. And an older release's renewal looks like a new sign-in here, so a job that met a passing limit after its tools ran may end. No new job image is needed: the runner says already whether a tool ran. |

A trigger with `run.recover` goes on from its checkpoint instead ([a limit while a job runs](subscription-auth.md#a-limit-while-a-job-runs)).

#### A plan's usage that cannot be read just then (#1593)

| Stored state | What changes and how to move it |
|---|---|
| Valkey `defer:job:<id>` | A new reason, `subscription-usage`: the job waits, at no cost, until its plan's usage can be read ([when the usage cannot be read](subscription-auth.md#when-the-usage-cannot-be-read)). Until now such a job used up its attempts within minutes. An older console still shows the job, under "A reason this console does not know". |
| Queued jobs | Two new numbers on a job that waits this way, `subscriptionUsageHeldMs` (how long it waited) and `subscriptionUsageLastMs` (the last question). No version: an older worker ignores them. |
| Run records | A new reason, [`subscription-usage-unread`](reasons.md#subscription-usage-unread), after six hours of waiting. Not for a job that goes on from a checkpoint, which keeps its own deadline. Additive, no version. |
| Mixed versions | An older worker that takes such a job tries it again and fails it, as before. |

#### Four fixes of the worker (#1595, #1600, #1601, #1602)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW: `wait:cleared:<jobId>`, 25 hours, that a job's own [wait](wait-for.md) conditions cleared ([backup](backup.md)). Nothing to move. An older worker neither writes nor reads it. |
| Everything else | UNCHANGED, checked: job data, run records, `triggers.json`, `projects.json` and the questions. |

#### Several logins of one provider (#1605)

Nothing to do. A deployment with one login a provider works as before, and its connections file stays version 1.

To use more than one login, or a plan's included credit, do it in this order. Each step is safe while the next one waits:

1. Upgrade every receiver, worker and console, and the job image. Until the last one is done, change none of the files below.
2. Add the second login on Connections, and sign in. With a name, a plan, a list or a credit, that machine's connections file becomes version 2, which an older release refuses.
3. Choose which work uses it, on a project's Settings or an automation's Edit tab. This writes `logins`, and the file's new version with it.
4. Only if you want it: turn on a list of next logins, or [add an included credit](subscription-auth.md#the-credit-that-comes-with-a-plan)
   and say which automations may use it.

To go back to an older release, undo these in the opposite order first.

| Stored state | What changes and how to move it |
|---|---|
| The connections file (`PI_AUTH_CONNECTIONS_FILE`) | Version 2 allows two optional fields on a login, `name` and `plan` ([several logins](subscription-auth.md#several-logins-of-one-provider)). The file stays version 1 until you give a login one of them, a list or a credit, in the console or by hand. Do that only when every worker and console that reads this file has this release. |
| An older release with a version 2 file | It refuses the whole file as `auth-policy-invalid`. 5.8.1 does this: a worker that is running refuses **every** job it takes, also one on an API key, before it spends, because it can no longer tell which providers have a subscription. It logs `subscription_status_unavailable`, and its connections leave the console after 90 seconds. A worker that starts does not start. `pi-dispatch doctor` fails each provider with "has an unavailable or invalid connection policy", and Connections in the console cannot read the bindings. |
| Rolling back | Take `name` and `plan` out and set `"version": 1` first. Sign-ins and usage stay as they are. |
| Changing the default in `bindings` | A job that runs keeps the login it started with. Until now its access was not renewed after such a change. An older worker still does that. |
| Valkey `dispatch:subscription-status:<host>` | A login's row may carry `name`, `plan` and `sameAccount`. An older console shows none of them. |
| Run records | A new reason, [`auth-connection-missing`](reasons.md#auth-connection-missing). Additive, no version. |

#### Which work runs on which login (#1605)

Nothing to do. Work that names no login runs on the default, where it did before. Upgrade every worker before you use `logins`.

| Stored state | What changes and how to move it |
|---|---|
| `projects.json`, a project's `logins` | Needs `"version": 5`. An older worker or console refuses the file. **A running worker keeps the last one it read, so it runs that project's jobs on the default login.** Upgrade all of them first. |
| `triggers.json`, `run.logins` and a resident's `logins` | Needs `"version": 24`. An older worker holds the file's jobs as it does for every field of 24, and an older receiver does not start. |
| Job data | A job whose automation names a login carries it (`loginsAsked`, version 28). An older worker leaves such a job in line. It does not know a login that only the project chose. A job that such a run chains carries it too, the project's choice with it. `loginsRow` beside it says which automation it was, so that one like it is not taken for it after an edit or a delete. |
| Valkey `dispatch:job-logins:<hash>` | New: which logins each run was started on. Written by the workers, and in a backup of Valkey. A run an older worker started has none, and goes on as before. |
| The second attempt of a job | Stays on the login, or the API key, of the first. Until now it took the default of that moment. On a fleet where one machine has a key and another a default login, a job that began on the key now ends as [`auth-binding-changed`](reasons.md#auth-binding-changed) on the other machine. |
| A job of a random pool | Goes on when you move the default between two attempts. Until now it ended as `auth-binding-changed`. |
| `auth-connections.json`, `next` | New and off: the logins that stand in for each other ([subscriptions](subscription-auth.md#going-on-with-the-next-login)). Needs version 2, which an older worker refuses whole, with every subscription on that host. |
| Host requests | New operations `auth-add`, `auth-edit`, `auth-default`, `auth-next`, `auth-remove`, `auth-extra`, `auth-extra-stop`, `auth-link` and `auth-unlink`. An older worker answers that it does not take them, and the console says so. |
| Audit log | New action names: `host-auth-add`, `host-auth-edit`, `host-auth-default`, `host-auth-next`, `host-auth-remove`, `host-auth-extra`, `host-auth-extra-stop`, `host-auth-link`, `host-auth-unlink` and `login-choose`. |
| The console's pages | New where a provider has a second login, or work names one: **Choose a login** on a project's Settings and on an automation's Edit tab, and which login on Tasks, Jobs, Runs, Spend and Models. With one login each, and no credit, these pages stay as they were, but for Connections. |
| Renaming or retiring a machine | Refused while a login is there, as with one login before. The refusal and the page now name each login, what uses it and what its credit has left ([what to do](multi-host.md#a-machine-that-keeps-a-login)). |
| The console's Connections page | Its Subscription authentication card is now **Subscriptions**, one card for each login: its limits, credit, reserve, paid extra usage, when its sign-in ends, and its buttons. The rest of its facts and the commands are in a fold on it. A link to `#p-subscription-auth` still opens it. |
| Valkey `dispatch:model-cooldown:logins:<hash>` | New: a model's cooldown on a login is kept by that login's id. An API key's keeps its key. An older worker writes and reads the plain key alone, so in a mixed fleet each release can meet a refusal once that the other already met. |
| Valkey `host:h:<name>`, `caps` | Each machine says which logins it keeps, by id. An older worker says none, so no job is sent to it for a login. |
| A login that is signed out | **You will see this with one login too.** A job whose login is signed out, or whose renewal was cut short, waits until a person signs in again, for up to seven days, and then starts by itself. After seven days it ends as [`login-sign-in-expired`](reasons.md#login-sign-in-expired); sign in and run it again. Until now it ended as `auth-reauth-required` or `auth-refresh-uncertain`. A sign-in that ends while the job runs still ends it. Cancel a waiting job you do not want any more. |
| Valkey `defer:job:<id>` | New reasons `login-choice` and `login-signed-out`, the second with `connection` and with `giveUpAt`, when the job ends if nobody signs in. An older console shows its general words for them. `size-never-fits` has `connection` where only that machine has the job's login; an older console still says that another host may take it. |
| Job data `loginMissingSinceMs`, `loginMissingLastMs`, `loginSignInHeldMs`, `loginSignInLastMs` | New: how long workers have looked for a machine with the job's login, and how long the job has waited for a sign-in. Written by the workers. |
| `/api/run`, `/api/spend`, the metrics file | New: `run.logins`, the ids of the logins a run used; `byLogin`, runs for each login; `pidispatch_login_runs`. No name or plan you wrote is in them. |
| Run records | `logins` on a run that used one, and the reasons [`login-automation-changed`](reasons.md#login-automation-changed), [`login-project-unknown`](reasons.md#login-project-unknown), [`login-pin-missing`](reasons.md#login-pin-missing) and [`auth-policy-next-terms`](reasons.md#auth-policy-next-terms). Additive, no version. |
| Rolling back | Take `logins` out of the files and lower their versions first. |

#### The API credit that comes with a plan (#1606)

Nothing to do: it is off until a person sets it up ([subscriptions](subscription-auth.md#the-credit-that-comes-with-a-plan)). Upgrade every
worker and console before you do.

| Stored state | What changes and how to move it |
|---|---|
| `auth-connections.json`, a login's `credit` | New. Needs version 2, which an older worker refuses whole, with every subscription on that host. |
| `.env`, `PI_PLAN_CREDIT_KEY_<NAME>` | New: the key of a login's credit. No job can be given such a variable, by `PI_FORWARD_ENV` or as a secret. |
| `triggers.json`, `run.planCredit` | New and needs no version. An older worker ignores it, and its jobs wait for the plan as they did. A job that an older receiver queued does not say which automation it is of, so a mark does not count for it: update the receiver too. |
| Valkey `dispatch:plan-credit:<hash>` and `plan-credit/` in the private store | New: what was spent of each credit, twice the same. An older worker reads neither. [Backups](backup.md) hold both. |
| Valkey `dispatch:job-logins:<hash>`, `payers` and `ran` | New: which runs were started on the credit, and which of them may have used their tools. |
| Valkey `work:i:<item>`, `creditMicros` | New: what credit paid for the runs on an issue or pull request, beside what was billed. An older console does not show it. |
| Valkey `dispatch:model-selection:v1:<hash>`, checkpoints and parked sessions of a random pool | The class of what pays has a new word, `credit`. An older worker does not know it and refuses that run. It never goes on with an API key or the plan instead. |
| Valkey `dispatch:subscription-status:<host>`, `defer:job:<id>` | New `credit`: how a login's credit stands (`null` where it has none, no field where its machine does not say), why it did not help a job that waits, and `payer` where a run is held to it, with `giveUpAt` where only a person can open it. An older console shows none of them. |
| Run records | New `planCredit`, a new word `plan-credit` for where the key came from, and the reasons [`plan-credit-closed`](reasons.md#plan-credit-closed) and [`plan-credit-after-tools`](reasons.md#plan-credit-after-tools). Additive, no version. Worker and console go together: until the console is updated it shows such a run's money as paid, in Spend, in the project's total and in every limit it draws, says nothing of the credit on Models, and names neither reason. |
| `/api/spend`, the metrics file | New: `byCredit` and `credits`; `pidispatch_credit_settled_usd`, `pidispatch_credit_usd`, `pidispatch_credit_per_merged_pr_usd` and the source `credit` of `pidispatch_evidence_complete`, only where a login has a credit. A dashboard that adds up Paid stays right: this money is not in it, and a run it paid for is in no mean. |
| `portfolio.json` | New where a credit paid for work: `creditItems` and `creditPerMergedMicros`, beside the costs, which leave such work out. Additive, no version ([the portfolio](portfolio-manager.md)). |
| Host requests and audit log | New operations `auth-credit`, `auth-credit-stop` and `auth-credit-count`, in the audit log as `host-auth-credit` and so on. An automation's switch is in it as `plan-credit-use`. |
| The job image | Update it too. The new one says what a provider refused for certain. With an older one, a used-up credit and a wrong key both read as a refusal that may pass: the credit closes for 15 minutes and then longer, up to 6 hours, and the job waits, where the new image closes it until the next cycle or until there is another key. Nothing is spent past the credit with either. An image has to hold a dollar limit (`costCap`), as for every job with `run.maxCostUsd`; one that does not is refused before it starts. |
| Rolling back | Let runs on the credit end first. Run `pi-dispatch auth credit-stop` for each login, and take the keys out of `.env`. A run on the credit that still waits would be started on the plan by an older worker. |

#### Allow and block lists, and refused hosts (#1416)

| Stored state | What changes and how to move it |
|---|---|
| `projects.json` | Version 5 for a file with a project's `egress`; a file without one keeps its version. An older worker or console refuses version 5. |
| `triggers.json` | `run.egress` needs version 24, which is new in this release anyway; a file without it keeps its version. |
| `egress-blocklist.conf` | New in the deployment folder, comments alone, made by `pi-dispatch init`, `up` and `service install`, and never overwritten. `pi-dispatch backup` takes it. |
| `deploy/egress-proxy.conf` and the grant helper | New rules. `up` offers them with the proxy's replacement, and keeps your copy beside them. The includes `egress render` writes ask with the longer queue once they are rendered again. |
| The egress proxy | A second list mounted and a tmpfs of 8 MiB at `/var/log/pi-egress`, so it is recreated once. Nothing of the log is on a disk. |
| `egress-grants/` | A job's file may also name its own hosts. Files are made and removed with their jobs; nothing to move. |
| `egress:refused:*` | New, one hash a day for seven days ([backup](backup.md)). Rows that a build of main wrote before 25 December keep only the place of their automation: Network says that which one it was is not known, offers no Allow for it, and they are gone within seven days. |
| `hosts:live` rows | New field `egressLists`. An older console ignores it; an older worker writes none, which reads as not known. |
| Host requests | New operation `egress-lists`. An older worker answers that it does not take it, and the console says so. |
| Audit log | Four new action names: `egress-allow`, `egress-block`, `egress-remove`, `egress-answer`. |
| `egress:refused:run:*` | New, one hash a run for seven days: which of the day's rows it was refused. Nothing older reads it. |
| Question records | New `request.egressHosts`, on a question that asks for hosts. The record's version stands. |
| Job environment | New `PI_REQUEST_EGRESS`, `1`, wherever `PI_REQUEST_FIELDS` is written. An older runner ignores it. |
| `/api/state` | New `refusedHosts`: whether the counts were read, whether the proxies record refusals now, and three numbers. No host. |
| Job data | UNCHANGED, checked: version 28 carries nothing of the lists, which are read at pickup. |
| Rolling back | Take `egress` out of both files first, and put their versions back. An older worker beside the new proxy runs: the proxy goes on enforcing everyone's two lists. |

#### One fault behind several stopped runs (#1580)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW: `faults`, one hash for the fleet ([backup](backup.md)). It expires by itself, 30 days after its last change. An earlier release does not read it. |
| `defer:job:<job>` | A new reason, `fault`, with the fields `fault` and `faultCause`. An older console says that the job waits, and not for what. |
| Job data | A job that goes back in line gains `faultAgain`. No version moves: an earlier worker runs the job and does not tell pi that an earlier run was cut off. |
| Run records, triggers file | UNCHANGED, checked. |
| Mixed versions | A worker of an earlier release counts no stopped run and holds nothing. |
| Rolling back | Nothing to undo. A job that waits for a fault is taken when its wait is over. |

#### A machine keeps its own disk free (#1422)

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW, all in `host:*`: `host:disk:<host>`, `host:disk-held:<host>`, `host:retry:<host>`, `host:retry-hosts`, `host:retried:*`, `host:retry-slot:*`, `host:ran:*`, `host:fault:<host>` ([backup](backup.md)). They expire by themselves. An earlier release does not read them. |
| `.pi-dispatch-images.json` | NEW, in the deployment folder: the images this machine may remove. Deleting it is safe: nothing goes until it is written again. |
| A Docker volume `pi-dispatch-images-*` | NEW, one a deployment, empty: its labels say which images the deployment uses. Delete only that of a deployment that is gone. Without it, another deployment on that Docker can remove an image this one names, until the worker writes it again (within an hour, or as its triggers change). |
| Run records | A record gains `hostWait` while its job waits for its machine; an earlier release ignores it. |
| Job data, triggers file | UNCHANGED, checked. A job that goes back in line is the same job with its next attempt. |
| Mixed versions | A worker of an earlier release cleans nothing and holds nothing. It does not read `host:retry-slot:*`: a job given back that it takes from the shared queue is counted a second time against the limit on runs. A `disk-clean` or `image-adopt` request to one is refused as unknown. |
| Audit log | Three new action names: `host-disk-clean`, `host-image-list`, `host-image-adopt`. An older console draws the rows by their names. |
| Rolling back | Nothing to undo. A job that waited for its machine stays failed: retry it by hand. |

#### Fleet's four views, and a held job changed (#1361)

| Stored state | What changes and how to move it |
|---|---|
| Audit log | One new action name: `held-change`. An older console draws the row by its name. |
| Job data, `triggers.json`, `projects.json` | UNCHANGED, checked: a changed time or check is written in the fields a held job already has, so an older worker reads it. |
| Links and bookmarks | Nothing to move: every old address and anchor of Fleet leads to its new place. |
| Rolling back | Nothing to undo. A held job changed here keeps its new time or check. |

#### What a machine can be asked to do, and the fleet upgrade (#1361)

| Stored state | What changes and how to move it |
|---|---|
| Host requests | Eight new operations: `rename`, `retire`, `image-pull`, `proxy-reload`, `proxy-rules`, `service-log`, `venue-check`, `metrics-timer`. An older worker answers that it does not know them, and the console says to upgrade it. |
| Valkey keys | NEW: `fleet:upgrade`, `fleet:upgrade:lease` and `fleet:upgrade:reruns` (the fleet upgrade), `host:changing:<host>` and `host:name:<name>` (a rename or retirement, a day), and `host:retired:<host>` and `host:renamed:<host>`, one small key for each machine that went, kept until a machine takes the name ([backup](backup.md)). An earlier release does not read them. |
| `.pi-dispatch-machine.json`, `.pi-dispatch-fleet-upgrade.json`, `.pi-dispatch-valkey-listen.json` | NEW, in the deployment folder, only while a rename or a retirement, a fleet upgrade, or a change of Valkey's listen address is going on. |
| Audit log | Seventeen new action names: `host-rename`, `host-name`, `valkey-listen`, `host-retire`, `host-retire-gone`, `host-image-pull`, `host-proxy-reload`, `host-proxy-rules`, `host-log-read`, `host-venue-check`, `host-metrics-timer`, `fleet-upgrade-start`, `fleet-upgrade-stop`, `fleet-upgrade-go-on`, `fleet-upgrade-end`, `fleet-upgrade-back`, `fleet-upgrade-rerun`. |
| Job data, triggers file, `.env` | UNCHANGED, checked. A rename writes `PI_WORKER_NAME` in that machine's `.env`. |
| `PI_VALKEY_LISTEN` | NEW setting, unset: Valkey listens on 127.0.0.1 alone, as before. An earlier release's `up` and `service install` ignore it and leave that address out again. |
| Mixed versions | A fleet upgrade takes workers from 5.6.2 on. One from before this release gets its job image after its own upgrade, while the queues are paused. |
| Rolling back | Finish or end an open rename, retirement or fleet upgrade first. An older worker does not read the journal, and an older console does not go on with the upgrade: the queues would stay paused until `pi-dispatch resume`. |

#### The pages that change the fleet (#1361)

| Stored state | What changes and how to move it |
|---|---|
| Everything | UNCHANGED, checked: the pages read and ask what the row above lists, and write nothing of their own. |
| Rolling back | Nothing to undo. An earlier console has no page for an open upgrade: finish or end it first. |

#### A lost spend counter, and what Spend changes (#1361)

| Stored state | What changes and how to move it |
|---|---|
| Host requests | NEW operation `counted-dollars`, a look: what a machine's own runs put into the dollar windows. A worker of an earlier release does not know it, and then the button that raises a lost counter names that machine and refuses. Upgrade every machine before you use it: an earlier worker does not end a restore when a run settles, which is why it cannot take part. In a window that already had runs before the upgrade it refuses until that window ends, because the earlier release did not write down what each try of a job took. |
| `<PI_LOGS_DIR>/dollars/` | NEW folder: one small file for each try of a job that reserves dollars, with its id, times and amounts, kept 40 days. An earlier release ignores it. Nothing to migrate. |
| Valkey keys | NEW: `counter-restore:usd`, for 5 minutes while a counter is put back. An earlier release does not read it. `budget:usd:*` UNCHANGED, checked: a raised counter has the same value and lifetime a reserve gives it. |
| `.env` | The console reads `PI_LOG_RETENTION_DAYS` from it, as the worker does. With another value than 30, Spend's sums are now marked "at least" where records are really gone, and only there. It reads `PI_OUTCOMES` from it too, for each page: with 0, Models and Spend now say that what runs deliver is not followed, and Models has the switch. |
| `subscriptions.json`, `projects.json`, `envelope.json`, triggers file | UNCHANGED in format, checked. The console can now write a plan, and sets up the portfolio manager in the other three. |
| `model-proposals.json` | UNCHANGED in format, checked. The console can now write it, in the deployment folder. A file with a comment or a key of its own does not load, as before, and is never written over. |
| `/spend/models` | An old link to one of its panels lands on what took its part. The forms are at `/spend/models/edit`. |
| `dispatch_models` | GAINS `comparison`: per pool and role what each model delivered, and the advice. No tool can adopt one. |
| `portfolio-manager/` beside the triggers file | NEW folder, only where the console set the manager up: its flow and your priorities. A set-up you made by hand stays as it is, and the console finds it. |
| `alloc:plan`, `alloc:envelope:expected` | UNCHANGED in format, checked. A button can delete them once no machine names an envelope. |
| `/api/spend`, `/api/zero-touch`, `/api/outcomes` | NEW, each with a `version`, 1, that only gains fields. For a signed-in session: an agent token's reads what a viewer's does. |
| Spend's addresses | UNCHANGED, and an old link to a panel lands on what took its part. With no `range`, Spend and Breakdown show 7 days, no longer 30: a saved link that names one keeps it. |
| Audit log | Six new action names: `dollar-counter-restore`, `plan-save`, `plan-remove`, `model-checks-save`, `portfolio-manager-setup` and `split-remove`. An earlier release shows a row under its bare name. |
| Job data, run records, triggers file | UNCHANGED, checked. |

#### Machine labels, and a job placed by its venue (#1321)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | `run.requires` needs version 24, which a write of the console or the panel sets. A file without it keeps its version. |
| Job data | A job of a trigger with `run.requires` carries the labels and is version 28: a worker of an earlier release holds it (`newer-release`) instead of running it anywhere. Every other job is byte for byte what it was. |
| `settings.json` | Two new optional keys, `hostLabels` and `hostDescription`, each machine's own. No version moves: an earlier worker ignores them, and an earlier console or panel keeps them when it writes. |
| `host:h:<name>` | `caps` gains `b:<venue>` and `l:<label>`, which an earlier reader skips, and `description` is new. The row is rewritten every 15 seconds. |
| Run records | New optional `needs` on a run whose job asked something of its machine, its secret and wait profiles included, and `lacks`, the labels a machine that refused the job did not hold. An earlier release reads the record without them. |
| `work:*`, `roadmap:<p>:drive:claims` | A follow-up's entry and a drive claim gain `queue` where the job is on a machine's own queue. Without one they are what they were. An entry given up because its machine was gone for an hour gains `gone`, and the item's state the machine's name, `machine`: an earlier release reads past both. |
| `roadmap:<p>:drive` | A row gains `passed`, the items passed over for their machine, and the reason `waits-for-machine`, which an earlier console shows as not known. |
| `merge-gate:placed:<job id>` | New, 35 days: the queue a review was put on. |
| Mixed versions | While any live worker is of an earlier release, a venue does not choose the machine, and no machine is said to be unable to run one. Labels are judged all the same: such a worker holds none. Follow-ups, drive starts and reviews go on the shared queue until then. An earlier receiver places a job by neither. **A machine that was off during the upgrade and returns with its old worker** does not see what the others already put on a machine's own queue: it looks on the shared queue alone, finds nothing, and can start that follow-up, drive start or review again, paid twice. Upgrade it before its worker starts. If it did start, stop it, upgrade it, and cancel the second run where a task has two. |
| Rolling back | Take `run.requires` out of the triggers file first, and let the jobs that carry labels finish or cancel them: an earlier release does not load such a file and holds such a job. Let the follow-ups, drive starts and reviews waiting on a machine's own queue finish too: an earlier worker looks for them on the shared queue alone, does not find them and may start them again. |

#### A trigger's own job size (#1610)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | `run.memory` and `run.cpus` need version 24. A file without them keeps its version. A near miss such as `run.mem` or `run.cpu` now refuses the file, where it was ignored. |
| Job data | UNCHANGED, checked. No job carries a size: the worker reads it from its own triggers file at pickup. |
| Run records | `size.source` gains the word `trigger`. An earlier release reads such a record with its size unknown. |
| `scoped-limits.json`, `projects.json`, Valkey keys | UNCHANGED, checked. |
| Why a job waits (`host-budget`) | Its record gains the size it waits for room for, `memMiB` and `cpuCenti`, which the console shows. An earlier console does not read them there. |
| Mixed versions | An earlier worker does not start on a file with either field, and a running one keeps its last good copy: its jobs run at their project's size. A job's size is then the size of whichever worker takes it. |
| Rolling back | Take both fields out of the triggers file first. Jobs in line then run at their project's size. |

#### A delivery stays known for its 31 days (#1594)

A webhook that is delivered again is refused for 31 days. A finished local, scheduled or watch job used to cut that to a day or a week for
every delivery on its queue, and a delivery sent again after that ran, and was paid, a second time. Nothing to set, and nothing to do but
upgrade **every worker**: a delivery that was already forgotten cannot be brought back.

| Stored state | What changes and how to move it |
|---|---|
| Queued jobs and schedules | No move. The rule by which the queue lets a finished job go is now `{ age: 2678400, own: <seconds> }` on a local, scheduled or watch job, and holds no count on any. A job or schedule stored before the upgrade is read as if it said so. |
| Finished jobs | A local or scheduled job still goes a day after it completed and a week after it failed, a watch's after a week. The worker now removes them itself, by id, up to 1,000 looked at a minute in each list, so on a queue with very many finished jobs one can stay some minutes longer. |
| Failed jobs | The failed list grows: a local job that failed also removed forge failures older than a week, and they now stay 31 days. So `failed` in `pi-dispatch status` and the console goes up, and Retry all can list, and on a yes run and pay for, failures up to 31 days old. Its preview says how many. |
| Valkey memory | Local jobs take what they took. Merge gate steps, dispatcher decisions, reviews, drafts and councils were cut to the queue's newest 5,000 finished jobs and are now kept 31 days: about 1 KB each, so 1,000 a day come to about 31 MB. Deliveries that used to be forgotten early stay too, with their issue text. |
| Worker log | New line `finished_jobs_sweep_failed`, once while Valkey does not answer. |
| Mixed versions | An older worker still forgets deliveries when it finishes a local job that was queued before the upgrade, or by a process of an earlier release. A job queued by this release is harmless there, but one on an older machine's own queue stays up to 31 days, since that worker does not read `own` and no other worker looks at that queue. |
| Rolling back | Nothing to undo. Finished local jobs then stay up to 31 days, since an earlier release does not read `own`, and new ones forget deliveries again. |

#### Sign in to an MCP server (#1264)

| Stored state | What changes and how to move it |
|---|---|
| `mcp-auth/` | NEW private folder beside the settings file, or beside `PI_AUTH_STORE_DIR` ([backup](backup.md)): one file a server, made at the first sign-in. It holds a refresh token and, for an app of your own, its client secret. `pi-dispatch backup` takes it with the other secrets. |
| `mcp.json` | A server may say `signIn`. A file without it reads as it did. |
| The host's registry row | New field `mcpSignIns`: names, states and times, never a token. A worker of an earlier release writes none, and the console says to upgrade that machine first. |
| `/run/pi-dispatch/credentials/current.json` | Gains `mcp`, only for a job that holds such a token. Every other job's file is byte for byte what it was. |
| Job environment | New `PI_DISPATCH_MCP_TOKEN_<SERVER>`, only for such a job. A name with that start is refused as a binding of `run.secrets`, a secret profile or `PI_FORWARD_ENV`. |
| Triggers file, job data, run records | This feature moves no version. A run record may carry one of the new reasons, `mcp-sign-in-*` and `job-image-mcp-sign-in-unsupported`. |
| Audit log | Two new actions, `host-mcp-login` and `host-mcp-logout`. What a person pastes or types is in neither. |
| Rolling back | Take `signIn` entries out of `mcp.json` first, and sign out where you want the access ended. An earlier release never reads `mcp-auth/`; it does not guard the folder from a local job either, so sign out or move it away if a local job's folder is above it. |

#### The Assistant (#1364)

| Stored state | What changes |
|---|---|
| Valkey keys | No new key. `chat:meta:<person>:<conv>` gains `spentMicros`, `planMicros` and `spentFloor`, what the conversation's answers cost. A message in `chat:msgs:*` gains the time it was kept (`metadata.at`) and, on an answer, one `data-console-spent` part; a card's note may hold `left`, for Not now. An earlier console passes over the amounts and the times, and draws a card put away with Not now as *Confirmed in your session.*, though nothing was changed: its note under it says it was left as it is. A conversation an earlier console kept opens as it did, with no amount. |
| `chat:out:<turn>` | A `done` or `fail` record's `usage` gains `costMicros`, `planMicros` and `floor`, from this release's job image. |
| Audit log | No new kind. The nine changes above are written as the console's own, with the person's name and the conversation in `asked`. |
#### Projects, problems and one search in the console (#1449)

Nothing stored moves: the console reads what it read, so the order of the upgrade does not change.

| What | What changed |
|---|---|
| The search in the top line | It goes to `/search` and opens the run, the project or the task you name, or Tasks with your words. It used to open Runs with them. A saved address `/runs?q=` works as before. |
| `/search` | A NEW address, for every role that may read the console. If a proxy in front of the console lets named paths through, add it. |
| `/tasks?q=` | A NEW parameter: the words the board is searched for. |

#### A sandbox that waits for its answer (#1567)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | NEW `run.pauseHours`, with no version of its own: an earlier release passes over it and the run ends at its question. A `run.locks` entry may be `{ "name": ..., "whilePaused": ... }`, version 24, which the console writes. A list of bare names keeps version 19. |
| Valkey keys | NEW under `run:question:pause:*` ([backup.md](backup.md)), only where a sandbox waits. Nothing to move. |
| Question records | No new field, and the same version. An answer to a run that waited names that run as the one that took it. |
| Job directories | A run that waits keeps its folder in `PI_JOBS_DIR` for as long as it waits, asleep too: its clone and its conversation. The worker that made it removes it at the run's end, or at its next start. |
| Host live rows | `w` on a job in the list of running jobs: it waits paused and holds no slot. An earlier console passes over it and counts it as running. |
| Rolling back | Stop every worker with this release first, which closes the sandboxes that wait; their questions stay open. Then write each lock with `whilePaused` as its bare name again, or 5.8.1 refuses the file. By hand, lower `version` too: 5.8.1 refuses any file that still says 24. The console lowers it itself. |

#### A council that decides (#1241)

A person may let a project's [council](council.md) [decide](council.md#let-it-decide): a request it agrees on whole then goes on with no
person. Nothing does so after the upgrade by itself: the council has to agree with you on 9 of 10 requests first, and then you press it on.
Upgrade every worker, console, receiver and the job image before you press it.

| Stored state | What changes and how to move it |
|---|---|
| Projects file | A council's `mode` may be `decide`, which makes the file version 5 (the console writes both; by hand, write `"version": 5` too). A worker or console of 5.8.1 refuses such a file: a running worker keeps its last good copy, a restarted one does not start. Any other file keeps its version. |
| Job data | NEW `byCouncil` on the run that goes on by what a council settled, and `councilWord` on a person's bare word about it, version 28. A worker of 5.8.1 leaves such a job (`newer-release`) and an upgraded one takes it. While a worker of 5.8.1 or earlier is live, no council settles anything. |
| Valkey keys | NEW under `council:*` ([backup.md](backup.md)), only where a council decides: its switch, kept 365 days, what was settled on an item, 35 days, and what a project's councils settled in the last 24 hours. |
| Shadow records | They start again. How often a council agreed with you counts for one set of rules, and this release has others: each member first says what a request is, the words of a question count up to 300 characters where it was 600, and a request that is not in English, or that leans on its issue as a whole, has no kind. |
| Cap of a council | Asking each member what a request is costs a little more, and the check before the start counts it. With two or three large models the default of $0.30 is then too little and no council starts, in shadow and in advise mode as well: the Council card, `pi-dispatch status` and doctor name the amount ([what it costs](council.md#what-it-costs)). |
| Questions and approvals | One may now say that a `council` decided it, and the run that went on says `startedBy: "council"`. A worker or console of 5.7.0 to 5.8.1 reads both, and does not say that no person was asked. A question whose run did not start is a person's again, and its record says that the council's answer was put back. |
| Run reasons | NEW `council-overruled` and `council-decided`: a bare `/approve`, `/decline` or `/choose` on an item whose request a council had settled. No run starts for it. NEW `council-word-late`: such a word that was read after something else was asked there; it starts no run either. NEW `council-uncapped`: a run a council let go on, picked up by a worker that knows no dollar cap for it. Its question is open again. |
| Events from a bot | A job keeps `trigger.sender.bot: true` where GitHub says that the sender's account is a bot's, or GitLab gave it the name of one, and a follow-up's `followUp` says whether a person started the run it goes back to. A council settles nothing a person did not start. A receiver or poller of 5.8.1 sends no such mark, and says nothing of its version: upgrade both before a council decides. One of 5.8.1 also drops a reply that says no within ten minutes of another comment on the issue. |
| Lifecycle feed | NEW events `settled` and `switched` ([lifecycle-feed.md](lifecycle-feed.md)). A console of 5.8.1 leaves them out. |
| Zero touch | NEW reason `council-settled` for the end of an approval's wait. It is no touch. A console of 5.8.1 reads that event as missing and says its numbers are partial. |
| Files in the logs | NEW `councils/YYYY-MM.jsonl`, the audit of what councils did, and `councils/seen.json`, only where a council decides. |
| Job image | NEW capability `councilLooks`: the image first asks each member what a request is. A council on an older image is refused before it spends (`job-image-council-unsupported`), in every mode, and the request is yours. Rebuild derived images on the new base. |
| Rolling back | Press **Back to shadow** on every council that decides, wait until the queue holds no run a council let go on, and let the ones it started end. Then set each `mode` back to `shadow` and the file to `"version": 4`. 5.8.1 never reads the new keys, and they go by themselves. |

#### A set of questions (#1566)

| Stored state | What changes and how to move it |
|---|---|
| `run:question:q:*` | No version moves. A set is a `free-text` question whose private request gains `questions`, and whose own text is written from them, so an earlier worker, receiver or console reads the record, shows that text and takes an answer in words. |
| Job data | UNCHANGED, checked. A set's answer is the text a `free-text` answer has always been, in the same field, so a worker of an earlier release takes it. |
| Choice questions | One asked without a conversation now takes a person's own words too, in the console, in the chats and on the forge. While such a question is open, the next comment with your phrase on its issue or pull request is its answer; before, it started an ordinary run. `/choose`, `/approve` and `/decline` mean what they did. |
| Job environment | New `PI_REQUEST_QUESTIONS`, `1`, wherever `PI_REQUEST_FIELDS` is written. A runner of an earlier image ignores it and offers the tool as it was; a worker of an earlier release writes none, and a new image then offers no set. The name is refused as a binding of `run.secrets`, a secret profile or `PI_FORWARD_ENV`, as the other request names are. |
| Run records | A request's counts gain `questions`, how many a set held, on a run that asked one. An earlier release reads the record without it. |
| Audit log and run events | UNCHANGED in shape, checked. A set's answer is one `parked-answer` or `question-answer` row. A council's own file (`councils/YYYY-MM.jsonl`) names a set's choices as `choices`, each question's key and its choice's. |
| Council records | A [council](council.md#a-set-of-questions) now votes on each question of a set. The record of such a council is version 2, with what each question came to; every other stays version 1. A worker or console of an earlier release leaves a version 2 record alone and says that a later release wrote it. |
| Job image | NEW capability `councilSets`. A council of a set on an image without it is refused before it spends (`job-image-council-unsupported`) and the set is yours. A council of one request runs on that image as it did. |
| Mixed versions | A set asked while an earlier console still runs is answered there in one box, or on the forge. A worker of an earlier release that takes the answer passes it on as any other; one that takes the question itself never saw a set, since its jobs are not offered one. A person's own words on a choice question that reach a worker of an earlier release are refused there from the console (`question-superseded`) and the question stays open; from the forge they start an ordinary run, as they did. Upgrade the workers together. |
| Rolling back | Nothing to undo. An open set stays an open question in words, with its questions and choices in its text. |

#### What a person answered stays settled (#1568)

A later run of the same issue or pull request can no longer ask what a person answered, unless it says what changed
([questions](questions.md#what-is-settled)). A skill that asks the same question under the same key on every run is refused once it was
answered, except an approve or decline on a pull request. Let such a skill read `settled` in `/job/event.json` first, or say in `changed` what
is new.

A person can keep an answer [for the whole project](questions.md#an-answer-for-the-whole-project) with a box beside it that is off each time. Until somebody ticks one
nothing is kept for a project. From then on its runs without an issue, a schedule's and those on a folder among them, get a `settled` list and its section in the prompt too.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:s:<item>` ([backup](backup.md)), beside the work record: the questions people answered on an item and their answers, for operators and the item's own runs, 35 days after the last run that read it. It starts empty: an answer given before the upgrade is in it only if its run starts after. NEW `work:sp:<project id>`, the same list for a project, written by the console alone. |
| `run:question:q:*` | No version moves. A question's private request may gain `changed`, on the question or on one of a set. An earlier release reads the record and does not show the line. |
| Job input | `/job/event.json` gains `settled` where something is settled on the item, for a review too, and the prompt of a flow's run a section that quotes it. Both are byte for byte what they were where nothing is. |
| Job environment | New `PI_REQUEST_SETTLED`, `1`, wherever `PI_REQUEST_FIELDS` is written. A runner of an earlier image ignores it and asks as it did; a worker of an earlier release writes none, and a new image then refuses nothing. The name is refused as a binding of `run.secrets`, a secret profile or `PI_FORWARD_ENV`, as the other request names are. |
| Audit log | Two new actions, `settled-drop` and `settled-project-drop`. The row of an answer does not say whether it was kept for its project; the project's Settings do. |
| Mixed versions | An answer taken by a worker of an earlier release is not settled. A worker of an earlier release does not read what is kept for a project, so its runs may ask it: upgrade every worker before you tick the box. Nothing else differs. |
| Rolling back | Nothing to undo. An earlier release never reads `work:s:*` or `work:sp:*`, and the keys expire. |

#### A task has a finish line, and reviews judge by it (#1568)

The first run on an issue writes down when the task is done, in at most 8 lines, unless the issue has such a list under `Done when`, `Done means`,
`Definition of done` or `Acceptance criteria` or a person wrote one on the task's page ([when a task is done](work.md#when-a-task-is-done)). Two things change without
a setting:

- **A review judges the change by those lines**, a merge grant's and an automation's own. What your review skill asks beside them no longer rejects a
  change, unless it breaks something that works today or affects security or safety. To have every change held to a rule of your repository, let your CI check it, or
  add it as a line on the task's page.
- **A review can lead to new issues.** What it finds beside the lines becomes an issue in the same repository, once each, at most 20 a task, with no label. They are opened with
  the account that opens New task's issues, under a grant in shadow too. Where that account may not open issues, the task's page lists what was found instead.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:dm:<item>` ([backup](backup.md)), beside the work record: the lines, who set them, how the last review found them, and what reviews found beside them with the issue each became. For operators and the item's own runs and reviews, 35 days after the last that read it. It starts empty, and an issue's own list is read at its next run. `work:fd:<item>` gains `holds` on a review that judged by a list; an earlier release passes over it. |
| Job input | `/job/event.json` gains `doneMeans` on a task that has the lines, and in its review also `found`; a flow's prompt gains a section that quotes them. Byte for byte what they were elsewhere. `/job/merge-review.json` is version 3 on an image that declares `reviewFinishLine`, for a task that has the lines. |
| Job environment | New `PI_DONE_MEANS`, `1`, on a run on an issue where nobody wrote them. A runner of an earlier image ignores it. The name is refused as a binding of `run.secrets`, a secret profile or `PI_FORWARD_ENV`. |
| Job tools | New `done_means`, offered with that flag alone. `run.excludeTools` and an extension cannot take its name, as with the other job tools. |
| Exit line | A completed run that wrote the lines adds `doneMeansDigest`. An earlier worker ignores it. |
| Audit log | One new action, `finish-set`. |
| The job image | Rebuild it to have reviews judge by the lines. An image from before gives every run the lines, writes none, and reviews as it did. |
| Mixed versions | A review picked up by a worker of an earlier release judges the whole change. A list that a later release wrote in another shape is left alone and read as none. |
| Rolling back | Nothing to undo. An earlier release never reads `work:dm:*`, and the keys expire. The issues that were opened stay. |

#### A review says whose a missing test is (#1573)

A review that finds a test missing may now say that only a person can do it. The task then asks you with a To do, where the review's rejection sent nothing back before. See
[a test nobody ran](follow-ups.md#a-test-nobody-ran).

| Stored state | What changes and how to move it |
|---|---|
| Job image | NEW capability `reviewMissingTest`. Rebuild derived images on the new base. An image without it names no such test and nothing changes. |
| Job input | `/job/merge-review.json` is version 4 on an image that declares it. |
| Work records | No version moves. The record gains `personTests`, `named` or `lost`. A verdict gains `missing`, `yours`, `asked` and `unasked`, counts, a yes or no and a closed word; `work:fd:<item>` gains `missing` and `yours`, the keys and lines of such tests, for operators. An earlier console says of a review that found only a person's test that it named no finding. |
| `run:question:q:*` | No version moves. The private `asker` of such a To do gains `review`. A worker of an earlier release withdraws it (`question-policy-changed`) where the automation may ask no question itself, so upgrade every worker first. |
| Valkey keys | NEW `work:pt:<item>` ([backup](backup.md)), beside the work record: the tests only a person can do and their reports, 35 days after the last that read it. It starts empty. |
| Merge grants | NEW reason `test-open`: a merge grant leaves a change to a person while such a test is open, and `unknown` where that is not known. A worker of an earlier release does not look, so upgrade every worker first. |
| Rolling back | Report or withdraw the open To dos a review left, and look at the merge grants: an earlier release may merge a change whose test is still open. |

#### Needs you in three kinds, and a goal's decisions (#1573)

Everything that needs a person is now one of three kinds: Decide, Do, or Approve a change. Home and Needs you show them as tabs. A roadmap update may also name
[what its goal waits for](roadmaps.md#what-a-goal-waits-for), which stands first on Home.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `roadmap:<project>:decisions` ([backup](backup.md)), no expiry. It starts empty. A person's answer also joins the project's settled answers, with the source `goal`. |
| Job input | `/job/roadmap.json` gains `decisions`, what is open and what was decided, with days and no name. |
| Roadmap updates | An update may hold `decisions`. No version moves. A worker of an earlier release refuses an update that holds them whole, so your flow should write them only where the snapshot has the key, as the example flow does. Copy the example again if you want them: a flow that writes none changes nothing. |
| Audit log | Two new actions, `decision-answer` and `decision-undo`, which name the project. The roadmap audit file has `decided` and `undecided`, and `apply-failed` after one that was not kept. |
| `/api/state` | NEW `needsYou`, the count with its three kinds, and `goalDecisions`, how many decisions each project's goal waits for. Nothing else moved. |
| What needs you | A task whose review misses only a test the pipeline can run is no longer counted. One line says how many there are. |
| Mixed versions | Upgrade every worker first, then the console. An earlier console shows no decision. |
| Rolling back | Nothing to undo. An earlier release never reads the key, and jobs still get the answers a person gave until their list expires. |

#### A change to a protected file, approved in the console (#1571)

A job can propose a change to a workflow file or an instruction file, a person approves its lines in the console, and the worker commits
them ([changes to protected files](merge-grant.md#changes-to-protected-files)). It works on GitHub and is off until
an automation names the gate and the merge App has the permission Workflows, so nothing changes after the upgrade, but for one name.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | The gate name `protected-change` now means this, and is refused on GitLab, Forgejo and Azure DevOps. **If one of your automations already has a gate of its own by that name, rename it before you upgrade**: the worker and the receiver do not start on such a file, and on GitHub it would turn this on. A file that names the gate is version 24, which a loader of 5.8.1 refuses: take the gate out before you go back. |
| Job data | NEW kind `protected-change`, a person's step for a worker, and `byChange` on the run that goes on after one, version 28. A worker of 5.8.1 leaves both (`newer-release`). |
| Approvals | A request may hold a private `change`. Its record keeps its version, and a job of an automation with the gate is stamped 28. A worker of 5.8.1 beside an upgraded one would take a forge `/approve` on such a request for an ordinary approval: nothing would be committed. Upgrade every worker before an automation names the gate. |
| Valkey keys | NEW `run:protected:*` ([backup](backup.md)): the changes of a branch for 180 days, who writes to it now for 2 minutes, and `run:protected:open`, the branches with a push whose end was not seen. It starts empty. |
| Merge grants | A protected file passes the floor where it is exactly what a person approved here. NEW branch word `last-push`. A worker of 5.8.1 sends it to a person as before. NEW reasons, for every grant: `run-waits`, a run that ended on a question, a To do or an approval; `take-back`; and what else of the task is open right before the merge, `question-open`, `approval-open`, `change-open`, `todo-open`, `end-open` and `run-open` ([what the gate checks](merge-grant.md#what-the-gate-checks)). A worker of 5.8.1 looks at none of these and merges, so upgrade every worker first. |
| Merge identity | `setup github --merge-identity` asks for what it did. The Workflows permission is yours to add, and only for this; `pi-dispatch doctor` warns where an automation names the gate and the App lacks it. |
| Run reasons | NEW `protected-change-refused`, `approval-change-console` and `approval-target-pending` ([reasons](reasons.md)). The last one says what was recorded as `target-pending` with an untrue comment: another run of the item already waits for an approval. |
| Console audit | NEW `change-approve` and `change-take-back`, and the worker's rows `change-applied` and `change-taken-back`. |
| Job image | NEW capability `protectedChange`. A job with the gate on an older image is refused before it spends (`job-image-approval-gates-unsupported`). |
| Rolling back | Let the proposed changes that wait be answered, then take the gate out of the triggers file, and by hand set `version` back to what the rest of the file needs ([the list](triggers.md#the-files-version)): 5.8.1 refuses any file that still says 24. Commits stay on their branches. |

#### A task gets rounds, and then asks once how it should end (#1568)

Three things change without a setting:

- **Follow-ups count for the task and not for each pull request**: still three unless the automation says so, but a comment or an answer no longer gives the next
  pull request new ones. Only the label put on again, or the roadmap's start, does ([what counts](follow-ups.md#what-counts-as-a-round)).
- **A task whose follow-ups stopped asks how it should end**, in place of Try once more ([how a task ends](follow-ups.md#how-a-task-ends)). One that stopped before the
  upgrade asks at once: its record already says why it stopped.
- **A new commit that only brought the default branch in gets no new review** ([the same change](follow-ups.md#the-same-change-is-reviewed-once)). It needs git 2.38 on
  the worker's host, and a verdict from this release or later. Where git is older, `pi-dispatch doctor` warns and the worker's log says it once.

A task's page also starts with **Where it is**: Build, Test, Review, You and Merge, and why it came back ([where a task is](console.md#where-a-task-is)). It takes the place of the card about
its lane, and of the line Following up. It reads the work records there are, so it needs no upgrade of a worker and it is right for tasks from before the upgrade.

Close this task closes a pull request and an issue with the jobs' own account, on GitHub and Forgejo: a GitHub App needs Issues and Pull requests, read and
write, which it has for its jobs. These are the forges' documented calls, and no lab of ours has made them.

| Stored state | What changes and how to move it |
|---|---|
| `triggers.json` | `run.followUp.maxTries` takes 1 to 5. 4 and 5 need file version 24, so an older worker holds every job while it reads such a file, and an older receiver or poller keeps the triggers it had. Upgrade every host first. |
| Job data | A task's last round and one of more than three rounds are version 28, which an older worker holds (`newer-release`) until an upgraded one takes it. No other job moves. |
| Work records | No version moves. `followUps` gains `end`, and each entry of `sent` how many checks or findings it went back for (`n`) and `end` on a last round. The lane facts gain `end`. An earlier worker that writes the record leaves `end` out: the task then asks again. |
| Merge gate state | A stored review gains `base` and `by`, a commit and a sha256 of what it judged by. An earlier release passes over both. |
| Run reasons | New `merge-review-same-change`, on a review that no container ran for. |
| Audit log | `task-end` in place of `follow-up-again`. An older row still reads. |
| Mixed versions | An older console offers Try once more, which asks for one more follow-up as before; an upgraded worker sends it, and the task asks how it ends after that. |
| Rolling back | Put `maxTries` back to 3 or less first, and by hand lower `version` too, or an older worker and receiver do not start on the file. Nothing else to undo: a task that a person ended may then be followed again. |

#### What became of a run's work (#1308)

A worker now follows each of its GitHub and Forgejo runs for up to two weeks, reading only: its pull request, its checks, whether it was merged and whether that held ([outcomes](outcomes.md)). It is on without a setting and makes at most 24 requests a run to the forge, with the jobs' own account. `PI_OUTCOMES=0`
turns it off for one worker. Runs from before the upgrade have no outcome.

System > Runs gains the tab [Outcomes](console.md#outcomes), and a run's page, an automation's page, Runs, Home and Spend say what was delivered. A run that ended well and left its
branch as it was now reads "Completed, no change". In the portfolio snapshot (#1318) `noChange` no longer counts a run that stopped to ask a person.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `outcome:*` ([backup](backup.md)): a record a run, their index and the looks to come, as long as the run history and 92 days at most. It starts empty. |
| Job data | A look is a job of its own kind at version 28, which an older worker holds (`newer-release`) until an upgraded one takes it, spending nothing. |
| Work records | No version moves. The pull request on a record gains when it was opened and merged, its merge commit and how many files it changed. Each followed pull request is read whole once after the upgrade, where it would have been answered from the forge's cache. |
| Run records | UNCHANGED, checked. |
| Settings | New `PI_OUTCOMES`, each worker's own. |
| `/api/run` | Gains `outcome`. An earlier console never answers it. |
| Mixed versions | A run that an older worker ran is not followed, and the numbers say so. An older worker that writes a work record leaves the four new fields out, and the next look reads them again. |
| Rolling back | Nothing to undo. A look in line waits for an upgraded worker: with none left, remove the queue's jobs named `outcome`. The keys expire. |

### 5.8.1

#### pi 1.11.0 (#1563)

Jobs, the worker and the console move from pi 1.10.0 to 1.11.0. Upgrade the job image, every worker and every console
together, as [the order](#the-order) describes; what a reference to a removed model does, and what to do before you resume,
are in [the 5.8.1 notes](#581-pi-1110-the-models-its-catalog-drops-and-decision-and-image-models-in-the-overlay).

| Stored state | What changes and how to move it |
|---|---|
| Triggers, job data, run records, settings and scoped limits | UNCHANGED, checked. A removed model is an operator's choice to replace, not a stored format to rewrite, so no migration or older-state detector is needed. |
| Overlay `models.json` | Same file. pi 1.11.0 reads `type`, `output`, `imageModelOverrides`, `classifierModelOverrides` and Google's `compat.thinkingConfig` and `compat.requiresToolCallId`, and refuses an untyped entry on a decision or image api. An earlier worker reads a typed entry as a chat model, so add one only once every worker and console runs this release. A worker of 5.8.0 reads the file as pi 1.10.0 does: it passes over `type`, so a decision or image entry is a chat model there, and over `classifierModelOverrides` and `imageModelOverrides`, which pi 1.10.0 does not read, and it still reads a `modelOverrides` entry over a catalog decision model. |
| Sign-in stores and connections | UNCHANGED, checked. pi's sign-in files were read again and their pins moved; no stored credential changes. |
| Valkey keys and backup paths | UNCHANGED, checked. No new key family, file or directory. |

#### Retried attempts and the lifecycle feed (#1565)

| Stored state | What changes and how to move it |
|---|---|
| Retained sandboxes | A workspace kept after an infrastructure failure with another attempt left is `<jobId>.attempt-<n>`, its attempt counted from 1, and an entry whose name is taken gets `.kept-` and 16 random hex digits after it (the stem's SHA-256 where the id would pass 200 characters). That id is the manifest's `jobId`, its folder's name and what the sandbox list shows; the queue's job id and the log's stay the same, and `sandbox_retained` names the other as `sandboxId`. Each copy keeps its own retention clock. The manifest's shape and version are unchanged, so there is no migration: existing sandboxes remain readable, and a worker of 5.8.0 lists and opens such an entry by its full id. Allow disk space for each retained attempt. |
| Lifecycle feed | No new event, field or reason: a retry BullMQ confirmed writes `deferred` with `why: "retry"`, the existing reason, under the same job id, with `until` estimated from the known backoff or null. A worker of 5.8.0 writes none. |
| Run records, job data and Valkey keys | UNCHANGED, checked (`INT-RUN-HISTORY-FILE-CONTRACT`, `INT-DEFER-REASON-KEY`). A run that stops on a direct OpenAI policy denial records `provider-stop-refusal`, a reason every release since #950 knows. |

### 5.8.0

#### A resident's To do (#1462)

A resident's [To do](residents.md#a-to-do) changes what is stored, in three places, and the order matters:

| What | Changes | An earlier release |
|---|---|---|
| `page.json` | Version 2, which may hold a To do (`cue: "action"`, `options: "todo"`). A version 1 page reads as before. | A worker refuses any version but 1 as `page-invalid`, the whole page, and keeps the last good one. A console reads a stored version 2 page as not known, its head still drawn. |
| The resident's environment | `PI_RESIDENT_PAGE_VERSION=2` beside `PI_RESIDENT_QUESTIONS=1`. | A worker sets none, which a resident reads as 1. |
| A question record | A resident's To do is written at version 4 (`QUESTION_RESIDENT_TODO_VERSION`); every other record keeps the version it had. | A console or a worker of 5.7.x reads it as newer: skipped, never changed, never shown. |
| A resident's `/inbox` | A To do's report is an answer file whose `answer` is `{ report, ticked, ordered? }`. | Never written: its record is not read there. |

So: upgrade every console first, then the worker of each resident whose page may ask. A worker that moves first tells its
resident it reads version 2, and a To do it then asks is written where no earlier console shows it, so nobody can report
it until the console moves. A worker of an earlier release tells its resident nothing, and a resident that asks for a To do
there anyway is refused whole and keeps its last good page. To roll back, take the To do off the page first (the worker
withdraws it), then roll the worker back, then the console: a version 4 record left open is skipped by the earlier
release and lapses at its expiry, 30 days after it was asked or its day.

A resident that moves to a worker of an earlier release, its entry's `worker` changed or that worker rolled back, leaves its
To do open: that worker neither withdraws the version 4 record nor reads it. The console still shows it, and a report made
of it is kept, answered, until a worker of this release holds the resident again and puts the report in its `/inbox`; till
then the resident does not have it.

#### A starter's ledger, version 2, its upgrade and each machine's copy (#1324)

Every apply now writes a starter's ledger, `starters/<name>/applied.json`, at version 2
([what the Confirm writes](starters.md#what-the-confirm-writes)): beside what version 1 kept, each file it wrote with its
sha256, one digest over them, the release or the commit it came from, and each trigger and desk as it was written. A
version 1 ledger, which every earlier release wrote, keeps working: Undo reads it as before, and a console of an earlier
release reads a version 2 one and undoes it the same way. A version 1 ledger has no file digests. Of a built-in starter the
console knows its files all the same: no release had changed the built-in starters, and this one keeps a frozen record of
their files as they shipped. Of a starter from a folder or a repository they are not known until its upgrade records them.
The console alone writes and reads the ledger: no worker, receiver or job image needs the console's release, nothing
migrates, and rolling the console back leaves ledgers an earlier console undoes.

An applied starter has a state, and Upgrade and Roll back on its own page ([starters](starters.md#upgrading-one)). All of it is
the console's: no worker, receiver or job image needs its release, and nothing changes for a starter until a person confirms an
upgrade. While an upgrade works, the ledger keeps what it said before, with the state `upgrading` and what the upgrade writes
(`next`), and `starters/<name>/.previous.next/` holds what was there; at the end the ledger is the new one at version 2, and
that copy becomes `starters/<name>/.previous/`. A write refused in the middle puts the files and the day cap back from
`.previous.next/`, and where that take back is refused too the ledger is left `partial`, with `next`, and the copy. A console
stopped in the middle leaves the copy, and Roll back puts it back: it moves the copy to `starters/<name>/.previous.stopped/`
while it works. No worker reads any of these folders (a dot folder, skipped by every read of a starter's files). Rolling the
console back leaves them: an earlier console reads the ledger, says its state word as it is, and its Undo removes the starter with its folders.
An upgrade's preview and an apply's are paid acts now, as a schedule or a page it keeps can spend from its first start (a
record that changes nothing else is not), and the audit log names them `starter-upgrade` and `starter-rollback` under the rows
it already has. Undo now takes back a starter's day cap after another starter's apply rewrote the limits file, where it kept
it as changed before.

Doctor reads each applied starter's folder and publishes the digest of its files beside what the host's jobs can load
(`doctor:loads:<name>`, [each machine's copy](starters.md#each-machines-copy)). The list is a key an earlier console does not
read, so it reads every record as before, and the record's version stays 1. The Starters page compares a machine's digest
only once that machine's doctor of this release has run: upgrade the workers in any order, then run `pi-dispatch doctor` on
each (a worker whose doctor runs on its interval does it by itself). Until then that machine's copy is not known, and the
page names no machine it has not heard from. Doctor also says, as older state, which starters still have a version 1 ledger;
the line goes once an upgrade records the ledger. Rolling a worker back stops its list; the console then reads that machine
as not known.

#### A goal as several tasks (#1310)

A goal ([the delivery chain](workflows.md#the-delivery-chain)) is kept in a new key family, `roadmap:<project>:plans`
([backup](backup.md)), which the console writes at its Confirm and the worker that keeps the project's roadmap reads on its
roadmap tick: it opens the plan's issues with its own forge identity, links them, places them and keeps the goal moving.
**Upgrade the workers that keep roadmaps with the console, or first.** A plan a console keeps for a worker of an earlier
release is taken by none: after 15 minutes it says no machine took it, and nothing was made. A worker of this release that
meets no plan does nothing new. Each issue a plan opens gets `openedFor` on its work record, as New task's "Only open the
issue" does, which every 5.7 worker reads, so its follow-ups stand on the person's confirm there too.

GitHub's maker now answers the new issue's own `id` beside its number, for GitHub's blocked-by link; nothing stores it but the
plan. Nothing stored changes shape for the link: a task's `linked` and `unlinked` are the plan's own, as on Forgejo. The
console writes a goal's acts as `plan-create`, `plan-close` and `plan-task-again` in the audit log, and the fleet chat's
`dispatch_plan` keeps its card (`chat:card:*`) bound to its very body, as an answer card is. In the roadmap's log a move a plan
made is a `person-move` row with `ask: "plan"` and `plan: <id>`, and `moving: true` for one Keep the goal moving made later,
which a console of 5.7.8 draws as the person's move it is, without the plan; and drive's journal (`roadmap:<p>:drive`) gains
the reason `waits-for-blockers`, with `waits: { ref, on }`, and `check` beside a `would` whose blockers the read could not
judge, which a console of 5.7.8 says as a reason it does not know.

Rolling back: a console of an earlier release does not draw plans, and a worker of an earlier release leaves them alone;
the key has no expiry of its own, so delete `roadmap:*:plans` by hand if you roll back for good. Issues already made stay
on their forge and on the lanes. No migration, no older-state detector (nothing of an older shape is left behind) and no
job image change.

#### A review after the checks (#1310)

An automation may name a review of its own, `run.review` ([a review after the checks](triggers.md#a-review-after-the-checks)),
and a merge grant's review now comes **after** the head's checks passed, where it came before them: a red build no longer buys
a review. No file version: an older loader drops `run.review` and reviews nothing.

**Upgrade the workers and the console together.** A worker of this release queues an automation's own review, its looks and a
follow-up of the cause `review` stamped with job data version **27**; a worker of an earlier release holds them, with their
reason shown, until it is upgraded, and never records a grant's decision for a run no grant covers. A console of an earlier
release draws neither the verdicts nor the findings, and says a follow-up of the cause `review` as one for failed checks.

**The job image.** Findings need an image that declares `reviewFindings` (this release's). An image from before it still runs
every review: the worker hands it the input it reads, and its verdict is kept with no findings, which is never a rejection with
findings, so nothing is sent back for it and the pull request waits for a person. Rebuild a derived image from this release to
get findings. Nothing is refused for an older image.

| Stored state | What changes and how to move it |
|---|---|
| Work records | The work record gains `verdicts` (the word, how many findings and their signature, never a key or a line), and its lane facts `verdict`. A record an older worker writes keeps both. A follow-up's cause can be `review`. |
| Valkey keys | NEW `work:fd:<item>` ([backup](backup.md)), beside the work record: what the newest three reviews of an item found, for operators, 35 days after its last write. |
| Job data | A review, its looks and a follow-up of the cause `review` are version 27. No other job moves. |
| Merge gate keys | `merge-gate:review:<stageReviewKey>` holds a head's verdict beside its run's (`merge-gate:review:<run id>`), so a head is reviewed once by the same review whichever run asks, and `merge-gate:review:<stageReviewKey>:missed` marks a review of that head that never ran, never settled or never completed, with how many times. The same family, kept 35 days; a worker of 5.7.8 never reads either. |
| Job input | `/job/merge-review.json` is version 2 on an image that declares `reviewFindings`, and `merge_verdict` takes `findings` there; an older image is handed version 1 and records the word alone. |
| Migration | None, and no older-state detector: nothing of an older shape is left behind. |
| Rolling back | An older worker leaves the fields alone and the key expires by itself; a queued review or follow-up of this release waits for a worker of it, so finish or cancel them before rolling back for good. |

#### One lock chosen by repository (#1394)

Upgrade workers, receivers, pollers and consoles before adding [`run.repositoryLock`](locks.md#choose-one-lock-by-repository).
Only a file using the field needs triggers version 23. Version 22 is skipped to avoid conflicting with existing
downstream readers. Jobs carry the existing list of lock names. No queue, claim or waiting list changes format.
Before switching policy or rolling back, stop intake and drain affected jobs including retries. Restore the earlier
file first and check it on every host before reverting readers. No migration for existing static locks is needed.

#### Work on other machines (#1359)

| What | Changes | An earlier release |
|---|---|---|
| A host request (`pi-host-requests@<host>`) | Four operations, `cron-fire`, `triggers-copy`, `triggers-restore` and `resident-log`. A copy's apply and a log's read are removed from Valkey once answered, their answer kept two minutes under `host:req:result:<host>:<id>`, as a sealed request's is, and a log's lines never reach the queue's events stream. | A worker from before them answers each plan `unsupported`, and the console says so, with how to do it on that machine: its own console's Fire now, or `pi-dispatch run --trigger <id>` there; the file copied or put back there by hand; `pi-dispatch resident logs <name>` there. Nothing waits in silence. |
| The triggers file on a machine a copy reached | Written as the copy's bytes, under the file's lock; the file it replaced kept beside it as `triggers.json.before-copy-<16 hex>-<16 hex>` (next to whatever `PI_TRIGGERS_FILE` names), the newest four. | Reads the file as any edit it did not make, and never reads a kept file. |

Upgrade the workers before you use these from a console: a console of this release asks a worker of an earlier one and is told
it does not take them. A worker of this release takes nothing new from an older console. A worker downgraded between a person's
preview and Confirm takes the apply as a request it does not know and answers nothing the console reads, which the console
says as not answered in two minutes. Nothing migrates, no file or job version moves, and there is no older-state detector: a
kept `triggers.json.before-copy-<16 hex>-<16 hex>` is read by Put back alone. Rolling back removes the four, and leaves any kept
file where it is, for a person to put back by hand. A worker's registry row gains `putBack`, which an older console ignores.
The audit log gains the kinds `trigger-fire-elsewhere`, `triggers-copy`, `triggers-put-back` and `resident-log-read`.

#### The dispatchers' pages (#1359)

Three fields join what a worker stores, each read only where it is there:

| What | Changes | An earlier release |
|---|---|---|
| A shadow dispatcher's event (`dispatcher:event:*`) | `findingId`, the watch store's id of the event it decides. | A console reads the fields it knows and leaves it. An event an earlier worker admitted has none, so the overview cannot tell that another dispatcher took it too. |
| A workflow's record (`dispatcher:wf:*`) | `findingId`, the event that started it. | As above. |
| A workflow's step | `startedAt` and `attempt`, from which the console names the step's run. | A worker keeps the steps it reads as they are; a step it writes has neither, and its page shows when it ended and no run. |

Upgrade workers and the console in either order: nothing is read that an earlier release refuses, and nothing migrates. An
event expires after 30 days and an ended workflow after 15, so the older shape leaves by itself, and there is no older-state
detector to register. Rolling back loses the run of each step and the events several dispatchers took, nothing else.

#### A project's roadmap and item cost in the portfolio snapshot (#1318)

| What | Changes | An earlier release |
|---|---|---|
| `/job/portfolio.json` | Per project `roadmap`, `itemCost`, and `roadmapWhy` or `itemCostWhy` beside a null one; `fleet.blocksOmitted` where a snapshot would have passed 64 KiB with them and was written without them. The worker reads the run records of the days past the last 7, back to 90, for `itemCost` alone, after the 7 days' read that `runs7d` and `runsComplete` come from as before. | A worker of an earlier release writes neither: a flow that reads them finds no key, which the example's report says as "not in the snapshot". |
| Valkey keys | NEW `alloc:snapshot` ([backup](backup.md)): one value, what the last snapshot gave per project, counts and why words only, overwritten by each portfolio job. | A console of an earlier release does not read it. A console of this release meeting no value (no portfolio job started on a worker of this release, or none is set up) says none is kept and when one is; one a newer worker kept, that it was kept by a newer pi-dispatch. |

Upgrade in any order. The worker that runs the portfolio job writes the blocks and the copy; the console reads the copy, for
Budget split and for a roadmap item's page. Copy the example's new step and report
([`examples/portfolio-manager`](../examples/portfolio-manager/)) into your own flow to use them; your plan stays weights only
and the host's rules are unchanged. Nothing migrates and no older-state detector is needed: `alloc:snapshot` has no older
shape. Rolling back leaves the key unread; delete it with `valkey-cli DEL alloc:snapshot` if you roll back for good.

#### No limit on a run's page (#1456)

A run's record keeps one new key, `maxCostUsd: "none"`, for a run whose automation lifted its own dollar cap, so its page says
No limit beside what it paid; every other record is as it was, and `v` stays 1. A worker from before writes no such key, so the
page of a run it recorded says No limit for its turns alone, as before. Upgrade the worker with the console to have it; neither
needs the other, and nothing else is stored that was not stored before: the reserve estimate only says, for a Confirm, that a
job's automation lifted its own dollar cap. No receiver or job image needs this release.

#### Doctor names a worker's merge identity (#1359)

Doctor now names the line that says whether a worker has a merge identity: `merge.identity`, or `merge.identity-none` where
a GitHub grant is declared and none is set up, in the results it publishes (`doctor:h:<name>`). The Merging tab reads them
per machine, for a GitHub grant. A machine whose doctor last ran on an earlier release reads "not in its last doctor run"
until doctor runs there again after its upgrade, so upgrade workers in any order and run doctor on each. No stored state
changes format and nothing migrates. Rolling the console back leaves the ids unread; rolling a worker back makes its row
read as not in its last doctor run.

#### A run's model on the work record (#1457)

Each run on a work record (`runs[]`) may keep the drawn model's `provider` and `model`, and `notional` where that provider was
billed on a plan, so a board card and Needs you name the drawn model and its plan or key. The record's version stays 1, and a
run recorded before keeps none: its card names no model. An earlier console leaves the fields alone.

#### The Google AI Ultra connection's status (#1397)

On a Google AI Ultra connection the host owns, the safe status its worker publishes every 90 seconds
(`dispatch:subscription-status:<host>`) adds `googleClientKind` (`pi` or `own`), `acceptsGoogleUnpaidServicesTerms` and
`estimatedGrantEndAt`; never the client, its id or its secret. An older console ignores them, and a new console shows a
missing fact as not published. The policy and the credential store are unchanged, the status has no writer version, and a
missing field alone cannot identify an older release for doctor.

#### Receipt events in the lifecycle feed

With `PI_LIFECYCLE_RECEIPTS=1` (off by default), a worker writes a `receipt` event to the
[lifecycle feed](lifecycle-feed.md#compare-scheduling-receipts) for a polled GitHub label job's terminal receipt, after the
terminal transition. Update consumers of the feed before setting it. Previous pi-dispatch feed readers skip unknown events.
External consumers should ignore `receipt` for queue state. Turn the option off before rolling readers back. Old day files
stay readable in place and the existing feed reaper removes them in turn. No new backup path, migration or historical receipt
reconstruction is required.

#### A child's last ledger write is not missed (#1450)

Only the job image's private, short-lived child ledgers change: each atomic write now leads with a fixed-width increasing
`revision`, so inode reuse within one filesystem clock tick cannot hide the latest spend. The parent checks that prefix before
reusing a full read ([child metering](costs.md#pi-child-processes)). Ledger version 5 stays the same: older readers ignore the
extra key, and newer readers read a ledger without it whole. Upgrade the job image to get the fix; an older image still has the
metadata-only cache. No worker, receiver or console coupling, kept state, backup path or migration changes. These files never
survive their container, so there is no older-state detector to register and nothing to undo on rollback.

#### The console's audit rows and the fleet chat's cards

| Stored state | What changes |
|---|---|
| Audit log | New kinds of a `write` row: `watch-set` and `dispatcher-set` (the watch and learning forms), `starter-upgrade` and `starter-rollback`, `plan-create`, `plan-close` and `plan-task-again`, and the four of work on other machines above. New automation writes `trigger-add` and History's Delete `trigger-delete`, and a name changed on the Edit tab is a `trigger-edit` row beside `trigger-name`. Delete of a resident pair and its Undo name the other entries they changed on a second `ok` row of their ticket. Every earlier audit page reads each of them. |
| Triggers file | The console's forms write the fields its planners wrote before: no field or version is added but `run.review` and `run.repositoryLock` above. |
| Fleet chat | A new automation's card (`chat:card:*`) fills New automation's form and confirms nothing, and a card's ask of `trigger-add` is refused. A watch or learning automation's card proposes its form's boxes and writes nothing. |

### 5.7.5

#### An always-on automation's question carries a request (#1495)

A resident's question record keeps `request`, its block's request fields as a job's are stored, with the block's digest as
the ask that wrote it; a link or a block that held one of the automation's secrets is left out and counted. The question
store's public view gains the request's priority and counts. No version moves: an earlier reader skips the field. A page
whose question block carries `request` is refused by an earlier worker and console, so upgrade them all before an
automation writes one ([the 5.7.5 notes](#575-an-always-on-automations-question-reads-as-a-jobs-and-home-shows-what-ran)).

### 5.7.3

#### A name and an off switch for one automation (#1359)

A trigger may have a `name`, and `"off": true` switches it off without deleting it
([a name, and switching one off](triggers.md#a-name-and-switching-one-off)). **Upgrade every worker, receiver, poller, watch collector and
console before anyone switches one off.** Nothing is off after the upgrade.

**Before you upgrade, run `pi-dispatch triggers check` with the new release on your triggers file.** It refuses a near miss of `off` on an
entry, in its `on` or in its `run`: `disabled`, `enabled`, `active`, `inactive`, `pause`, `paused` and the like. Earlier releases
passed over such a key and started the trigger all the same. A `name` you wrote yourself is now read, and refused where it is longer than 60
characters, on more than one line or holds a character nobody sees.

`pi-dispatch doctor`, `backup` and `restore` count triggers from 1 now, as the console and `triggers check` do. They counted from 0, so
"trigger #0" of an earlier release is trigger 1. Where a file does not load, the refusal says both numbers, "trigger row 2
(index 1)": the second entry, which is `triggers[1]` in the file. It said "trigger at index 1" before.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | `name` and `off` beside an entry's `on` and `run`. `"off": true` needs version 21 (the writer stamps it, and takes it away with the last one unless [no limit](#no-limit-on-turns-or-dollars-1456) needs it); `"off": false` and `name` need none. A file with neither stays byte for byte what it was. |
| Valkey keys | NEW `roadmap-rested` and `watch:issue:rested`: when a roadmap's keeper and a watch rule were last seen switched off, one small hash each, kept. A receiver's and a poller's heartbeat gain the word `automation-off` in `reads`, and a poller's gains `reads` itself; an earlier reader passes over both. An ask of New task keeps its automation's name with it, which an earlier console passes over. |
| Job data, run records | A job made of a comment a run ended without reading carries `commentAt`, when it came in; an earlier worker passes over it. No new record field. NEW reason `automation-off`: a job a receiver of an earlier release queued for an automation that was already switched off, a schedule's run that came due after the switch while another machine's triggers file differs, or a comment with the trigger's phrase where nothing waits for it, refused before it spends. |
| Audit log | NEW kinds `trigger-off`, `trigger-on` and `trigger-name`. |
| Backup | No change to a backup or its manifest. `restore` leaves off what is off here now and on in the backup, and lists it, with what is off here and could not be told for certain in the backup. A `restore` of an earlier release puts the backup's file back as it is, so an automation you switched off since starts again. |
| Mixed versions | A worker of an earlier release holds every job of a file at version 21 (`newer-release`) and refuses to start on it; a receiver, a poller and a watch collector keep the triggers they had, with the one you switched off still on. The console refuses to switch one off while a live worker is older, or a receiver or poller that takes its events in, and names it; doctor names such a receiver or poller while one is off. A job such a receiver queues more than 10 seconds after the switch is refused by a worker of this release. An earlier console shows the skill and the row where a name is, keeps the name when it edits the file, and refuses to write one at version 21. |
| Rolling back | Stop the workers, the receivers and the poller, then switch every automation on, or delete the ones that must not run: an earlier release does not load a file at version 21. With `version` taken out by hand it loads the file and starts what was off. Where this release's other two parts are in use too, take them back [in one order](#going-back-from-this-release-in-one-order). |

#### A To do (#1470)

An agent can ask for something only a person can do outside pi-dispatch, such as buying a part, and its work goes on once a
person reports it ([a To do](questions.md#a-to-do)). Nothing asks for one by itself: the agent does, where a trigger lets
it ask questions. **Order: the job image, then every worker, then every console.** The receiver has no change.

| Stored state | What changes and how to move it |
|---|---|
| `run:question:*` | A To do's record is version 3: cue `action` and options `todo`, with `todo`, `ticks`, `hold` (and in it `moved`, who gave an order another day, and `noteBy`, whose note it is where that is another person's) and `sessionUntil`, and a report in its answer. An ordinary question moves to version 3 only where its answer came back because the run it started never did (`returned`, `sends`): an earlier worker would queue the next answer under the refused run's id, which starts nothing; and where the run that asked had no turn limit or no cap of its own ([no limit](triggers.md#no-limit)): an earlier worker would start the answer's run with a word it cannot read. Every other question stays version 1 or 2, with new fields an earlier release leaves alone (`asker`, `same`, `answer.startedAt`). A worker or console of an earlier release skips a version 3 record as a newer release's and changes nothing in it, also not at its expiry or its item's close: a worker of this release does that. |
| Job data | A report's job carries `todoReport` and is version 26, so a worker of an earlier release defers it (`newer-release`): it would have quoted the reference and the note on the issue. It is the same version a limit at `"none"` needs (the next part). No other job moves. |
| Job environment | New `PI_REQUEST_TODO`, `1`, wherever `PI_REQUEST_FIELDS` is written. A runner of an earlier image ignores it and offers the tool as it was; a worker of an earlier release writes none, and a new image then offers no To do. |
| Session store | The `parked` file of a conversation that waits on a To do holds `"todo": true`, and this release never takes a comment as its answer. |
| Questions and their triggers | A question is matched to its trigger by what makes it that trigger, the label or phrase that started the run among it, where an earlier release asked for the same place in the file. So a rule added above no longer withdraws a question, and taking that label or phrase off the trigger now does. Where another trigger looks like it, such as one written to replace it, it is told by everything in its `run`. A question asked before the upgrade is matched by its place, as before. One whose trigger is only [switched off](triggers.md#a-name-and-switching-one-off) stays, and so does a To do. The run an answer starts takes its model, cap, turns, secrets and image from the trigger as it is then. An earlier worker that takes the answer uses the ones of the run that asked. |
| Run records | A question's `cue` can be `action`. A worker or console of an earlier release leaves the question out of such a record when it reads it. Its shape is unchanged. A resume-mode run whose conversation could not be saved now names its question with mode `fresh` and has no reason, where it was recorded as `awaiting-input`. |
| Audit log | NEW kinds `todo-report`, `todo-tick`, `todo-hold` and `todo-release`. None holds a word of the To do. |
| Fleet chat | A card it drafted (`chat:card:*`) may hold a To do's report or the day it waits for. A console of an earlier release does not know the two actions and refuses such a card, so nothing changes. |
| Follow-ups | A follow-up that waits for a To do says `on-hold`, a new word in a work record. A console of an earlier release says that the follow-up goes back to pi and not when. |
| Mixed versions | A worker of an earlier release on the same item can open questions beside a To do and cannot end it. A console of an earlier release does not draw a To do asked in fresh mode. One asked in resume mode it draws as a plain question with an answer box: an answer sent there is refused by the worker as `not-parked` and changes nothing. Beside an earlier worker an ordinary question of version 3 is blocked too, as the next row says of a rollback. Upgrade every worker, then the consoles, in one window. |
| Rolling back | An earlier worker or console changes nothing in a version 3 record and shows none, and while the record is there its key is taken: a reply to it runs as an ordinary comment job and costs money, and a run that asks under the same key is paid for and ends with `question-state-unavailable`. Reporting or withdrawing it does not free the key, since an ended record is kept 32 days, and an open one stays for good with no worker of this release to end it. So report, answer or withdraw what you still need while this release runs, stop the workers, **delete the version 3 records, their ids in the indexes and the jobs their answers queued, as below**, and start the earlier release. Its runs can then ask under those keys again. |

The rollback's delete, with every worker stopped. An id left in an index without its record would be counted as an open
question and looked up every minute by the earlier release, for good, so the record goes last. Its answers' jobs go too,
from every queue and every list that names them: the earlier release numbers a question's asks from 1 again, and the queue
keeps a job for 31 days, so an answer to one would take the id of a job that already ran, and start nothing. It prints each id it
removed, and leaves every question of version 1 and 2 alone. Here for the `pi-dispatch-valkey` container, with
`VALKEY_PASSWORD` set in this shell as [costs.md](costs.md) shows; with a `valkey-cli` on the host, give that its `-h`
and `-p` in place of the `docker exec` part:

```bash
vk() { REDISCLI_AUTH="$VALKEY_PASSWORD" docker exec -e REDISCLI_AUTH pi-dispatch-valkey valkey-cli "$@"; }
vk --scan --pattern 'run:question:q:*' | while read -r key; do
  vk GET "$key" | grep -q '"version":3[,}]' || continue
  id=${key##*:}
  for index in open due check; do vk ZREM "run:question:$index" "$id" > /dev/null; done
  vk --scan --pattern "bull:*question-${id:0:12}-*" | while read -r job; do
    for list in completed failed delayed prioritized; do vk ZREM "${job%:*}:$list" "${job##*:}" > /dev/null; done
    for list in wait paused active; do vk LREM "${job%:*}:$list" 0 "${job##*:}" > /dev/null; done
    vk DEL "$job" > /dev/null
  done
  vk DEL "$key" > /dev/null && echo "$id"
done
```

`vk ZCARD run:question:open` then says how many questions are open for the earlier release.

For version 5 (questions of a task on a folder, and To dos that ask for a photo) put `5` in place of `3` in the third line, and then take the photos away:

```bash
vk --scan --pattern 'run:question:photo*' | while read -r key; do vk DEL "$key" > /dev/null; done
```

#### Going back from this release, in one order

This release has three parts that an earlier one cannot read: a To do, `"none"` for a limit (the next part), and an automation
that is switched off (the part above). Take them back in this order:

1. While this release still runs, put a number in place of every `"none"`: in the triggers, in the settings file and in each
   host's `.env` (the next part's *Rolling back* row). An earlier worker refuses to start on `PI_MAX_TURNS=none`. Do it on every
   machine with its own copy. By hand, also put back the `version` the settings file had, and the triggers file's only where no
   automation in it is off: step 4 does the others.
2. Report, answer or withdraw every question you still need, and let the line run empty. Apply or drop every task on a folder
   that was started with no turn limit: an earlier release does not show it. An automation that is switched off
   still takes its answers and reports, so leave it off until step 4. A job queued at version 26, for either reason, waits on
   an earlier worker as `newer-release` until you cancel it.
3. Stop every receiver, the poller and every worker, and run the lines above. They take the questions of a run with no limit too.
4. Now that nothing can start, switch on every automation that is off, or delete the ones that must not run: an earlier release
   does not load a file at version 21. The console does both with no worker running, and writes the version the file then needs.
   By hand, take `off` out of each entry and put back the version the file had. Do this in every machine's copy of the file.
5. Start the earlier release.

#### No limit on turns or dollars (#1456)

A trigger may say `"maxTurns": "none"` and `"maxCostUsd": "none"`, and the deployment `PI_MAX_TURNS=none` or `maxTurns: "none"` in
the settings file ([no limit](triggers.md#no-limit)). Nothing changes for a deployment that says neither: no file, job or record
moves. **Upgrade every worker, receiver, panel and console before anyone writes the word.** The job image can stay: a run with no
turn limit hands its container the largest whole number in the word's place, which every image reads. A job already in line when you
lift its trigger's cap runs under the limits it was queued with, and is not refused.

**`PI_MAX_TURNS=none` in an `.env` has no version to warn an older worker.** A worker of 5.7.2 or before refuses to start on it
(`invalid PI_MAX_TURNS: "none" (want a positive integer)`), and its service stays stopped until the line is a number again. So write it on a host only
once that host's worker is upgraded, and put a number back before you take that worker back.

| Stored state | What changes and how to move it |
|---|---|
| `triggers.json` | A trigger with `maxTurns` or `maxCostUsd` at `"none"` needs version 21, which the writers stamp. An earlier worker then holds every job (`newer-release`), an earlier receiver keeps the triggers it had and does not start on the file, and an earlier panel or console writes nothing over it. Any other file keeps its version. |
| Settings file | `maxTurns: "none"` needs version 2: the first setting that needs more than 1. An earlier worker of 5.0.0 or later holds every job while it reads the file, and an earlier panel or console writes nothing over it. A 4.x worker ignores the version and refuses the file as invalid (`settings-overlay-invalid`). |
| Job data | A job of such a trigger, a `pi-dispatch run --max-turns none` and a task started with no turn limit are version 26, so an earlier worker defers them (`newer-release`). No other job moves. A folder run or a schedule an agent started by itself carries `agentStart`, with no version: an earlier worker passes over it. |
| Run records | `maxTurns` holds `"none"` for a run that had no turn limit. The record's `v` stays 1: every reader since 5.0.0 takes the field only as a whole number and shows the turns alone. |
| `.env` | `PI_MAX_TURNS=none`, as above. `PI_MAX_COST_USD` takes no such word: leave it out for no cap. |
| Tasks on a folder | One whose own options say no turn limit is written at version 2 in `tasks:folder`. An earlier worker or console reads no task there and leaves it alone; its own `tidy` never drops it. Every other task stays at version 1. A task for a forge (`tasks:new`) keeps version 1: an earlier release reads no ask with the word and acts on none. |
| Audit log | No new kind. Setting the word is the `trigger-add`, `trigger-edit`, `setting-set` or `host-env-set` it always was. |
| Valkey keys | None. |
| Mixed versions | An earlier console cannot unset `maxTurns` on an upgraded host whose `.env` says `PI_MAX_TURNS=none`: it does not read that plan, and says "`<host>`'s worker did not answer in time. Nothing was changed by this preview". Make that one change from an upgraded console. Every other setting works from either. |
| Rolling back | [In one order](#going-back-from-this-release-in-one-order) with this release's other parts. Give every such trigger and setting a number first, apply or drop every task on a folder that has no turn limit of its own, and let every job queued with the word end, or cancel it. A job queued with the word waits for a worker that reads it, and an earlier release shows no task of version 2. |

**A chained job keeps its parent's turns now.** Where a trigger names a number of turns, a job its run chains gets that number too; it
got the deployment's before, so one of 5 turns chained jobs of 30, and one of 60 jobs of 30. A re-run of a folder run from the console
keeps that run's own turns and dollar cap too, and its preview says them; it ran under the deployment's before.

`pi-dispatch run --max-turns` now refuses what is neither a whole number of 1 or more nor `none`. It used to queue a `0`, which ended
its job in the container, and to drop a word without saying so. A starter of yours whose `maxTurns` is not a whole number of 1 or
more is now refused when it is read, where the triggers file used to refuse it at the Confirm.

### 5.7.1

#### A task with no forge (#1358)

A project whose members are folders can have tasks too: pi works on a copy of the folder, and a person applies what it changed
([a task with no forge](work.md#a-task-with-no-forge)). **Release the job image, the worker and the console together,
the image first.** The receiver has no change.

The image keeps more files from a [draft](work.md#a-draft-by-pi) by their name: `.envrc`, `*.p8`, `*.tfvars` and `*.tfstate`, beside the ones
it kept back before. With an image from before this, pi can still read such a file where it is committed, and its text then goes to the
model you picked for drafts.

No run starts on a folder that is not under `PI_DISPATCH_RUN_ROOTS`, which is empty unless you set it, and at most
`PI_DISPATCH_RUN_PER_HOUR` an hour start from here, 3 unless you set it. Set both on the worker that has the folder. Until now only the
console and the pi extension read them, for `dispatch_run`, Fire now and a re-run; all of them count on one hour.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `tasks:folder`, the tasks, while open and then 35 days; `tasks:folder:n`, each project's last number, kept; `tasks:folder:same:<hash>`, 30 minutes. They hold a person's words and a folder's path. `tasks:drafts` holds a folder's path too, for a draft on one. Work records and their facts gain references of the form `local:ops#15`. Two channels, `folder-change:request:<host>` and `folder-change:reply:<id>`, keep nothing. |
| Files | NEW `.folder-changes` under `PI_ARTIFACTS_DIR`, one folder for each task whose change waits, `0700`. It goes as the task is applied or dropped. Beside them `.kept/`, what an Apply kept of a person's uncommitted files, and `.apply/`, what is being written and what is in, each for 7 days. An earlier worker leaves all of it alone. |
| Job data | Such a job carries `folderTask` and is version 25, so a worker of an earlier release defers it (`newer-release`): it would have run in the folder itself. No other job moves. |
| Run records | `target` is the task (`local:ops#15`). Five reasons: `folder-task-moved-on`, `folder-copy-too-large`, `folder-copy-unsettled`, `folder-work-changed` and `folder-change-misfit`. A run in a folder that is itself named like a task (`ops#15`) has a slash behind its target. |
| Audit log | NEW kinds `folder-task-create`, `folder-task-again`, `folder-task-apply`, `folder-task-put-back` and `folder-task-drop`. None holds your words or a file's name. |
| Job image | No new variable and no new exit line. A draft run by an earlier image reads the four kinds of files above. Nothing else of a task on a folder needs the new one. |
| Mixed versions | Safe in every order, but for what an earlier image reads. With no upgraded worker on the folder's machine a task waits 5 minutes and says that none took it. A console of an earlier release shows neither the tasks nor their page. |
| Rolling back | Apply or drop what waits first: an earlier worker applies nothing, and puts nothing back. The folder was never changed by a run. |

### 5.7.0

#### A red pull request goes back to its job, up to 3 more paid jobs each (#1309)

**After this upgrade up to 3 more paid jobs may start by themselves for each pull request your jobs open.** Every label
trigger with `"resume": true` now sends [follow-ups](follow-ups.md): when a pull request its job opened goes red, or no
longer merges into the default branch, the work goes back to that job, in the same session. Each is a job like any other,
within the per-job cap and every budget and limit, and the same failure is never sent twice. They are sent on GitHub and
Forgejo and only recorded on GitLab and Azure DevOps ([where they act](follow-ups.md#where-they-act)). A trigger with no
`maxCostUsd`, on a deployment with no `PI_MAX_COST_USD`, has [no dollar cap](follow-ups.md#what-caps-one) on them either.

**To turn them off before you upgrade the first worker**, write `"followUp": { "mode": "off" }` in a trigger's `run` (or `"shadow"`,
which records what would be sent and starts nothing), or `"followUps": false` on a project in projects.json. A worker of
an earlier release ignores the trigger's field and refuses a projects file with the project's, so write the first before
the upgrade and the second after it. Only pull requests of runs that end after the upgrade are followed: one that is red
already stays as it is until its next run.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | NEW optional `run.followUp`, with no new file version. A near miss of the name under `run` (`followup`, `follow_ups`, in any case or spelling of separators), which earlier releases dropped, now refuses the file, and so does the field on an issue trigger, where it could never act: run `pi-dispatch triggers check` with this release before you restart. |
| Projects file | NEW optional `followUps: false` on a project, which makes the file version 3 (the console stamps it; by hand, write `"version": 3` too). A worker or console of an earlier release refuses such a file: a running worker keeps its last good copy, a restarted one does not start. Upgrade every host and console first. A file without the field keeps its version. |
| Job data | A follow-up carries `followUp` and is version 21, so a worker of an earlier release defers it (`newer-release`) and an upgraded one takes it. No other job moves. |
| Run records | NEW `followUp: { try, of, cause }` on a follow-up's run, and six reasons: `follow-up-cap`, `follow-up-repeat`, `follow-up-item-spend`, `follow-up-head-taken`, `follow-up-off`, `follow-up-stale`. Every other record is what it was. A console of an earlier release shows the words without an explanation. |
| Defer records, `/feed` | NEW reason `item-busy`: a follow-up waits for another job of its issue or pull request. A console of an earlier release puts it under "A reason this console does not know". |
| Valkey keys | No new key. The work records (`work:i:<item>`) gain `followUps`, `baseTip`, `refusedSeen` and, under `checks`, each failed check; their lane facts gain `followUp`. A record from before has none and reads as an item that is not followed. |
| Forge calls | One more read as a run on a followed item ends (the branch's tip), and about ten, all with the credential the look uses, when a follow-up is due and again when it is picked up. On Forgejo the look now reads reviews and whether a pull request merges, which it did not before. On Forgejo the issue author's permission needs an account that administers the repository ([where they act](follow-ups.md#where-they-act)). |
| Mixed versions | An upgraded worker follows what ended on it. An earlier worker that looks at the same item leaves the follow-ups' state as it is. Upgrade the worker and the console together: an earlier console shows a followed item's failed checks in Needs you while the follow-up is on its way. |
| Rolling back | Turn follow-ups off first, and let the queued ones end: an earlier worker leaves them waiting as `newer-release`. Take `followUps` out of projects.json and set its version back before an earlier release starts on it. |

#### New task in the console (#1358)

An operator can add a task in the console: it opens an issue and starts one of your automations on it
([New task](console.md#new-task), [how it is made once](work.md#a-task-made-in-the-console)). **Release the worker and the
console together.** The job image and the receiver have no change. Nothing is refused and nothing needs moving.

On GitHub the App needs Issues write, which it has where it comments. The worker's account opens the issue, as it does for
a roadmap's new item.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `tasks:new`, one ask each: the person's words until a worker opened the issue, then its outcome, a day. NEW `tasks:new:same:<hash>`, 30 minutes, which keeps the same words from being asked for twice. The work records (`work:i:<item>`) gain `openedFor` on an issue made this way. Deleting the record of an issue whose run is still in line ends that run `task-not-started`. Any of them may be deleted while nothing is asked for. |
| Job data | Such a job carries `startedBy: "new-task"` and `newTask` and is version 23, so a worker of an earlier release defers it (`newer-release`) and an upgraded one takes it. No other job moves. |
| Run records | NEW `startedBy` and `newTask` (the project, who confirmed it, which options were the person's) on such a run, and two reasons, `task-already-started` and `task-not-started`. Every other record is what it was. A console of an earlier release shows the reason's word without an explanation. |
| Merge grants | No grant in any mode judges a task with an option of its own, nor a later run on its issue, which is left with the new reason `task-options`. Every other decision is what it was. |
| Follow-ups | The author check accepts an issue made this way, and no other that pi-dispatch's account opened. |
| Azure DevOps | Make a new item on a roadmap, refused there before, is offered too now. It is made from the documented API and not tested yet ([roadmaps](roadmaps.md)). |
| Audit log | NEW kind `task-create`. |
| Mixed versions | Safe in every order. With no upgraded worker an ask ends after 5 minutes with nothing made. An upgraded worker beside a console of an earlier release has no ask to take. |
| Rolling back | Let the queued ones end first: an earlier worker leaves them waiting as `newer-release`. An ask nobody took is nothing. The issues stay, and an earlier worker sends them no follow-ups. |

#### pi's draft of a task (#1358)

An operator can let pi write a new task from a sentence ([a draft by pi](work.md#a-draft-by-pi)). **It is on after the upgrade, at $0.05 a draft**, on the
deployment's default model: it spends that only when a signed-in operator presses Draft it and confirms. **To have no drafts, set
`PI_TASK_DRAFT_COST_USD=0` for the worker and the console** before you upgrade; New task then says that drafts are off. With a default model that can write none for $0.05
([which fit](costs.md#a-draft-of-a-task)) the page says what it needs. **Release the job image, the worker and the console together.** The receiver has no change.

| Stored state | What changes and how to move it |
|---|---|
| Settings | NEW `PI_TASK_DRAFT_COST_USD`, $0.05 where it is not set. The worker refuses to start on one it cannot read or over 1.00. |
| Job image | NEW capability `taskDraft`. An older image refuses a draft before spending (`job-image-task-draft-unsupported`). Rebuild derived images. |
| Valkey keys | NEW `tasks:drafts`, the words and the drafts, a day; `tasks:drafts:same:<hash>`, an hour; `tasks:drafts:day:<date>`, two days. Any of them may be deleted: a draft that is still to come then buys nothing. |
| Job data | A draft's job is version 24, so a worker of an earlier release defers it (`newer-release`) and an upgraded one takes it. No other job moves. |
| Limits | A draft counts on the project and on the repository it reads: their dollar windows and their runs a day. `concurrent` does not hold it. |
| Run records | NEW purpose `task-draft`, with no target, its project named, out of workload rates, and four reasons: `task-draft-invalid`, `task-draft-not-needed`, `task-draft-repository-unread` and `job-image-task-draft-unsupported`. A console of an earlier release shows the reason's word without an explanation. |
| Audit log | NEW kinds `task-draft` and `task-draft-stop`. Neither holds your words. |
| Mixed versions | Safe in every order. With no upgraded worker a draft ends after 10 minutes and nothing was spent. |
| Rolling back | Let the running ones end first. An earlier worker leaves a queued one waiting as `newer-release`; nothing else reads the keys. |

#### The Tasks board and Needs you (#1357)

The console's Tasks opens a board of every task pi works on ([Tasks](console.md#tasks)). The Parked inbox is now its
[Needs you](console.md#needs-you), at the same address `/parked`: one list of everything that waits for a person, with the
roadmaps that wait among it, which now count in the number beside Tasks and in Home's Needs you. A request is answered
on its task, which has [a page of its own](console.md#a-tasks-page) at `/tasks/<item>` and opens beside the board too;
`/parked/rules` keeps its address. **Release the worker and the console together.** The job image and the receiver have no
change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:t:<item>`, an item's title and who opened it, for an operator's board and a task's page: at most 200 characters and a login, control characters out, the worker's configured secrets replaced, 35 days after its last write ([work items](work.md#what-the-record-holds)). Written when a run starts on an item and when GitHub's or Forgejo's look reads it in full, so the titles of items already followed come in over about the first hour. Deleting one shows the reference instead; nothing to move. |
| Lane facts | `work:f:<item>` gains how many checks passed and in what, and the newest run's id, flow, trigger row, cause, outcome, reason, whether it was final and whether its container ran (also in the work record, on each new run). Their `followUp` ([below](#a-red-pull-request-goes-back-to-its-job-up-to-3-more-paid-jobs-each-1309)) also says what it goes back for and which try of how many. A console of this release reads facts an older worker wrote: those cards say "checks passed" without a count until the item's next look or run. |
| Mixed versions | Safe in every order. Beside a worker of an earlier release the board shows references for the items that worker handles, and beside a console of an earlier release nobody reads the titles. |
| Rolling back | Safe: an earlier release reads neither the titles nor the new facts, and the titles expire by themselves. |
| An approval whose trigger changed or moved since it asked | Stays in Needs you for as long as its request stands, where a run refused over it took it off the list, and offers **End this request** in place of an answer the worker would refuse ([a trigger that changes](approval-gates.md#a-trigger-that-changes)). |
| Cancelling a waiting or held run that carries an answer | Now ends what it answered: a question, whose run the sweep queued again within half an hour until this release ([a cancel holds](questions.md#answering-on-the-forge)), and an approval a worker had already taken, whose request stayed taken and stopped its item ([cancelling a queued job](console.md#cancelling-a-queued-job)). To answer again instead, withdraw the answer. A request or a question that an earlier release left taken by a job that is gone can be ended now ([when](approval-gates.md#a-trigger-that-changes)). A console of this release beside an older worker ends them too; an older `pi-dispatch cancel` or panel does not. |
| The fleet chat's `dispatch_parked` | Lists requests in Needs you's order (blocking, high, then the longest waiting), where it listed the newest first; its fields are the same. |
| Run records, job data, triggers file, `/api/state` | UNCHANGED, checked. In Home's and `/api/state`'s lane counts, In line now also holds a first run that still waits, and Needs you a task whose last run could not start for [the setup](work.md#lanes), which no lane held before, and a question that has waited more than 7 days, which left its lane. |

#### Every request that waits is listed, and one number says how many (#1309)

The console lists every question and approval that waits, also once the run that asked has left the run history, and says one
number of what needs a person on Home, beside Tasks, on the board and in Needs you ([Needs you](console.md#needs-you)). Nothing is
refused and nothing needs moving.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `run:approval:open`, the ids of the approval requests nobody ended yet, by when each was asked. A worker writes it with each request and, as it starts, adds the ones an earlier release asked, in steps beside its work (`approval_list_filled` in its log says how many). An entry whose request is over is taken out as a worker starts and on the approval sweep, and passed over by every reader until then. It holds no text. Deleting it loses nothing: the next worker that starts fills it. |
| Work records | Their lane facts' `followUp` gains `asked`, the instant a person asked for one more, while that waits for its look (the task then stands in line since then), `limit`, what one task may cost in all, `ran`, how many follow-ups went, and `full: true` once no more ever may. `followUps.state` gains `limit`. An earlier console reads the facts without them; the facts of an earlier worker say none, and the page then leaves those words out. |
| A host restore's plan | May carry `followUps`, the automations that would start follow-ups again ([backup.md](backup.md)). A console of an earlier release refuses such a plan; run the restore on the host, or upgrade the console. |
| Questions, approval requests, run records, job data, `.env` | UNCHANGED, checked: no field, version or setting is added. |
| Mixed versions | Upgrade the worker and the console of a host together. While a machine runs a release before this one, which keeps no such list, an approval that its worker asked and whose run has left the run history may be missing until an upgraded worker starts, so every count says "at least" and Fleet says which machine it is. |
| Rolling back | Safe: an earlier release reads neither the key nor the fact. |

#### A project's council, off until you write one (#1240)

A project may have a [council](council.md): a few AI models that vote on what its runs ask, before a person does. It is off
for every project until you write a `council` in its entry, and even then a person still decides every request.

| Stored state | What changes and how to move it |
|---|---|
| Projects file | NEW optional `council` on a project, which makes the file version 4 (the console stamps it; by hand, write `"version": 4` too). A worker or console of an earlier release refuses such a file: a running worker keeps its last good copy, a restarted one does not start. Upgrade every host and console first. A near miss of the name (`councils`, `Council`) refuses the file from this release on, where earlier ones dropped it. A file without the field keeps its version. |
| Job data | NEW kind `council`, version 22: a reference to the council's record. A worker of an earlier release defers it (`newer-release`) and an upgraded one takes it. No other job moves. |
| Valkey keys | NEW `council:*` ([backup.md](backup.md)): the records with the text they judged, kept 35 days, the issue while a council waits for it, at most 7 hours, the day's money, 3 days, and the project's earlier choices, 90 days. Nothing is written for a project with no council. |
| Run records | NEW `council: { id }` on a council's own run, whose `purpose` is `council`, and twelve reasons: `council-unavailable`, `council-not-needed`, `council-taken-over`, `council-request-changed`, `council-trigger-changed`, `council-no-files`, `council-no-class`, `council-day-cap`, `council-late`, `council-refused`, `council-over-cap` and `job-image-council-unsupported`. A console of an earlier release shows the words without an explanation. |
| Triggers file | NEW optional `run.council`, `false` to leave the council out of a trigger's runs (#1242). It needs no `version`: an earlier release drops it and has no council. A watch rule and a command refuse it. |
| Roadmap's keys | NEW `roadmap:<project>:answers`: what was chosen for each request of a roadmap (a digest of the request, `apply` or `keep`, and whether a person or an agent chose), for 35 days. A console of an earlier release writes none, so what a person settles there counts neither for nor against a council. |
| Decisions | Every reader of an approval, a question and a run record now accepts one made by a `council`. Nothing writes one in this release: it is read already so that the release that does can run beside this one. |
| Model roles | A deployment with a `modelRoles` block: model pool checks, question grouping and dispatcher decisions run. Until now the worker handed each of them the role map, which needs the base commit's agent files beside it, and these jobs have no commit: each failed before its container started (`the trusted agent snapshot could not be staged`). |
| Cost limits | No job's limit is counted another way. A council's own calls have a bound of their own: at Anthropic's, Google's and OpenAI's own APIs a member that thinks is counted at the output cap its vote is given. |
| Job image | NEW capability `council`. A council on an image without it is refused before any spend; every other job runs as before. Rebuild derived images on the new base before you turn a council on. |
| Mixed versions | Write the first `council` only when every worker and console runs this release. |
| Rolling back | Take `council` out of projects.json, set its version back, and let a queued council end. An earlier release never reads the keys, and they go by themselves. |
| Council records | The record a council keeps of a request has five fields more: how much the request held (`request.counts`), whether a class was asked for it (`asked`), how many votes are in (`voted`), when a person took it over (`taken`), and any outcome a later release counts. A record without them reads as before, with "not known" in their place. |
| `/api/state` | Each parked row may carry `council`, `{ state, outcomes }`, and `councilsUnknown` says that the councils could not be read. Nothing else moved. |
| Counts of what needs you | A request a project's council has now is not counted on Home, in the sidebar or on Needs you's list until the council ends. Without a council nothing changes. |

#### Images in a request's details (#1405)

A request a run parks with may show [images](questions.md#images-in-a-request), files the run saved in `/artifacts`. They
are an operator's alone, so a file a request names is marked in the kept files' manifest, and a reader that does not know
the mark refuses the manifest instead of serving the file. A request without images, and every run that names no file, is
byte for byte what it was. Nothing needs moving.

| Stored state | What changes and how to move it |
|---|---|
| Kept files (`PI_ARTIFACTS_DIR`) | The `manifest.json` of a run whose request named a file is version 2 and marks that file `"request": true` (every file, with `"requestUnread": true`, where the request could not be read). A console or worker of an earlier release reads version 1 alone and refuses the whole manifest: that run's files say "could not be read" there and none is served. Every other run's manifest stays version 1. |
| Question and approval records | A request's private `details[]` may carry `images` (`file`, `caption`, and `size` or why it was held back), beside `imagesHost` and `held.images`. No record version: an earlier worker keeps what it does not know, and an earlier console draws the details without them. |
| Run records | `request` gains an optional `images`, how many the request shows. An older reader ignores it. |
| Job environment | New `PI_REQUEST_IMAGES`, `1`, wherever `PI_REQUEST_FIELDS` is written. A runner of an earlier image ignores it and offers the tools as they were; a worker of an earlier release never writes it, so a newer runner offers no images to one that would refuse them. |
| Valkey | No new key. A request for a piece of a marked file on the artifacts channel carries `"operator": true`; an earlier worker never holds such a file. |
| Mixed versions | Upgrade the worker and the console of a host together, and every console before you rely on images: an earlier console shows an operator no image, and shows nobody the other files of such a run. |
| Rolling back | An earlier worker or console refuses the files of the runs that named one until their retention ends. To read them before that, run this release. |

#### The steps a skill declares (#1355)

A skill may declare its [steps](workflows.md#say-what-a-skills-steps-are) in its `SKILL.md`, and a run whose trigger sets
`run.progress` then reports against them. A skill that declares none, and every run of it, is byte for byte what it was.
Nothing is refused and nothing needs moving. Check the frontmatter of your skills for a `steps:` key of your own before
you upgrade: earlier releases ignored it, and from this one it is read as this list. One in another form costs the run its
steps and nothing else; the log and the run page name the line. When you add steps, keep the frontmatter valid YAML: pi
skips the whole skill otherwise, in this release as in every earlier one.

| Stored state | What changes and how to move it |
|---|---|
| Run records | NEW `skillSteps` on a run whose skill declares steps: the skill, where the job loaded it from (with the file's short path where it is not in the folder of the skill's name), a repository's commit, and either the steps with the ones the run reported or the line and fault that kept them from reading. At most 12 names of 64 characters, from the file and never from the agent. Every other record is byte for byte what it was. A console of an earlier release ignores it on its pages; its `dispatch_runs` tool hands the record to the model with it, until that console is upgraded. |
| Valkey keys | NEW `run:steps:<job id>`, beside `run:progress:<job id>` and with its lifetime (24 hours after the run ends, at most 7 days). It also holds the agent's last note on each step, redacted as the progress key's note is and shown to operators only; no run record holds one. `run:progress:` keeps its shape: for a run that reports steps, its phases are the steps' names. |
| Triggers file, job data, `.env` | UNCHANGED, checked: no field, version or setting is added. |
| Mixed versions | Safe in every order. A console of an earlier release reads a run's steps as phases, "Phase 3 of 5", their names to operators only. A job image of an earlier release has no `progressSteps`, so its runs report phases as before and say so; rebuild the image, and derived images on the new base, to see steps. A worker of an earlier release reads no steps. |
| Rolling back | Safe: an earlier release never reads the key or the field. |

#### A project's Skills page (#1355)

Each project has a [Skills page](console.md#a-projects-skills) in the console. A worker reads a project's repositories for it,
with the credential its jobs clone them with, and each worker says what its own overlay and packages hold. Nothing is refused
and nothing needs moving.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `skills:asks`, `skills:repo:<hash>` and `skills:host:<name>`: what a page asked for and what the workers answered, kept 30 minutes. No job, gate or bound reads them, and any of them may be deleted while the fleet runs. `skills:repo:` holds text of your repositories' `SKILL.md` frontmatter, for the operators of the console. |
| Run records, triggers file, job data, `.env` | UNCHANGED, checked: no field, version or setting is added. |
| Mixed versions | Safe in every order. A worker of an earlier release takes no read, so until one worker that holds a repository's credential is upgraded its page says that no machine took the read. A console of an earlier release has no such page. |
| Rolling back | Safe: an earlier release never reads the keys, and they are gone in half an hour. |

#### A waiting job whose item closed is dropped (#1309)

A forge job that waited while its issue or pull request closed or merged ends `item-closed` when a worker picks it up,
free and with no comment on the item ([closed items](triggers.md#when-the-item-closed-first)). Until now it started and
spent. Jobs already queued, delayed, dated or held meet it too, on their first pickup by an upgraded worker. **If a flow of
yours relies on a job outliving its item's close** (a label put on just before the merge, say), give it a
[close trigger](triggers.md#close-triggers-and-one-shots), or add its label after the close: both always start.

**Keep the queue paused until every receiver and poller is upgraded too**, as [the order](#the-order) has it. A request made
after the close often joins an older job that still waits instead of making its own, and the receiver leaves its time on
that job. A receiver of an earlier release answers such a request as a duplicate and leaves nothing, so an upgraded worker
can drop the older job and the request with it, and nobody is told. That holds for as long as an earlier receiver runs
beside an upgraded worker, for the seconds between the two restarts on one host, and for every request an earlier receiver
or worker joined to a job that still waits at the upgrade: a dated job can carry one for weeks. Before you resume, look at
the held jobs (Waitlists on the System page, or `/dispatch status`) whose issue or pull request is closed, and ask again for the ones
still wanted.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `wait:asked:<job id>`: when a request last joined a waiting job, or `ended` once that job is ending without starting. Also, under the id of a delivery that joined one, when that delivery was first asked. Written by the receiver, the poller, the console and the worker, kept 31 days past the moment the job is known to wait for (at most a year). Nothing needs moving: a job queued before the upgrade starts with none. |
| Run records | One new reason, `item-closed`, on a refused run: nothing reserved, no tokens. No field is added. A console of an earlier release shows the word without an explanation. |
| Job data, triggers file, `.env` | UNCHANGED, checked: no new field and no setting. |
| Forge calls | At the pickup of a forge job the worker reads its item once, with the credential it comments with; with a GitHub App that is two calls, a new installation token and the read. It needs nothing a status comment does not. No call when the item was seen open in the last 5 minutes, by a look or by this worker for the same job, so a job handed back every minute (by a host without its secret bundle, or one that is not its subscription's owner) costs each such host at most one read every 5 minutes. |
| Mixed versions | An earlier worker starts such a job as it always did, and when it ends one job because another carries its request it leaves no time either, so upgrade every worker that drains the shared queue together. An earlier receiver: above. An earlier console's re-run that joins a waiting job leaves no time; it tells the person that nothing was queued. |
| Rolling back | Safe: an earlier release never reads the key, and it goes by itself. |

#### An answer draft takes no system prompt from the repository (#1440)

| Stored state | What changes and how to move it |
|---|---|
| Job image | Answer drafts need the new image for it: on an older one a `.pi/SYSTEM.md` on the default branch still takes the place of pi's own system prompt in the job that drafts an answer. Rebuild derived images. Nothing is refused and nothing stored changes, in either order. |

#### A job in a folder on the worker's machine

What a job reads of its repository comes from what that repository holds. **Release every worker, every console and every
`/dispatch` together.** The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| A partial clone | Git no longer fetches for a job what its folder lacks. Where the folder never took its `.pi/`, the job is refused as `local-folder-unreadable-repo`, which is free: run `git sparse-checkout add .pi` there. One that holds its `.pi/` runs as it did, and so does a whole clone. |
| The check for uncommitted changes | The CLI, the console and `/dispatch` make it before they queue a run in a folder. It ends after 30 seconds and looks through an index of at most 64 MiB. Past either nothing is queued and the answer says which it was; `pi-dispatch run --force` does not look. |
| Run records | NEW reason [`repository-altered`](reasons.md#repository-altered): the job's repository holds something else than its commit says. It is free and not tried again. A console of an earlier release shows the word without an explanation. |
| Triggers file, projects file, job data, Valkey keys, `.env` | UNCHANGED, checked: no field, version or setting is added. |
| Mixed versions | Any order works. Each part reads a folder by the rules of its own release until it is upgraded, so move them all in one window. |
| Rolling back | Nothing to undo: an earlier release reads no new file, field or key. |

### 5.6.3

#### A trigger's thinking level (#1409)

A trigger may set `run.thinkingLevel` (`off` to `max`), and every job it makes asks pi for that level; each model the job
runs on, a fallback included, runs at the nearest level it has, and the run record says which ran
([thinking level](triggers.md#thinking-level)). Without the field nothing changes. **Upgrade the worker, the receiver
and the console on every host, and release the job image with them, before a trigger sets a level**: the field makes
the triggers file version 20, which a worker of an earlier release reads as newer, holding every job, and a receiver of
an earlier release keeps its last good file (a job it queues without the level takes it from the worker's file at
pickup). A job image from before this release has no `runThinkingLevel`, so a trigger's job on it is refused before it
spends (`job-image-run-thinking-level-unsupported`): rebuild the job image with this release, and derived images on the
new base, before a trigger sets a level. That holds a merge grant's review of such a trigger too: on an older image the
review is refused, and the pull request shows `review-missing`. A level set on a trigger reaches its jobs already queued,
and none is refused for it.

**Run `pi-dispatch triggers check` with this release before you restart on an existing triggers file.** This release
refuses a near miss of the new key under `run` (`thinking`, `thinkingLevels`, `thinkLevel`, `thinkingEffort`,
`reasoning`, `reasoningLevel`, `reasoningEffort` or `effort`, in any case or spelling of separators), which 5.6.2 loaded
and dropped. A worker, receiver or poller started on such a file refuses to start. The check, and doctor's
`triggers.file` line, name the key and say `did you mean run.thinkingLevel?`: rename it to `thinkingLevel` (with one of
the seven levels) or delete it.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | `run.thinkingLevel` needs version 20 (the writer stamps it); a file without it keeps its version. A near miss of the key under `run`, which 5.6.2 dropped, now refuses the file: check it first (above). |
| Job data | A job that carries `thinkingLevel` is version 20, a trigger's or, since this release, a managed fork's chosen level too, so a worker of an earlier release defers it (`newer-release`) rather than read a trigger's level as a fork's; every other job keeps its version. A fork with a level, queued by this release's console while an earlier worker serves the queue, therefore waits for an upgraded worker. |
| Run records | NEW `thinking: { requested, effective }` on a run whose job asked for a level (closed words; `effective` null where no container reported one), and `thinking: { requested: null, effective, skipped: "triggers-unreadable" }` on a trigger's job whose pickup could not read the worker's triggers file, one that exists (a host with no triggers file records nothing); every other record is byte for byte what it was. Two new reasons, `job-image-run-thinking-level-unsupported` and, now named in the record's list, `thinking-level-unsupported`. A console of an earlier release ignores `thinking`. |
| Exit line | The runner's signed exit line carries `thinkingLevel`, the level the session started at, on a job that asked for one; an earlier worker drops it. |
| Valkey keys, `.env` | UNCHANGED, checked: no new key and no new setting. `PI_RUN_THINKING_LEVEL` is a container variable the worker writes, reserved like `PI_THINKING_LEVEL`. |
| Mixed versions | Upgrade every worker, receiver and console host and release the job image before a trigger sets a level. Rolling back across it while such jobs are queued leaves them waiting as `newer-release` until they are cancelled or a host of this release takes them. |

#### Work records (#1309)

Each issue or pull request a job ran on gets a [work record](work.md): every run on it, why each started and what the
item cost so far, read by `pi-dispatch status --target`. Nothing is refused and nothing needs moving.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `work:i:<item>` (an item's record, JSON version 1) and `work:pr:<item>` (a job's own pull request joined to its issue), each kept 35 days after its last write; `work:due:<forge>` (the items each forge's look follows, by their next look) and `work:open:<project>` (each project's followed items, for its bound), with no expiry, an item leaving them when its looks stop; `work:rate:<forge>` (the forge's budget as its last answer said, until its reset) and `work:looks:<forge>:<minute>` (the fleet's looks that minute, two minutes); and `work:f:<item>`, each item's lane facts, written with its record and kept as long. A record written by a newer release is read as unreadable and left as it is, never shown as no work. |
| Run records, job data, triggers file | UNCHANGED, checked: a run's cause is read from its job when the record is written, so no run record gains a field. |
| Mixed versions | Safe in every order. A worker of an earlier release writes no record and looks at no pull request, so until every host is upgraded an item lists only the runs that ended on upgraded hosts. |
| Rolling back | Safe: an earlier release never reads the keys. The records and joins expire 35 days after their last write; the `work:due:*` and `work:open:*` sets have no expiry, so after a rollback you may delete them (`valkey-cli --scan --pattern 'work:due:*'` and `'work:open:*'`, then `DEL`). |

#### The Google AI Ultra plan as a subscription connection (#1397)

A connection can bind `google-ai-ultra` and sign the plan in on its owner host, from `pi-dispatch auth login` or the
console ([subscription authentication](subscription-auth.md#google-ai-ultra-plan)). A job or a resident on one of the
plan's four models then runs on the connection's access token, on a job image that declares `googleAiUltraAuth`
([jobs and residents on the plan](subscription-auth.md#jobs-and-residents-on-the-plan)). pi prices the plan's models
at $0, so a plan call is counted at the Gemini API list price of the same model: `run.maxSubscriptionUsd` holds a plan
job, a resident's `dayHoldUsd` bounds its plan calls, and the insights show the plan's work at that price, as notional
([costs](costs.md#the-google-ai-ultra-plan-at-the-gemini-api-list-price)). A trigger that sets the allowance on the plan
needs nothing new.

**Release the job image with the worker and the console for Google jobs.** The worker asks `googleAiUltraAuth` (with
`subscriptionLease` and `credentialRefresh`) of a Google job's or resident's image, so on an image from before this
release every job on the plan is refused before it spends (`job-image-subscription-auth-unsupported`, a resident's
`image-capability`): rebuild derived images on the new base, and pin a resident's entry to the new digest. A worker from
before this release refuses every job on a bound Google row (`auth-capability-unsupported`), and a console from before
it says a Google connection cannot run jobs.

**Upgrade every host and the console before you add a Google row to the connections file.** A worker of an earlier
release does not know the row and refuses the whole file, so every binding on that host fails closed: every
subscription job there is refused, ChatGPT and Claude ones included, until the host is upgraded or the row is taken
out. A console of an earlier release cannot read the file's bindings either, and drops a newer host's Google sign-in as
no longer kept.

| Stored state | What changes and how to move it |
|---|---|
| Connections file (`PI_AUTH_CONNECTIONS_FILE`) | A new row shape for `google-ai-ultra`, with `client` and `acceptsGoogleUnpaidServicesTerms`. Every existing row parses as before and keeps its binding signature, so a job admitted before the upgrade is not refused after it. |
| Private auth store | A Google connection's file also holds its DPoP key, Google's last nonce, the client id and when the grant began. Other connections' files are unchanged. |
| Run records | Two new reasons, `auth-policy-google-client` and `auth-policy-unpaid-terms`, and `notionalProviders` may name `google-ai-ultra`: a plan call is notional, counted in `tokens.cost`, its usage row and `tokens.costNotional` at the Gemini API list price of the same model, so its billed part is $0. A console of an earlier release shows that figure as notional at "list price", without naming the Gemini API. |
| Valkey keys, triggers file | No new key, and the triggers file is UNCHANGED, checked. A sign-in's published record may hold a `notice` step, which only this release's console reads. A Google connection's `dispatch:subscription-quota:<digest>` record may hold a `monthly` window, the plan's allowance used up, which only this release writes or reads: a worker of an earlier release never binds the plan. |
| Failover evidence | A job's signed `providerFailure` (in its run record and its model attempt key) may carry the code `plan_allowance_exhausted` with `subscriptionProvider` `google-ai-ultra`. Only a job on the plan carries it, and an earlier release runs none. |
| Credential drop | A `google-ai-ultra` row may appear in a running job's drop (the access token alone); the version-1 shape is unchanged. |
| Mixed versions | Release the job image, the worker and the console together, and upgrade every host before a Google row is added. A job image from before this release has no `googleAiUltraAuth` and refuses a Google entry; the worker refuses such a job before it reaches that image. The receiver has none. |

#### A question's summary (#1356)

A job that asks with `await_human_input` may say what it asks in short, in `summary`, which a person reads first
([questions](questions.md#a-request-that-explains-itself)). The worker offers it with a new flag beside the request
fields' and keeps it with them. Nothing is refused and nothing needs moving: release the job image and the worker
together to have it, in either order.

| Stored state | What changes and how to move it |
|---|---|
| Job environment | New `PI_REQUEST_SUMMARY`, `1`, wherever `PI_REQUEST_FIELDS` is written. A runner of an earlier image ignores it and offers the tool as it was; a worker of an earlier release never writes it, so its runner sends no summary. |
| Session folder | `question.json`'s ask `request` may carry `summary`. The file stays at version 1 and at 256 KiB at most. |
| Valkey keys | `run:question:q:<id>`'s private `request` may hold `summary`. No record version changes: a worker or console of an earlier release keeps it and draws the fields it knows. |
| Mixed versions | Safe in every order: a summary is sent only by a runner whose worker wrote the flag, which only a worker of this release does. |

#### pi 1.10.0 (#1403)

Jobs, the worker and the console move from pi 1.9.0 to 1.10.0, including 1.9.1's changes. Upgrade the job image,
worker and console together as [the order](#the-order) describes.

- **Review Radius references before upgrading, then run doctor before resuming.** Radius retired `radius/balanced`; a trigger or resident that still names it is
  refused as an unknown model. Choose its replacement explicitly. Radius's current default is
  `radius/deepseek-v4.1-flash`, which still has no verified local cost bound and remains refused under a dollar cap.
- **GPT-6.3 Astra is available** as `openai/gpt-6.3-astra` and `openai-codex/gpt-6.3-astra`, with the existing API-key
  and ChatGPT connection paths. It has no thinking level `off`; pi clamps the session to a supported level. The cost
  guard covers its tiered prices, cache writes and the full output limit when ChatGPT drops an explicit output cap.
  No trigger, model list, connection binding or spend cap is changed for you.
- **The Radius terminal startup popup is disabled.** The pinned pi artifact turns its intro off; a regression test
  refuses a later bump that restores it. No user settings file is rewritten.
- **MCP still connects before a job can spend.** pi now exposes connecting servers as pending namespaces to
  codemode. The job waits for every enabled server as before, and keeps its existing failure reasons and bounded
  shutdown. Extensions that registered late tools from codemode's `reachesTools` hints need to declare them with
  `pi.registerPendingNamespace(namespace, ready)` instead: codemode no longer returns reached tools. The job's guarded
  API passes the new registration through. The terminal also gains pi's faster transcript rendering and model-switch
  prompt corrections.

| Stored state | What changes and how to move it |
|---|---|
| Run records, job data, triggers and settings | UNCHANGED, checked. No migration or older-state detector is needed. A retired catalog reference is an operator's model choice, not a stored format to rewrite. |
| Desk state and sessions | UNCHANGED, checked against pi-durable 1.10.0 and pi's session contract. The rollback restriction across pi 1.9.0 below still applies. |
| Valkey keys and backup paths | UNCHANGED, checked. No new key family, file or directory. |

### 5.6.2

#### Named locks, so the jobs of triggers that name one run one at a time (#1394)

A trigger may name up to four locks (`run.locks`), and every job of every trigger that names the same lock runs one at a
time, on any host, oldest first ([named locks](locks.md)). **Upgrade the worker, the receiver and the console on every
host before a trigger names the first lock**: the field makes the triggers file version 19, which a worker of an earlier
release reads as newer, holding every job, and a receiver of an earlier release keeps its last good file. A
`scoped-limits.json` row whose scope starts with `lock:` is now refused, at boot and on a reload. The job image has no
change.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | `run.locks` needs version 19 (the writer stamps it); a file without it keeps its version. |
| Job data | A job that carries lock names is version 19, so a worker of an earlier release defers it (`newer-release`); every other job keeps its version. |
| Valkey keys | NEW `lock:q:<h>` and `lock:w:<h>` (the waiting line and when each job first met the lock, 7 days after the last ask), and the holder in `slot:s:<h>:0`, `h` the hash of `lock:<name>` (`INT-NAMED-LOCK-KEYS`). A lease and a line: deleting them frees the lock and resets the wait clocks; nothing to move or back up. |
| Defer records, `/feed` | `defer:job:<id>` gains `lock`, `place` and `giveUpAt` on the new reason `lock-busy`; the `deferred` line gains `lock` and `holder` (null on every other wait). A console of an earlier release shows `lock-busy` as a reason it does not know. |
| Run records | Two new reasons, `lock-wait-expired` and `lock-invalid`; nothing else changes. |
| `.env` | NEW `PI_LOCK_WAIT_MAX_MS`, 2 hours when unset; per host. |

#### pi 1.9.0 (#1390)

Jobs, the worker and the console run on pi 1.9.0. What moves for an operator:

- pi's model catalog drops 22 models and adds 70. None of the dropped ones is named by this release's defaults,
  starters or examples. Among those dropped: `opencode`'s `claude-sonnet-4-5`, OpenRouter's `openai/gpt-4`,
  `mistralai/mistral-large` and `mistralai/mixtral-8x22b-instruct`, and the Qwen Token Plan's `glm-5`, `kimi-k2.5`
  and `MiniMax-M2.5`. A trigger, a resident, `PI_MODEL` or `PI_ALLOWED_MODELS` that names one is refused before its
  job starts (`model-unknown`), and `pi-dispatch doctor` names each. Move it to a model the catalog lists, or define
  it in the overlay's `models.json`.
- A new provider, `google-ai-ultra`, signs in to a Google AI Ultra plan, on the new api `google-interactions`.
  A subscription connection signs it in on its owner host, and a bound job or resident runs on it (#1397, below). An
  unbound job on it is refused before it spends (`provider-unconfigured`), `pi-dispatch doctor` fails
  `PI_PROVIDER=google-ai-ultra` without a binding, and the console shows it as a provider with its own setup and no key
  form. For Gemini on an API key, use provider `google`.
- codemode finds tools differently. A script looks tools up with `api()`, and `codemode.inlineBudget` now defaults
  to 0, so the prompt inlines no tool declarations and the codemode tool's description is about a third as long.
  A connected MCP server is now listed in the `codemode` prompt section with its description
  ([mcp.md](mcp.md#in-the-job)), cut at 250 characters as the `mcp_servers` section already cut it.
- The worker now takes an overlay `mcp.json` server's `description` of at most 250 characters, where it took 300,
  since pi shows no more than that of it. A server with a longer one is refused, as any server the overlay gets
  wrong.

| Stored state | What changes and how to move it |
|---|---|
| A desk's `/state/desk` | pi-durable's `pi.live` document moved from version 3 to 4, and an older pi-durable refuses a newer document (`checkRecordVersion`). A desk that ran on this job image cannot resume on an older one: **do not roll a desk's job image back across this bump**. The other way is safe: pi-durable 1.9.0 migrates a document an earlier image wrote. |
| Overlay `mcp.json` | A server whose `description` is longer than 250 characters is refused: shorten it. |
| Valkey keys, run records, triggers file | UNCHANGED, checked. |
| Mixed versions | Release the job image, the worker and the console together, as for pi 1.8.0. A worker of an earlier release still knows the dropped models and admits a job the new job image then refuses as an unknown model, and still takes a 300-character MCP description, which pi shows only the first 250 characters of. |

#### Back up now and Restore from the console (#1322, #1293)

A person backs a host up and restores it from the Backup card of Updates; the host's worker runs the deployment's own
`pi-dispatch backup` or `restore` as a run its service manager keeps (a transient systemd unit, a launchd job), after a
preview ([backup.md](backup.md#back-up-now-and-restore-in-the-console)). The commands gain `--check --json` and
`--report`, and both now take the deployment's setup lock. **Release the worker and the console together**: a worker of
an earlier release answers both requests as an operation it does not know (`unsupported`), and the console says so;
nothing is done. The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Deployment `.env` | NEW key `PI_BACKUP_DIR`, the folder a host's backups go into, each a new folder named for its time. Unset, that host offers no Back up now. The worker reads it at each request, so setting it needs no restart. Changed only on the host's own console, or in the file. |
| Deployment folder | New file `.pi-dispatch-backup-run.json` (0600), the record of the last backup or restore the console asked for, written by the worker and rewritten by the run; on macOS `.pi-dispatch-backup-run.plist` and `.pi-dispatch-backup-run.log` beside it, removed or replaced by the next run. None is backed up. A backup or restore holds the setup lock (`.pi-dispatch-setup.lock`) while it runs. |
| Valkey keys | NEW `host:backups:<host>` `{ v, host, at, dir, backups, more, unsafe, last }`, 15 minutes, published every minute by each host's worker from its files. Deleting it changes nothing; nothing to move. |
| Console audit log | Two new write kinds, `host-backup` and `host-restore`. |
| Mixed versions | A console of an earlier release shows no Backup card. A backup taken by hand with a release before this one restores as before: its manifest is unchanged. A backup run by hand now waits for an upgrade or a pi update that holds the setup lock, and is refused while one does. |
| Job data, run records | Nothing changes, and no version moves. |

#### Update pi on a host, Run canary from Models, and a worker's children stopped gracefully (#1293)

A person updates the pi a host's worker account runs as its own from Updates (Update pi on each host), and runs a model
canary from Models on the host that kept its runs (Run canary, paid); each host's worker runs it after a preview
([Updates](console.md#updates), [canaries](canary.md#run-canary-from-models)). A worker that stops or restarts now sends
each child it runs a SIGTERM and waits up to 20 seconds before it kills it, so a canary stops its replay's container and
gives the deployment lease back first. **Release the worker and the console together**: a worker of an earlier release
answers both requests as an operation it does not know (`unsupported`), and the console says so; nothing is done. The
job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `updates:pi-update:<host>` `{ v, host, at, state, before, after }`, 7 days, written by a host's worker when a person's pi update ends (`INT-UPDATES-KEYS`). Deleting it changes no job; nothing to move. |
| Deployment folder | Nothing new. A pi update holds the deployment's setup lock (`.pi-dispatch-setup.lock`) while it runs, at most ten minutes; a setup step or an upgrade asked meanwhile is refused as busy. |
| Console audit log | Two new write kinds, `host-pi-update` and `host-canary` (the canary's audit row carries its reserve, the cap). |
| Mixed versions | A console of an earlier release offers neither button. A canary run from a terminal on a host of this release stops gracefully on Ctrl-C at any step, as one asked of its worker does. |
| Job data, run records | Nothing changes, and no version moves; a canary's replays write the run records they always did. |

#### Upgrade a host from the console, and units that set the umask (#1293, #1339, #1371)

A host's worker upgrades its own deployment folder when a person asks from the console, and every unit `service install`
writes sets the umask of what its service writes to 022. **Release the worker and the console together**: a worker of an
earlier release has no Upgrade, and the console says so. The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Deployment folder | New file `.pi-dispatch-upgrade.json` (0600), written by the worker before an Upgrade installs anything: the exact versions it replaces and the ones it installs. Only that host's next Upgrade reads it, for its Undo. Nothing to move. |
| Service units | The worker's, the receiver's and the console's units gain `UMask=0022` (systemd) and the `Umask` key (launchd). A unit installed by an earlier release keeps working and counts as setup's own; doctor names it and the command that installs it again (`pi-dispatch service install --force`, with `--receiver` or `--console`). Until it is installed again, a host whose session umask is 002 writes its run records and the settings overlay group-writable. |
| Console audit log | A new write kind, `host-upgrade`. |
| Mixed versions | A worker of an earlier release answers Upgrade `unsupported` (one from before host requests takes no requests at all): the console names its version and folds the commands. Nothing else is written differently. |
| Valkey keys, job data, run records | Nothing changes, and no version moves. |

#### The GitHub App made from the console, and every setup step a button (#1265, #1293)

The console's Set up page makes the GitHub App with buttons, through `pi-dispatch setup github --frames` on its own host
under the host setup grant ([from the console](github.md#from-the-console)), and copies its key to other hosts sealed to
each host's key. A viewer's invitation moved to Access. **Release the worker and the console together**: the console
runs the worker's `setup github --frames`, which an older worker does not have (its setup then refuses, and the card
says the setup did not answer). The receiver and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| Deployment folder | `github-app-<slug>.pem` (or `merge-app-<slug>.pem`) at 0600, and the App's `.env` lines, as `setup github` writes them. Nothing new to move or back up beyond what `setup github` made. |
| Another host's `.env` | `GITHUB_APP_PRIVATE_KEY` (or `MERGE_APP_PRIVATE_KEY`) where the key was copied there, the PEM on one line with `\n` for each newline, the form the worker already reads. |
| Valkey keys | Nothing new: a copy rides a secret's sealed `env-set` request, removed as it ends. |
| Console audit log | Six new write kinds, `github-app-create`, `github-app-callback`, `github-app-write`, `github-app-installation`, `github-app-share` and `github-app-end`, never a key, a secret, a code or an address. |
#### A subscription signed in, signed out, read and trialled on its own host from the console (#1293)

A person signs a subscription connection in or out, reads its usage and authorizes a quota trial from Connections and
Models, each done by the worker of the host that owns the connection; what the provider asks during a sign-in is
answered on the page and sent to that host sealed to its key ([signing in from the
browser](subscription-auth.md#signing-in-from-the-browser)). **Release the worker and the console together**: a worker of
an earlier release answers these requests `unsupported`, and a console of an earlier release offers none of them. The
job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `host:login:<host>:<session>`, a sign-in under way and its steps for the page (never an answer), gone two minutes after it ends ([backup](backup.md)). A sealed answer's request is removed as it ends and its answer kept two minutes at `host:req:result:<host>:<id>`, as a secret's is. Nothing to move. |
| Subscription store and quota keys | Written by the same code `pi-dispatch auth` runs on the host; nothing changes in their shape. |
| Console state folder | NEW `console-seal-pins.json` beside the console tokens file (0600): the seal key id the console saw first per host, kept so a restart forgets none ([backup](backup.md)). Made at the first preview that reads a host's key. A console of an earlier release kept the pins in its memory and ignores the file; nothing to move. |
| Console audit log | Six new write kinds: `host-auth-login`, `host-auth-logout`, `host-auth-usage`, `host-auth-trial`, `host-auth-login-answer` and `host-auth-login-cancel`, never an answer. |
| Mixed versions | A worker of an earlier release has no `auth-*` operation and answers `unsupported`; the console says so and keeps the command folded. A worker that publishes no seal key gets no Sign in. On the console's own host whose worker takes no requests, its browser sign-in (#1193) works as before. |
| Job data, run records | Nothing changes, and no version moves. |

#### A host's secrets set from the console, sealed to its key, and a project's bundle on its page (#1293)

A person sets a secret of any host's `.env` (a forge token, a webhook secret, a provider's API key) from Connections,
write-only, sealed to that host's own key; Generate secret makes a receiver's webhook secret; and a project's secret
bundle is bound on its page ([a host's secret values](secrets.md#a-hosts-secret-values)). **Release the worker and the
console together**: a console of this release offers no secret form for a host whose worker publishes no seal key. The
job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Deployment folder | NEW `host-seal.key` (0600, the worker's account), made by the worker at its first start where it takes host requests ([backup](backup.md)). Nothing to move: deleting it makes a new key at the next start. |
| Valkey keys | The host's registry row gains `sealKey` and `sealKeyId` (a public key and its id). NEW `host:req:result:<host>:<id>`, a sealed request's answer for two minutes. A worker of an earlier release publishes neither and takes no sealed value; nothing to move. |
| Triggers file | The console now writes `secretBundles` (a project's binding). Its shape is as before, and no version moves. |
| Console audit log | Five new write kinds, `host-secret-add`, `host-secret-replace`, `host-webhook-secret`, `project-bundle-set` and `project-bundle-unset`, never a value or a reference. |
| Mixed versions | A worker of an earlier release reads a sealed request as one it cannot take (`invalid-request`) and writes nothing; the console asks none of it, since its row has no seal key. |
| Job data, run records | Nothing changes, and no version moves. |

#### A resident's messages, and the item reads its worker makes for it (#1266, #1263)

A resident's entry may say who may message it (`messages`: a person, and the residents it names, each pair named by
both entries) and that its worker may read an item's text for it (`forgeRead`) ([its messages](residents.md#its-messages)).
A resident with `messages` starts: its worker delivers the messages to it into `/inbox/messages`, reads its
`/pages/outbox.json` and answers it in `/inbox/outbox.json`, and its runner offers `messages_read`, `message_reply` and
`message_send`, a desk its replies. A resident with `forgeRead` starts too: its worker reads an item its feed named
for it, with the worker's own forge credential, on the host, into `/inbox/items` ([an item's text](residents.md#an-items-text)),
its runner offers `item_text` and a desk may ask for 3 items a cycle. **Release the worker, the job image and the
console together, and rebuild each resident's image from this release's job image before its entry declares `messages`
or `forgeRead`:** an image without the `residentMessages` or `residentForgeRead` capability is refused at the start
(`image-capability`), and a runner of an earlier release refuses `PI_RESIDENT_MESSAGES` and `PI_RESIDENT_FORGE_READ` as
a config error. On GitHub the worker's App mints a read token for the one repository (issues and pull requests, read):
the mint asks for both `Issues: read` and `Pull requests: read`, so an App installation that lacks either answers every
item read `unreadable`, an issue's as well as a pull request's. The receiver
has no change.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | Version 18: a resident entry with `messages` or `forgeRead`, even written `false`. A worker or a receiver of an earlier release holds every job of such a file (`newer_release_hold`) and keeps its last good copy, and a console of an earlier release refuses to write it, so upgrade every worker and receiver, then the console, before you add either field. A file without them keeps its version. |
| Valkey keys | New families, written by the worker, and a person's message by the console (Messages on a resident's page, #1379): `resident:msg:*` (each message, 35 days from its last write), `resident:msgs:*` (each resident's thread of its newest 200, its counter, and the hourly counts, 2 hours), `resident:outbox:*` (an outbox's settlements, written in the same script as the message each settles, pruned to the ids the outbox lists, no time to live, cleared with the outbox file, the entry's `messages` or the entry) and `resident:reads:*` (each resident's item reads that UTC hour, a count, 2 hours) ([backup](backup.md#what-the-valkey-volume-holds)). An outbox settlement may now say `read`; a worker of an earlier release reads such an entry's settlement as none, and refuses the entry `not-built`. Nothing to move. |
| Resident status | `resident:status:<name>` gains `messages: { people }` while the entry declares messages, top-level and only where it does, so its `v` stays 1: a reader of an earlier release builds the row from the fields it knows and drops it. |
| Resident folders | Under `PI_RESIDENTS_DIR/<name>/`: `inbox/messages` (each message a 0444 file, removed once it is answered, withdrawn or expired) and its counter `messages.seq`, the outbox's answer `inbox/outbox.json`, and `inbox/items` (each item read, a 0444 file, a day of them and the newest 50) ([backup](backup.md)). Move them with `inbox/` and `inbox.seq` when a resident moves to another worker. |
| Resident pages | `outbox.json` in `/pages` is reserved, never kept as a page. A worker of an earlier release keeps it as one. |
| Resident audit file | New events `message-sent`, `message-replied`, `message-delivered`, `message-refused`, `item-read` and `item-read-refused`, and the fields `peer`, `message`, `digest` and `item`, never a text. All six are written now, a refusal past its resident's hour as one row for the hour; a reader of an earlier release drops such a row, as it drops any it does not know. |
| Resident words | Two new refusals, `messages-not-built` and `forge-read-not-built`, which only a worker of an earlier release gives (for an entry with `messages` or `forgeRead`). A console or CLI of an earlier release shows the reason without its sentence. |
| Job image | New capabilities `residentMessages`, required of a resident's image when its entry declares `messages`, and `residentForgeRead`, when it has `forgeRead`. |
| Console | The fleet chat may not propose either field on a resident, at any spelling, as it may not propose an exchange; a person's own form and a delete's Undo carry them. |
| Job data, run records | Nothing changes, and no version moves. |

#### A central list may keep its items from its projects' jobs and residents (#1346)

A list's declaration may say that its projects' jobs and residents may not move or pin its items
([central lists](roadmaps.md#central-lists)): the Lists tab's Add and Change forms set it, and `list-add` and `list-edit`
take `projectEdits`. Such a list is offered to none of them, and a move or a pin that names it is refused
`no-project-edits`. People, operators' agents and the fleet chat still move and pin its items. **Release the console and
the worker together.** The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | No new key. `roadmap-list:<id>:config` may hold `projectEdits: false`, stored only when false, so a list declared before this release keeps its exact text and reads as on. A resident's settled ask, `resident:roadmap:<name>`, may hold the new reason `no-project-edits`. Nothing to move. |
| Roadmap audit file, console audit log | No new row: a `list-added` or `list-changed` row's `config` holds `projectEdits: false` where it is off. |
| Job and resident inputs | A list whose switch is off is not in `/job/roadmap-lanes.json`'s `lists` nor in a resident's `/inbox/roadmap.json`, and `PI_ROADMAP_LISTS` is set only where a list is left. A job of a project whose own roadmap is off or in advise mode, and that no other list lets its jobs edit, is offered no roadmap tool, as before central lists. |
| Mixed versions | **The console and the worker go together.** A console of an earlier release keeps only the declaration fields it knows when it writes one again: its `list-edit`, and the drop it stores when a project left `projects.json`, take the switch off the declaration with no word, so the list's projects' jobs and residents get its tools again. A worker of an earlier release ignores the switch: it keeps offering the list to those jobs and residents, and applies their moves and pins. From this release a console's `list-edit` and the drop it stores keep every declaration field they do not know, so a field a later release adds is not lost that way. The Undo of a `list-delete` declares the list again from the fields this console knows. |
| Files, job data, run records | Nothing changes, and no version moves. |

#### Start now, Clear cooldown, and waits that say their numbers (#1336, #1337, #1338, #1339)

A person can start a job held on its date or its wait check now, and clear a model's cooldown, from the console; a job
too big for its host and one waiting for its host's upgrade say their numbers and what is newer. **Release the console
and the worker together** for Start now: an older worker does not read its mark. The job image and the receiver have no
change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | One new key, `wait:start:<jobId>` (`<date or check> <ms> <console name>`, a day), written by the console's Start now and read by the worker's wait gate, never deleted by it. `defer:job:<id>` may hold nine more fields (`memMiB`, `cpuCenti`, `fit`, `fitBy`, `fitLimit` on `size-never-fits`; `newer`, `declared`, `reads`, `release` on `newer-release`), each bounded and absent from an older worker's record. Clear cooldown deletes a `dispatch:model-cooldown:<digest>` key, which the worker sets again on the model's next failure. Nothing to move. |
| Run records | A run a person started now carries `startedNow: { skipped, by }` (`date` or `check`, and the console name). Absent on every other run; no version moves. |
| Console audit log | Two new write kinds, `start-now` and `cooldown-clear`. |
| Mixed versions | A worker of an earlier release never reads the Start now mark: it holds the job to its date, or asks its check again, as before, and the job is not run wrong; start it again once that host runs this release. A console of an earlier release reads the new record fields as absent and says the sentence alone. A cleared cooldown is the key gone, which every release reads as no cooldown. |
| Files, job data | Nothing changes, and no version moves. |

### 5.6.1

#### The fleet chat answers on a card you confirm, and makes the console's writes (#1292)

The [fleet chat](fleet-chat.md#answering-for-you) may draft an answer to a parked question, or a decision on an
approval, as a card that only the person confirms, in their own session, and makes the console's trigger, pause window,
limit, project, pin and central list item writes ([what it changes](fleet-chat.md#what-it-changes)). **The console
only**: the job image, the worker and the receiver have no change (57 tools, under the image's 96), and an answer goes
through the same `parked-answer` and `question-answer` actions, into the same job data, as one from Parked.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | NEW `chat:card:<person>:<conv>:<call>` (an answer card the console drafted, the exact answer it binds and whether it was sent, kept 90 days) and `chat:answered:run:<job id>`, `chat:answered:question:<record id>` (who answered through the fleet chat, for the run page and a resident's page, kept 90 days). An earlier console neither writes nor reads them; one rolled back leaves them to expire. Nothing to move. |
| Agent policy | `parked-answer` and `question-answer` change from `person` to `chat-card`: still refused to every tool and agent token, previewed from the fleet chat only from the card. |
| Audit log | An answer confirmed on a card is the person's row with `asked: "fleet-chat:<conv>"`, a field the log already has. |
| Triggers file, job data, run records | Nothing changes, and no version moves. |

#### The fleet chat reads every section of the console (#1292)

The [fleet chat](fleet-chat.md#what-it-reads) reads Parked, Projects, every roadmap and central list, Automation, Spend
and Fleet, each through the section's own page for the asking person's role, and the page a message is about. **The
console only**: the job image, the worker and the receiver have no change (the console hands the chat its tools, and
the image takes up to 96; the chat has 39 now).

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | `chat:turn:<turn>` (kept an hour) gains the person's `role` and, for a message sent from a page, its `about` path. A turn kept by an earlier console has neither: its reads are a viewer's, the narrower, and `dispatch_page` asks for a path. Nothing to move. |
| Reads of the question and approval stores | An operator's Parked read reads each open request's `blocks` (#1238), read-only. |
| Agent projection | A parked row's `request.priority` (one of four closed words the run record already keeps) now reaches an agent's copy. |
| Triggers file, job data, run records | Nothing changes, and no version moves. |

#### Central lists, the console half

The console's Lists tab (Projects, Lists, `/projects/lists`) declares, draws and moves the
[central lists](roadmaps.md#central-lists), and the Projects section's Timeline draws each list as a header row of its
own, its items as their projects' bars. **Console only, and it needs a worker with the backend half** (below, in the same
release or one released before it): a console of this release beside a worker of an earlier release declares lists that
worker never reads, as the backend half says. The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | No new key: the tab reads `roadmap-lists` and `roadmap-list:*` (below), and opening it writes nothing. A project that left `projects.json` is noted on the page and stored, as before, by the list's next confirm. |
| Console audit log, roadmap audit file | Nothing new: the tab's writes are the backend half's `list-add`, `list-edit`, `list-delete`, `list-move`, `list-pin` and `list-unpin`. |
| Mixed versions | A console of an earlier release has no Lists tab and draws no list on its Timeline; the lists stay in Valkey as they are. |
| Files, job data, run records | Nothing changes. |

#### The fleet chat apart from the resident lists, its state in its header, and its answers in markdown (#1292)

The [fleet chat](fleet-chat.md) is no longer drawn or counted in any list of residents (Overview's Residents card,
Automation's Residents tab and its summary, Automation's All); its state and today's spend are in the chat's header and
on one line under Settings, which links its resident page. Its answers are drawn in a small, safe markdown subset, a
message keeps its line breaks, and a tool row whose answer held outside text carries the mark in place of an empty box.
**The console only**: the job image, the worker and the receiver have no change, and a console of this release beside
any worker reads the same keys it read.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | Nothing new and nothing reshaped. The dock's header reads the fleet chat's state with the rail's count as a page is drawn, the same residents read the dock already made on opening (its status, pause, lease, segments and day ledger), within the same 250 ms. |
| `/api/state` and the agent projection | The fleet chat's resident row gains `fleetChat: true` (for every role, a boolean); no other row changes. `GET /api/chat/state`'s `state` gains `spend` in every state where its entry has a day hold. A client that reads neither is unaffected. |
| Kept conversations | Nothing to move: a kept message is read as it was, and its line feeds, which reached the page as spaces before, now reach it as line breaks. |
| Triggers file, job data, run records | Nothing changes, and no version moves. |

#### Central lists, the backend half

A central list is a roadmap that is no one project's, across up to 10 projects ([central lists](roadmaps.md#central-lists)).
A person declares, changes and deletes one through the console's `list-add`, `list-edit` and `list-delete`; people and
operators' agents move and pin its items (`list-move`, `list-pin`, `list-unpin`); jobs and residents of its projects
edit it through `roadmap_move`'s and `roadmap_pin`'s `list` argument and a resident's `"list"`. The Lists tab and the
fleet Timeline's list rows are the console half (above); the fleet chat reads the lists and moves and pins their items (#1292, above), and declares, changes or deletes none. **Release the worker before the job
image, or with it; release the console and the worker together** for the actions. The receiver has no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | New, nothing to move: `roadmap-lists` (every list's id), and per list `roadmap-list:<id>:config` (its declaration), `roadmap-list:<id>` with `:id`, `:pins`, `:log` and `:placed` (its roadmap, in a project roadmap's shapes), `roadmap-list:<id>:edits:<hour>` (two hours) and `roadmap-list-lock:<id>` (10 seconds). None meets a project's key. **Back up `roadmap-lists` and `roadmap-list:*`** ([backup.md](backup.md)): a list is declared by a person and kept nowhere else. Nothing older is reshaped, so no detector is needed. |
| Projects file | Nothing changes, and no version moves: a list is never in `projects.json`, whose writer rebuilds `{ version, projects }`. A project deleted from it is dropped by each list that names it at the list's next read, with a note. |
| Roadmap audit file | New rows naming `list` where a project's name `project`: a list's moves, pins and unpins as a project's, and `list-added`, `list-changed`, `list-deleted`, `list-dropped` and `apply-failed` for its declaration. |
| Console audit log | New actions `list-add`, `list-edit`, `list-delete` (a person's), `list-move`, `list-pin`, `list-unpin` (an operator's agent's too), as `write` rows as every action's. |
| Job inputs | `PI_ROADMAP_LISTS=1`, beside `PI_ROADMAP_EDIT` and `PI_ROADMAP_BOARD`, where a list names the job's project, and `/job/roadmap-lanes.json` gains `lists`. A job or a resident of a project a list names is offered the roadmap tools even when that project's own roadmap is off or in advise mode. |
| Mixed versions | **Worker first, or with the job image**: a worker of an earlier release refuses a whole edit holding `list`, and never sets `PI_ROADMAP_LISTS`, so a job image of this release under it offers no `list`; a job image of an earlier release under this worker ignores the flag and refuses a `list` argument, so its jobs edit their project's roadmap as before (a job of a listed project whose own roadmap is off or in advise mode is now offered the roadmap tools, which answer off or advise for its own project and offer no list). A resident's `roadmap.json` holding `"list"` is refused whole by an earlier worker. **The console and the worker together**: a console of an earlier release has no list actions; a console of this release beside an earlier worker declares lists that worker never reads, so its jobs and residents are offered no list. |
| Triggers file, job data, run records | Nothing changes, and no version moves. |

#### When a subscription was first found used up, and waits said right (#1340)

A subscription used up with no known reset now records when it was first found so, and the console counts it under
Needs you once it has been so for six hours with no retest or trial under way, never from how long a job has waited. The console also names a
subscription wait's subscription before its model (a sign-in only you can renew no longer reads as renewing itself),
holds All clear back over a subscription status read in part, and the fleet chat can say how long jobs have waited.
Release the worker and the console together. The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | No new key. In `dispatch:subscription-quota:<digest>` a window row exhausted with no reset may carry `since`, and the published status (`dispatch:subscription-status:<host>`) carries `exhaustedSince`. Nothing is rewritten: a stored row without `since` reads its own observation instead. |
| Mixed versions | A worker of an earlier release reads a row with `since` as before and drops it on its next write; the next write by this release starts it again from that row's observation, so the six hours can restart once. A console of this release over a worker of an earlier release, which publishes no `exhaustedSince`, never counts a used-up subscription as one only you can clear (it says nothing rather than guess). A console of an earlier release ignores the new fields. |
| Files, job data, run records | Nothing changes. |

#### A pool's and a role's other models pick up the slack (#1298)

A random pool's job whose drawn model became limited before its run started draws again among the pool's other models
of the same billing, and a role's limited candidate gives way to the next one of its kind
([model failover](model-failover.md), [model roles](model-roles.md)). A model wait's record names every model it looked
at. Release the worker and the console together. The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | No new key. `dispatch:model-selection:v1:*` may move from one candidate to another while it is `selected`, in the shape it always had (`modelWhy` "random", the drawn model as `previous`), so a worker of an earlier release reads it as an ordinary choice. `defer:job:<id>` may hold `strategy` and `models` on a model or subscription wait. |
| Mixed versions | A worker of an earlier release keeps a drawn model and waits on it, and takes a role's first held candidate whatever its limits, as before. A console of an earlier release never asks for `strategy` or `models`. |
| Files, job data, run records | Nothing changes: the run record's `roleChoice` names the candidate a role took, as before. |

#### A wait's record names what blocks it (#1298)

The record the worker writes for a job it puts back in line (`defer:job:<id>`) names what holds the job beside the
reason, a changed pause windows file wakes the jobs a window held, and three waits are said as they are. Release the worker and the console together. The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | No new key. `defer:job:<id>` may hold `scope` (the matched limit row's scope as a 16-hex hash, never the scope), `limit` (its ceiling), `window` (the holding pause window's digest), `connection` (a subscription connection's id), `streak` (how many wait checks in a row answered unreadably) and `dispatcher` (a paused dispatcher's id), each only where it applies. New reasons: `dispatcher-paused`, `recovery-retry`. A record lives as long as its wait, so nothing stays in the older shape. |
| Mixed versions | A console of an earlier release asks for the fields it knows by name, so it never reads the new ones, and shows the two new reasons as "Recorded reason: ..., no explanation yet", which is true. A console of this release over a worker of an earlier release reads no blocker fields and says what it said before. A worker of an earlier release does not wake held jobs when its pause windows file changes, so a deleted window keeps them waiting to its old end on that worker. |
| Files, job data, run records | Nothing changes. |

#### A project whose id one of the console's own pages takes (#1285)

The console makes no new project of the id `timeline` or `lists` (the Projects section's Timeline and its Lists)
and says why; a project a file already names with one keeps working, doctor warns about it, and its Overview opens
at `/projects/<id>/overview`, an address every project's Overview now answers on.

| Stored state | What changes and how to move it |
|---|---|
| Projects file | Nothing to move. A file that names such a project loads as before; to give it the plain address, move it to another id (its runs, scoped limits and roadmap name the old one). |
| Mixed versions | The console and the worker may ship apart: an older console links such a project's Overview to the Timeline as before, and an older doctor says nothing of it. |

#### The roadmap's item reads measured on GitHub, GitLab and Forgejo (#1274)

The roadmap's item reads were measured against live forges. One reader changes: a Forgejo repository with
dependencies switched off now reads whole (each read of it said cut before, so the cadence never kept its facts).

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | Nothing to move. |
| Forge reads | Forgejo: one more request a repository a read, `GET /repos/{owner}/{repo}`, with the token it already reads with. |
| Mixed versions | Worker only. An earlier worker keeps reading as before. |

#### Adding a roadmap's items on its board, and making new ones (#1294)

On a project's Roadmap tab an operator adds an item by its reference or its address on the forge (the Add box), adds
an open item no lane holds (Not on the roadmap), or makes a new issue and adds it (Make a new item), each with an Undo;
the fleet chat adds at once (`dispatch_roadmap_add`) and proposes a new issue as a card (`dispatch_roadmap_make`)
([Adding and making items](roadmaps.md#adding-and-making-items)). Release the worker and the console together: an item
the last read does not hold, and every new issue, are asked of the worker that serves the project's roadmap trigger,
which reads the item, opens the issue with its own forge identity (on GitHub with the App a token minted with Issues
write, which the App must grant; with a PAT or the gh CLI that token as it is), and places it. The receiver and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | New `roadmap:<p>:asks`, a hash of a person's asks (an add, a make), the whole key expiring 30 minutes after its last write; nothing to move. A log row in `roadmap:<p>:log` (and `PI_LOGS_DIR/roadmaps/`) of an add or a made issue adds `ask: "add"` or `"make"`; `roadmap:<p>:items` may hold an item added since the last read, until the next read. |
| Roadmap audit file | New rows of a make: `make` before the create call, then `made` with its reference, `make-refused` or `make-unknown`; references, never words. |
| Console audit log | New actions `roadmap-add` and `roadmap-make`, as `write` rows as every action's. |
| Mixed versions | A worker of an earlier release takes no ask: it never reads `roadmap:<p>:asks`, so an add of an item outside the last read, and every make, waits and then says "no host took it" after 15 minutes, and nothing is made or placed; an add of an item the last read holds works, since the console places it alone. A console of an earlier release has no Add box or Make, draws a row with `ask` as a move from no lane, and never shows the asks; the key goes 30 minutes after its last write. |
| Projects file, triggers file, job data, run records | Nothing changes, and no version moves. |

#### Moving a roadmap's items on its board, with an Undo (#1294)

On a project's Roadmap tab an operator drags items between lanes and within one (several at once), or uses each item's
Move menu, and each move applies at once with an Undo; a Gantt row is dragged within its lane; the fleet chat's
`dispatch_roadmap_move` takes a place in the lane and several items ([the Roadmap tab](roadmaps.md#the-roadmap-tab)).
Release the worker and the console together: the console's `roadmap-move` reads the new fields through the worker's
planner (`roadmap-person.mjs`, built into the console's bundle), and the receiver and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | No new key. `roadmap:<p>` holds lanes in the order a person set; a several-item move's row in `roadmap:<p>:log` (and `PI_LOGS_DIR/roadmaps/`) adds `applied` and `changes`, the shape an update's row already has; a row's `to` (or `from`) may be null where an Undo took an item off the lanes or put it back. |
| Console audit log | No new action: each move, and each Undo, is a `roadmap-move` row, as before. |
| Mixed versions | The console carries the worker's planner in its own build, so the fields it sends (`refs`, `position`, `above`, `below`, `places`, a `lane` of null) are always read by the planner they were made for; no running worker plans a console's move. A console of an earlier release refuses each of those fields by name (it takes `project`, `ref` and `lane` only), so its page has no drag and its Undo stays a sentence. A worker of an earlier release reads what the new console writes as it reads any roadmap: the order within a lane is kept, an item an Undo took off the lanes is one no lane holds, judged as any new item is (the flow may add it to Later, alone where `add-later` allows it), and a several-item row is drawn by an earlier console as its first item's move. |
| Projects file, triggers file, job data, run records | Nothing changes, and no version moves. |

#### A roadmap's marks in the cards' tones, short references and room on its tab (#1289, #1291)

The Roadmap tab, a project's Overview and the Projects section's Timeline draw a roadmap's marks in the tones the
design cards give them (blocked yellow, an open pull request and done green, pinned grey), with a legend under the
Gantt; references are shown short where the project's repositories leave no doubt (Home's Now by project too), the lanes and the Timeline take the
page's whole width, and each item's Move and Pin fold behind a small Move ([the Roadmap tab](roadmaps.md#the-roadmap-tab)).
The console alone changes and may be released on its own: nothing it stores or reads changes, and the worker, the
receiver and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| Everything | Nothing: no file, key, job data or run record changes, and no version moves. A console of an earlier release draws the tab as before. |

#### What waits for a person and what was done, on a roadmap's Timeline (#1254)

A resident's open question that names an item parks that item on its roadmap (for an operator); a roadmap update may
say what each item waits for (`waitsFor`), drawn as parked from that day; and each read of a project's items reads
what its repositories closed in the last 14 days, drawn as finished bars ([roadmaps](roadmaps.md#what-was-done)).
Release the worker and the console together. The job image and the receiver have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | No new key. `roadmap:<p>:items` (the last read's facts) gains `entered` on each item (when the facts first saw it on Now, Next or Later), `done` (what was closed in the last 14 days, at most 50: reference, member, kind, when it was opened and closed, how, and where it entered), `doneCut`, each repository's `done` state, and `enteredHeld` (the entry of an item a read missed because its repository went unread or was cut, only when there is one). `roadmap:<p>` may hold `waitsFor` on its roadmap, only while an item waits, so a roadmap with none keeps the id an earlier release gives it. The facts are written again at every read, at least every half hour while a roadmap is on, so nothing stays in the older shape and no detector is needed. |
| Job files | `/job/roadmap.json` always holds `waitsFor` (each item that waits and since when). `/outbox/roadmap.json` may hold `waitsFor`. |
| Forge reads | Each read of a project's items also reads each repository's closed lists (on GitHub one GraphQL query and up to two more pages of each list, elsewhere a few requests, Forgejo's each followed by an empty page that ends it; a pull request list in the order of last change read on while a page ends inside the 14 days, at most three pages), every repository's at once within 20 seconds, with the token its open items were read with: no second token is minted. |
| Mixed versions | A worker of an earlier release refuses an update holding `waitsFor` whole, as `plan-invalid` (`plan`, `unknown-key`), and applies nothing of it: a flow writes waits only when its snapshot holds the key, which only this release's worker writes. A worker of an earlier release writes the facts without `entered` or `done`: while it serves a roadmap's trigger the Done fold says what was done is not known, and an item's entry starts again when this release next writes the facts. A worker or console of an earlier release keeps a roadmap's waits on a person's move (it copies the roadmap) and drops them when it applies an update or a proposal. A console of an earlier release draws none of it. |
| Projects file, triggers file, job data, run records | Nothing changes: `waitsFor` is the outbox file's and Valkey's, neither of which a version number covers, so no version moves. |

#### The roadmap's job tools in the closed lists (#1286)

`roadmap_move`, `roadmap_pin` and `roadmap_drive` join the closed list of tools pi-dispatch gives a job, in the job image,
the worker and the console's build. A run page then names them as the job's own, and `run.excludeExtensionTools: ["roadmap_move"]` is
refused when the triggers file loads, with the sentence every other job tool's name gets.

| Stored state | What changes and how to move it |
|---|---|
| Run records | A record's `loaded.tools.job` may name the three roadmap tools. Nothing to move. |
| Mixed versions | **Release the worker and the console together, before the job image or with it.** A worker of an earlier release refuses a run's whole `loaded` record when `tools.job` names a tool outside its own list, so a new job image beside an older worker loses what every run with a roadmap tool armed loaded. The console reads each record through the worker code its build carries, so an older console shows such a record's `loaded` as could not be read. A new worker and console beside an older job image are safe: the older image never names them. |
| Triggers file | A trigger whose `run.excludeExtensionTools` names a roadmap tool is refused at load by a worker of this release; an earlier one let it through and the job stopped on `exclude-tool-not-loaded`. |

### 5.6.0

#### Roadmaps per project, kept by a flow, shown as lanes and a Gantt, edited by people, agents, jobs and residents, and able to start runs (#1254)

A project in `projects.json` may hold a `roadmap` block, and a cron entry with `run.roadmap` runs a flow that keeps the
project's open issues and pull requests in Now, Next, Later and Not planned ([roadmaps](roadmaps.md)). pi-dispatch
checks each update, keeps the roadmap in Valkey, and shows it on the project's Roadmap tab as lanes or a Gantt, and on
the Projects section's Timeline. People, agents, jobs and residents of the project move and pin its items; in drive
mode, once its shadow record meets the bar, the roadmap starts the drive trigger's label job for the item at the top of
Now ([real starts](roadmaps.md#real-starts)). Release the job image, the worker, the console and every receiver
together, and upgrade all of them before any project holds a roadmap block.

| Stored state | What changes and how to move it |
|---|---|
| Projects file | Version 2: a project holding a `roadmap` block. Every other file stays at version 1. A worker of an earlier release refuses to start on a version 2 file and keeps the projects it had on a live edit, and a console of an earlier release cannot read it. |
| Triggers file | New `run.roadmap` (`{ project }`, a cron entry on a folder only) and `run.roadmapDrive` (`{ project }`, a label trigger only). No triggers file version moves: a loader of an earlier release drops either field, so its roadmap job runs the flow with no `/job/roadmap.json` and nothing is kept, and its label trigger is no drive trigger. |
| Job data | Version 18: a run drive started carries `startedBy: "roadmap-drive"` and `roadmapDrive`, which a worker of an earlier release defers (`newer-release`) until one that reads them takes it. |
| Valkey keys | New per project `<p>`: `roadmap:<p>` and `roadmap:<p>:id`, `:proposal`, `:pins`, `:last`, `:log`, `:items`, `:placed`, `:view`, `:edits:<hour>` (two hours), the drive journal `:drive` and `:drive:compared`, the switch `:drive:real` and the starts it claimed `:drive:claims`; outside the prefix `roadmap-lock:<p>`, `roadmap-due` and `roadmap-daily`, the stop every worker reads `roadmap-drive:stop`, and a resident's settled edits `resident:roadmap:<name>`. None expires but the lock (10 seconds) and the hourly counts. **Back up `roadmap-drive:stop`**: a lost one lets drive start runs again that someone stopped ([backup.md](backup.md)). |
| Files | Every roadmap change is first written to `PI_LOGS_DIR/roadmaps/YYYY-MM.jsonl` (0600, its folder 0700); a change that cannot be written there does not apply. Back the folder up with the rest of the logs. |
| Job and resident files | A roadmap job reads `/job/roadmap.json` and writes `/outbox/roadmap.json`. A job of a project in keep or drive mode reads `/job/roadmap-lanes.json` and gets `PI_ROADMAP_EDIT=1` (and `PI_ROADMAP_BOARD=1` for pins, drive and Not planned), which offer `roadmap_move`, `roadmap_pin` and `roadmap_drive`; a job image of an earlier release offers none, and its job asks nothing. A resident writes `/pages/roadmap.json` and reads the answer in `/inbox/roadmap.json`. |
| Run records | A roadmap run gains `roadmapUpdate` (what the flow read and what became of each change), and a run drive started `startedBy` and `roadmapDrive`. A reader of an earlier release skips them. New reasons: `roadmap-off`, `roadmap-no-project`, `roadmap-snapshot-oversize` and `roadmap-drive-off` ([reasons](reasons.md)). |
| Console audit log | New actions `roadmap-move`, `roadmap-pin`, `roadmap-unpin`, `roadmap-apply`, `roadmap-dismiss`, `roadmap-settings`, `roadmap-view`, `roadmap-update-now` and `roadmap-drive-on`, `-off`, `-stop`, `-resume`. A console of an earlier release reads such a row as an action it does not know, never as a broken chain. |
| Mixed versions | A worker of an earlier release ignores a roadmap's edits, starts nothing for it and reads none of the keys above. A console of an earlier release draws no Roadmap tab. |

#### The console in eight sections, with new addresses (#1257, #1259)

The console's bar now holds eight sections, Home, Parked, Runs, Projects, Automation, Fleet, Spend and Settings, each
with its own row of tabs, and the More menu is gone. Projects gains a list of every project, a project's own Overview
and Runs, and Automation one list of everything that starts work on its own. Many pages moved to new addresses, such as
`/triggers` to `/automation/triggers`, `/insights` to `/spend` and `/config` to `/settings`
([console.md](console.md)). Only the console changes.

| Stored state | What changes and how to move it |
|---|---|
| Addresses | Every old address answers 308 with the page's new address and its query, so bookmarks, links in issues and a sign-in's `next` keep working. A link written from now on should use the new address. |
| Console audit log, tokens | Nothing changes. Nothing to move. |
| Mixed versions | The worker writes one console link, the canary's what-if link, at `/spend/breakdown`, an address a console of an earlier release does not know: upgrade the console with the worker. |

#### Merge grants: the worker merges some pull requests itself, under conditions it checks (#834, #1228, #1231)

A trigger may hold `run.mergeGrant`, a person's permission for the worker to merge the pull requests its runs open,
under conditions the worker's own code checks at the pull request's exact head ([merge grants](merge-grant.md)). A
grant starts in shadow mode, recording what it would merge while a person still merges. In merge mode on GitHub and
Forgejo the worker merges with a merge identity only it holds; GitLab and Azure DevOps stay in shadow mode for now
(#1250, #1253). A cron trigger may now run on a repository with a task and open pull requests there. Release the job
image, the worker, the console and every receiver together.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | Version 17: a cron trigger on a repository (`run.repository` with `run.task` on a forge kind). A worker or receiver of an earlier release refuses such a file and keeps the triggers it had on a live edit. `run.mergeGrant` moves no version: a loader of an earlier release drops it, so its runs are never judged and every pull request waits for a person. |
| Job data | Version 16 for a cron run on a repository and 17 for a grant's review job (`mergeReview`). A worker of an earlier release defers both (`newer-release`). |
| Job image | The review is a job of its own, which needs an image that declares `mergeReview` (this release's). An older image refuses it before spending, and the gate leaves the pull request as `review-missing`. |
| Valkey keys | New `merge-gate:*`: the gate's decisions per run and per trigger and each review's verdict (35 days), and the stop every worker reads, `merge-gate:stop` (no expiry: **back it up**, since a lost one lets merging resume). |
| Settings | The merge identity: `MERGE_APP_ID`, `MERGE_APP_INSTALLATION_ID` and `MERGE_APP_PRIVATE_KEY_PATH` or `MERGE_APP_PRIVATE_KEY` for GitHub (`pi-dispatch setup github --merge-identity`), `FORGEJO_MERGE_TOKEN` for Forgejo, read by the worker alone. Back up the key file. Without them every grant stays in shadow mode. |
| GitHub App | The jobs' App needs Checks and Commit statuses read to read a head's checks. `pi-dispatch setup github` asks for both now; an App made before needs them added in its settings and accepted on its installation, or the gate records the checks as unreadable and leaves every pull request. |
| Run records | A grant's review is a run of its own with `purpose: "merge-review"`, kept out of the workload rates. |
| Mixed versions | Only a worker of this release judges or merges. A console of an earlier release draws no Merge grant or Merge gate card. |

#### The role each candidate took, a pause's words, doctor's merge identity, the ChatGPT Codex catalog and the chat's cards (#1233, #1234, #1248, #1252, #1235)

The run record and the run page say which candidate each model role took; a pause the fleet chat made says so; doctor
reads the GitHub merge identity from `.env`; a model a ChatGPT sign-in does not offer is refused before anything starts
([which models](subscription-auth.md#which-models-a-chatgpt-sign-in-reaches)); and the fleet chat asks with cards
([setting up with it](fleet-chat.md#setting-up-with-it)). Release the job image, the worker and the console together.
The receiver has no change.

| Stored state | What changes and how to move it |
|---|---|
| Run records | A run whose roles were chosen from candidates gains `roleChoice`: the job's own model and its billing, each role's model and the roles left out. A reader of an earlier release skips it. A job refused for a model its ChatGPT sign-in does not offer records the reason `auth-model-not-offered`. |
| Valkey keys | A `resident:paused` row may hold `for`, whom the fleet chat paused the resident for. Its kind stays `person`, so a worker of an earlier release still holds the resident and ignores `for`. A conversation's messages may hold a person's answer to a card (`data-console-answer`), and each card the console made is kept as `chat:ask:<person>:<conv>:<call>`, for as long as its conversation. |
| Jobs and residents | A job naming a model its host's ChatGPT sign-in does not offer, a job whose allowed list holds one (a role's own model joins the allowed list of every job in its scope) and a resident naming one are now refused before they start, where they used to start and fail at their first call; a role candidate or a random pool's candidate it does not offer is passed over. Before upgrading a worker bound to a ChatGPT sign-in, run `pi-dispatch doctor`: it names each such model and where the triggers file names it. |
| Mixed versions | A job image of an earlier release says the fleet chat's general failure words for such a refusal, and a console of an earlier release its general words for the new reason. The cards are the console's own tools, so any fleet chat image takes them. |
| Triggers file, files | Nothing changes. Setup now suggests `openai/gpt-6.2-sol` and `openai/gpt-6-luna` for a ChatGPT sign-in; a role already mapped keeps its models. |

#### A request says how urgent it is, what it blocks, what each choice does and what the agent recommends (#1238)

`request_approval` and `await_human_input` take six optional fields: a priority, what the request blocks, named choices
with what each does (now on approvals too), a recommendation, details and links ([questions](questions.md#a-request-that-explains-itself),
[approval gates](approval-gates.md#a-request-that-explains-itself)). An approval's named choice is answered with
`/choose <key>` on the forge, or with its button on Parked and the run page, and approves nothing. Release the job image,
the worker and the console together. The receiver has no change.

| Stored state | What changes and how to move it |
|---|---|
| Job environment | New `PI_REQUEST_FIELDS`, the job's forge as `{ kind, base, repo }`, beside `PI_QUESTION_CHOICE` wherever a job can ask. A runner of an earlier image ignores it and offers the tools as they were; a worker of an earlier release never writes it, so its runner sends none of the fields. |
| Session folder | A parked approval of a runner offered the fields writes `approval.json` beside its session file (0600), its digest on the signed exit line as `approvalDigest`. `question.json` may carry the ask's `request` and grows to 256 KiB at most; it stays at version 1. Neither is promoted into the session store. |
| Valkey keys | `run:question:q:<id>` may hold a private `request`, and `run:approval:request:<id>` a private `summary`, `request` and, in its decision, `choice`. No record version changes: a worker or console of an earlier release keeps these fields as they are and shows the request as before, without them. |
| Run records | A parked run whose request carried fields gains `request`: its priority and how many blocks, choices, details and links it kept. A reader of an earlier release skips it. |
| Mixed versions | A console of an earlier release draws an approval without its choice buttons; `/choose <key>` on the forge still answers it. A worker of an earlier release reads `/choose <key>` on an approval as an ordinary question, its words as sent, with no authority either way. |
| Triggers file, files | Nothing changes. Nothing to move. |

#### A resident's page asks up to 50 questions (#1166)

A resident whose entry says `"pages": {"questions": true}` may put up to 50 `question` blocks on its `page.json`, where
it could put three, so everything that waits for a person is on its page and on the Parked page
([residents](residents.md#its-questions)). Its question blocks no longer count toward the page's 20 other blocks, and the
page may be 8 KiB larger for each one it holds, 464 KiB at most; its other blocks keep their 64 KiB. A resident opens at
most 100 questions an hour. The entry stays as it is: there is no new setting. Release the worker and the console
together. The receiver and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | `resident:page:<name>` may hold a page of up to 464 KiB with up to 50 question blocks, and one resident up to 50 open question records (`run:question:q:<id>`), where three were the most. Two new key families: `run:question:open:resident`, the residents' open ids beside every open id, which a console reads to its own bound; and `run:question:resident:<sha>`, one hash per resident (a counter its records' writes raise, and the questions it opened this hour), kept 62 days from its last write. A resident's question that ended unanswered because its block left its page, or that the cap set aside, is kept a day, not 32. A resident's record is judged against its entry every two hours, not every 30 minutes. The records' shape and version (2) are as they were. Nothing to move. |
| Mixed versions | A worker of an earlier release refuses a page with a fourth question block, as `page-questions-too-many`, or as `page-invalid` where the page holds more than 20 blocks in all; it keeps its last good page, so a resident it holds asks no more than three. It also reads only 32 of a resident's records, so **before you roll a worker back, or move a resident to a worker of an earlier release**, take the resident's page down to three questions and let the answers already given reach its `/inbox` first: an answer past those 32 records would wait undelivered until it expires (`unclaimed`), 30 days after it was given. A question a worker of an earlier release opened is not in the residents' index, so a console of this release reads it with the skills' questions; one a worker of an earlier release ended (its sweep's expiry) stays in that index, where a console of this release skips it and the next question sweep of a worker of this release removes it; an answer a console of an earlier release gave does not raise the resident's counter, so its worker delivers it at its next full read, within 5 minutes, rather than within seconds. A console of an earlier release still lists each question on Parked (in its one read of 200) and takes its answer, but says of a page with more than three questions, on the resident's own page, that its stored page is one it cannot read, and leaves its blocks out. |
| Triggers file, files, run records | Nothing changes. Nothing to move. |

#### Starters, a simpler setup, residents on local model servers and subscriptions, and dispatcher workflows (#1193, #1218, #1219, #1220, #1221, #789)

The console keeps its static files in the browser, the fleet chat's closed dock counts the cards waiting for you, and a
resident reaches a local model server declared in `model-endpoints.json`.

| Stored state | What changes and how to move it |
|---|---|
| Console | `/static/console.js`, `console.css`, `chat.js`, `timeline.js` and `timeline.css` answer `cache-control: no-cache` with an ETag of their bytes, and 304 to a copy that still matches (#1220). Every other answer keeps `no-store`. Nothing to move: a browser keeps its copy from the first page after the upgrade. |
| Valkey keys | New `chat:waiting:<person>`: each conversation's count of cards still waiting, recounted whenever an answer or a note is kept (#1221). A console of an earlier release never reads it; a conversation kept before the upgrade is counted from its next answer or note. Back it up with the other `chat:*` keys, or let the next answer count again. |
| Egress proxy include | Where `model-endpoints.json` declares an endpoint, `pi-dispatch egress render` now writes one more block per endpoint into `egress-private/private-endpoints.conf`, before the residents' lines, so a resident whose models dial that endpoint reaches it (#1219). Run the render and the reload it prints once after the upgrade. Jobs reach model endpoints as before; until the reload, a resident whose models dial one is refused `egress-not-ready` and its worker logs `resident_model_endpoint_not_rendered`. |
| Resident words | Three new refusals, `model-endpoint-undeclared`, `egress-grant-too-long` and `starter-missing`. A console or CLI of an earlier release shows the reason without its sentence. |
| Starters | New folder `starters/` beside `triggers.json`: one folder per applied starter, with its flows, its desks' instructions and its ledger `applied.json` (0600), written by the console's Confirm ([starters](starters.md)). Back it up with the deployment folder: a trigger's `skillsDir` names it, and a worker refuses to start on a missing one. A trigger may carry a `"starter"` tag, which every release ignores. A resident entry with `starter` needs version 17, and its worker mounts `starters/<name>/desk` at `/starter`. |
| Host registry | Each worker's row gains `imageRepoDigests`, its job image's registry digests, which the console fills a new resident's `image` with. A console of an earlier release ignores it; one of this release with an earlier worker asks for the image by digest. |
| Resident entries in the console | A person can add, change and delete a resident's entry, and switch the fleet chat on, with a Confirm and an Undo; the fleet chat proposes such a change as a card ([residents](residents.md#the-entry)). |
| Triggers file | Version 17: a model role listing `candidates` ([model roles](model-roles.md#candidates-what-each-host-has)). A worker or a receiver of an earlier release holds every job of such a file (`newer_release_hold`) and keeps its last good copy, so upgrade every worker and receiver before you add candidates. A file without them keeps its version. |
| Run records | A new `reason`, `model-role-unheld`: a host that holds none of a role's candidates. A reader of an earlier release shows the code without its sentence. |
| Job image | New capability `residentSubscription` (#1218): a resident's runner reads a subscription's lease, renewals and allowance. A model-side resident whose provider its worker binds to a subscription needs it, with `subscriptionLease` and `credentialRefresh`, or its start is refused (`image-capability`); a resident on a key does not. |
| Job image, desks | New capability `desk` (#1193): the built-in `/desk` command a starter's desk runs, its turn made by pi-durable on the runner's metered runtime, its state in the desk's `/state/desk`. A resident whose command is `/desk` needs it. The image now carries `@earendil-works/pi-durable` and `@earendil-works/chord`, pinned with pi, and the worker hands a resident `PI_RESIDENT_QUESTIONS=1` when its page may ask; a runner of an earlier release refuses neither, and has no `/desk`. |
| Residents on a subscription | A model-side resident whose provider the worker binds to a subscription connection now runs on that connection (#1218): before, it was refused `provider-unconfigured`, or took the worker's API key for that provider. Check `pi-dispatch resident list` after the upgrade: such a resident's spend moves off the dollar windows onto its own allowance. New resident words: the subscription's own refusals (`auth-*`), and the waits `subscription-quota` and `subscription-reserve` on `restarting`. A worker of an earlier release keeps refusing it. |
| Dispatchers in shadow mode | Each decision now starts its container: before, the secret file placement check refused every one before it started (#1219, found on a real worker). Nothing to move. |
| Dispatchers | A dispatcher can run in `mode: "workflow"` (#789): a workflow of fresh step jobs that waits for a time or an event in between ([workflow mode](dispatchers.md#workflow-mode)). A file declaring one is triggers file version 17, so a worker of an earlier release holds its jobs. Its state is new Valkey keys under `dispatcher:wf:*`, kept while a workflow is open and 15 days after it ends. Nothing to move. |
| Job image, workflow steps | New capability `dispatcherWorkflow` (#789): the runner offers a workflow step the `dispatcher_wait` tool and signs its wait file's digest. A workflow step on an image without it is refused before it spends (`job-image-dispatcher-workflow-unsupported`); rebuild a derived image from this release. |
| Run records | New reasons: the eleven `workflow-*` reasons a workflow step can end with, and `job-image-dispatcher-workflow-unsupported` (#789). A reader of an earlier release shows the code without its sentence. |
| Console | The Dispatchers page now reads `?id=`, so a link to another dispatcher opens it (before, every link showed the first), and `?wf=` opens one workflow. Three new actions, `workflow-pause`, `workflow-resume` and `workflow-cancel`, a person's, audited under their own names (#789). |
| Mixed versions | Release the worker and the console together. |

#### A resident's restart, and the fleet chat's runner, worker, console API and page (#1191)

A person can restart a resident: `pi-dispatch resident restart <name>`, Restart on its console page, or the
`dispatch_resident_restart` tool, each with a Confirm. Its worker takes the ask on its next tick, stops it in the stop's
one order and starts it again at once from its entry as the triggers file reads then, counting no restart toward a crash
loop. A stored pause or the kill switch still holds it: Resume or Fleet starts it.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | New `resident:restart:<name>`, a person's ask (`{"by","at"}`), set only if absent and kept 2 minutes. Not backed up: a lost or lapsed ask restarts nothing. |
| Resident records and audit file | A segment can end with the new reason `restart-asked`, and the audit file can hold the new event `restart` (the CLI's ask). A reader from before either drops that row, as it drops any it does not know. |
| Files, run records | Nothing changes. Nothing to move. |
| Mixed versions | Release the worker and the console together. A worker of an earlier release never reads the ask, so it lapses after 2 minutes and nothing restarts; a console of an earlier release has no Restart. |
| Triggers file | Version 16: a resident entry with `console: true`, the [fleet chat](fleet-chat.md). A worker or a receiver of an earlier release refuses such a file (it names a field it does not know), so upgrade every worker, then every receiver, then the console, and only then add the entry. A file without it keeps the version it had. |
| Valkey keys | New `chat:in` (a stream of what people ask the fleet chat, the last 1000), `chat:out:<turn>` (each answer as it streams, an hour after its last part) and `chat:turn:<turn>` (which person and conversation a turn is, an hour). Not backed up: a lost one ends the answer in flight. |
| Console tokens file | The fleet chat's worker writes one entry, `fleet-chat` with the role `fleet-chat`, at each start and removes it before each stop. A console of this release signs it in under that role, which reaches the fleet chat's two routes and nothing else; a console of an earlier release keeps the entry and signs nobody in with it. |
| Valkey keys | New `chat:convs:<person>`, `chat:meta:<person>:<conv>` and `chat:msgs:<person>:<conv>`: each person's fleet chat conversations (the newest 50, each with its newest 200 messages), kept 90 days after their last use. Back them up to keep past conversations ([backup](backup.md)). |
| Console | New page `/chat`, operators only: the [fleet chat](fleet-chat.md#the-assistant-beside-a-page-over-it-or-as-its-own-page), and, where a fleet chat is declared, the chat docked beside every page with a chat button in the top bar. It loads its own script, `/static/chat.js`, served by the console itself; a proxy in front of the console that allows only named paths must allow it. The dock's open or closed choice is a browser cookie, `pd_chat_dock`, which names the person; nothing else reads it. |
| Console audit log | A `write` row the fleet chat made on its own carries `for`, the person whose message asked, after `asked` (`fleet-chat:<conv>`). A console of an earlier release verifies such a row as it verifies any row: it reads past a key it does not judge. |
| Job image | New capability `fleetChat`: the runner hosts the fleet chat's built-in command ([the fleet chat](fleet-chat.md)). It gates no job. The image carries the AI SDK harness packages (`ai`, `@ai-sdk/harness`, `@ai-sdk/harness-pi`, `@ai-sdk/sandbox-just-bash`) beside pi; a job never loads them. |

#### Dispatchers in shadow mode (#1097)

A new top-level `dispatchers` block in `triggers.json` declares a dispatcher that decides each event your watch rules admit
and journals what it would have done, starting nothing ([dispatchers](dispatchers.md)). Its state is new Valkey keys,
`dispatcher:*`. Upgrade every worker and the console together before you declare one: an earlier worker ignores the
block (it decides nothing and spends nothing) and refuses a decision job a newer worker queued, as a job kind it does
not know. The decision job uses the job image's `watch` capability, which every image since watch decisions has. A file
without the block changes nothing.

#### Answer drafts and question grouping log their decision model's response id (#1097)

A job image that declares the new capability `decisionResponseId` writes each classify answer's provider id beside a
question grouping or answer draft result, and the worker logs it (`question_group_response`, `answer_draft_response`)
so you can find the paid call in the provider's own records. The worker asks only an image that declares it, and an
earlier worker never asks, so the job image and the worker can be upgraded in either order. An answer rule whose
decision model the runner cannot call under its cap (not a classifier, an output price, or an api the cost bound does
not price, such as Radius's `pi-decision`) is now refused before its draft starts, as `answer-draft-refused`, the
draft passing as `cap-refused`, where it used to start a container first.

#### Doctor reads an OpenRouter key's budget, and Models says whether each pool candidate can run (#1108)

Doctor now reads, on every run, the budget of each `OPENROUTER_API_KEY` the worker holds for a random pool candidate:
one request to `https://openrouter.ai/api/v1/key`, which costs nothing, straight from the host. It is the one request
doctor makes off the host by default. A host that cannot reach openrouter.ai gets a warning that the read failed. The
doctor record (`doctor:h:<host>`) keeps its version 1 and gains an optional `keyRead` on the check `models.key-read`;
an earlier console reads past it, and an earlier doctor publishes none, which Models reads as "no free key read yet".
Models moves its random pools into their own card, with a check line per candidate. Upgrade the worker and the console
together to see the lines; either alone changes nothing that runs. No key or store changes.

#### A paid check of a random pool's candidates, from Models or `doctor --check-pools` (#1108)

A new job, the model pool check: one short call to a pool candidate, queued by **Check row N** on Models or by
`pi-dispatch doctor --check-pools --cap-usd <amount>`. Release the job image, the worker and the console together. A
console of this release queues a reference job (`kind: "model-pool-check"`) that an earlier worker does not know and
refuses; a job image without the `modelPoolCheck` capability refuses the check before it starts
(`job-image-model-pool-check-unsupported`). Its run record carries `purpose: "model-pool-check"` and a `modelPoolCheck`
reference, which an earlier console reads past. A check's failure cools nothing down.

#### A failed call on Anthropic's own API holds less of the job's cap (#1056)

The job image's cost guard charges a call that failed after its answer started, on `api.anthropic.com` as provider
`anthropic`, the input that API reported plus the call's most output, where it charged the call's whole worst case.
Such a job runs further under its cap after a cut stream; its cap stays hard. Other servers that speak Anthropic's API
keep the old charge. The windows settle as before (the call still counts in `costUnreported`). Only the job image
changes.

#### A Google rate limit cools its model only as long as Google asks (#1069)

The job image reads a Google 429 (google-generative-ai and google-vertex) for Google's own retry delay and quota id. A
per-minute limit with a retry delay now cools the model until then, where every Google 429 cooled it for six hours; a
per-day quota still cools it for six hours. The runner also observes Google's HTTP status now, so a Google 402 counts as
a spending limit. Only the job image changes.

### 5.5.2

#### A kept page inside the console, its scripts sealed, its buttons, and pins (#1192)

A run's text file and a resident's page now open inside the console, at `/artifact`, in a frame the console never draws
into; the Artifacts and Pages cards link there. A new console setting, `PI_ARTIFACTS_SCRIPTS=1` beside
`PI_ARTIFACTS_RENDER_HTML=1`, runs an HTML page's own inline scripts in that frame, sealed twice. The console now reads
both settings from the deployment's `.env`: `PI_ARTIFACTS_RENDER_HTML` written there did nothing before, since the
console service loads no environment file, so check the line says what you want before you upgrade. A page's
buttons can then go to a console page or open an action's own preview, which a person confirms. Overview gains a
Pinned row: up to 8 kept files and pages, pinned by an operator, an agent (`dispatch_artifact_pin`) or a resident (its
`pin_page` tool, through its worker).

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | New `artifact:pins` (a hash of up to 8 pins) and `artifact:pins:held` (a resident page's 7-day holds). No TTL: a pin stays until unpinned. A lost key empties Overview's Pinned row and nothing else. |
| Files, run records | Nothing changes. Nothing to move. |
| A resident's folders | `pins.json` in its `/pages` is never kept as a page, and its `/inbox` is mounted for every entry with `pages` (it was for `pages.questions` alone), for the answer to its pins. |
| Console audit log | A `write` row whose preview a kept page's button asked for carries `asked`, the page that asked. A console of an earlier release verifies such a row as it verifies any row: it reads past a key it does not judge. |
| Console settings | New `PI_ARTIFACTS_SCRIPTS`, unset by default; with it unset a page only changes where it opens. `PI_ARTIFACTS_SCRIPTS=1` without `PI_ARTIFACTS_RENDER_HTML=1` stops the console at start. Both are read from the deployment's `.env` now. |
| Mixed versions | Release the job image, the worker and the console together. A console of an earlier release ignores the new setting, opens a file as before and draws no pins. A worker of an earlier release keeps a resident's `pins.json` as a page and pins nothing; a job image of an earlier release gives a resident no pin tools. |

#### A failed tool call shown with what it asked for, and the skills a run used (#1201)

The run page draws a tool's result inside the call it answers, by a token of pi's call id the live stream now carries,
so a failed call opens with its arguments above its error; a call's short line opens it, and a long call or result
keeps its end. Once a run's transcript has expired, its last ten failed tool calls stay on its page for as long as the
run is listed, kept beside the record in a new key. The job's runner notes each skill whose file the agent read as a
custom session entry, so an operator's Loaded card and a project's What its runs load say which skills its runs used.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | New `run:tools:<id>`: JSON (`v`, `failed`, `calls`, `skills`, `skillsReported`), a run's newest ten failed tool calls (each at most 1 KiB) and the skills it used, written at an attempt's end with the run mirror's lifetime (`PI_LOG_RETENTION_DAYS`, at most 92 days), while the live transcript is on. It is a display: losing it loses those lines and nothing else. |
| `run:live:<id>` | Tool entries gain `call`, a call `line`, a result `ms`; a long tool text keeps its head and its tail; the new kind `skill` carries `skill` and `tier`. A console of an earlier release ignores the fields and draws a `skill` entry as a note. |
| Session file | The runner appends custom entries (`pi-dispatch-skill`, `pi-dispatch-skills`) that pi never sends to the model. A resumed session from an earlier image simply has none. |
| Run records | UNCHANGED, checked: the record keeps its count of failed calls and no word of them. |
| Mixed versions | Release the job image, the worker and the console together. A worker of an earlier release writes no call tokens (each result is drawn on its own, as before) and no `run:tools:` key. A job image of an earlier release notes no skill, so its runs' Used line says "not known". |

#### pi 1.8.0 (#1204)

Jobs, the worker and the console run on pi 1.8.0. What moves for an operator:

- pi's model catalog drops 97 models and adds 84. Among those dropped: `anthropic/claude-sonnet-4-5` and its dated id
  `claude-sonnet-4-5-20250929`, Google Vertex's `gemini-2.5-flash`, `gemini-2.5-flash-lite` and `gemini-2.5-pro`, and
  `opencode`'s `kimi-k2.7-code`. A trigger, a resident, `PI_MODEL` or `PI_ALLOWED_MODELS` that names one is refused
  before its job starts (`model-unknown`), and `pi-dispatch doctor` names each. Move it to a model the catalog lists,
  or define it in the overlay's `models.json`.
- OpenRouter's chat completions image models moved to the api `openrouter-chat-images`, and `openrouter-images` now
  means OpenRouter's `POST /images`. A job under a cost cap refuses every image call, as before.
- Radius's decision and image models are in pi's catalog now. A resident or a decision rule that lists a Radius
  decision model is refused as `model-unpriced` rather than `model-unknown`: its cost comes from Radius's server.
- pi retries a few more provider errors on its own (Google `MALFORMED_RESPONSE`, Amazon Bedrock "Too many tokens",
  "upstream SSE stream failed"); each retry is a model call the job's cap counts. `opencode`'s default model is now
  `kimi-k3.1-pro`.
- An OpenRouter turn that ends with no text and no tool call, on a native finish reason that is not a clean stop
  (Gemini's `OTHER`, DeepSeek's `insufficient_system_resource`), ends its job as a retryable error, as with pi 1.7.0:
  pi 1.8.0 itself now lets such a turn end quietly, and the runner keeps it from reading as a completed job.
- pi 1.8.0's catalog prices `google/gemini-2.5-pro` like the Gemini Flash models ($0.75 and $3.75 per million tokens,
  with no long-context tier), where pi 1.7.0 had $1.25 and $10 ($2.50 and $15 above 200k tokens). A job's cost cap
  bounds and counts that model at the catalog's prices, so under a cap give it its price in the overlay's
  `models.json`.
- An overlay `mcp.json` may carry pi's `"$schema"`. A server with `protocol` is refused, and a server that only speaks
  MCP's stateless revision is refused when its job starts (`mcp-unavailable`), as with pi 1.7.0.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys, run records, triggers file | UNCHANGED, checked. |
| Overlay `models.json` | A chat completions image model with `"api": "openrouter-images"` needs `"openrouter-chat-images"`. pi moves the models it saved itself, not this file. |
| Mixed versions | Release the job image, the worker and the console together, as for pi 1.7.0. A worker of an earlier release still knows the dropped models and admits a job the new job image then refuses as an unknown model. |

### 5.5.1

#### A console page closes its live stream as it leaves (#1188)

A console page now closes its live-update stream when the browser leaves it. A page the browser kept for back and
forward could keep a stream that was still connecting as it left, and that stream counted against the token's
`PI_CONSOLE_MAX_STREAMS` (4 by default) until the browser let the page go. Moving quickly between pages could then
open one that stayed still, its pill saying Not live and its note naming the limit, with no other tab open. A page
restored with the back button reloads, as before. The console alone.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys, files | Nothing changes. Nothing to move. |
| Mixed versions | Nothing to order: the console alone. A page an older console served keeps the old behaviour until it is reloaded. |

#### A subscription job that could not be prepared says why in the worker log (#1180)

When preparing a job's subscription authentication throws, for example on a provider's 429 or 5xx answer to the usage
read, the job is retried as never started, as before. The worker log's `job_failed` line now names the error's code
when it is a plain token: `subscription authentication could not be prepared (auth-usage-unavailable)`, or
`(ECONNRESET)` for a connection reset. Never the error's own text. The worker alone.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys, run records | Nothing changes. The record's reason stays `container-never-started`. Nothing to move. |
| Mixed versions | Nothing to order: the worker alone. |

#### A subscription job with a role map is refused on an older job image before it spends (#1179)

5.4.3's `subscriptionRoles` refusal (`job-image-subscription-roles-unsupported`) never reached a real worker: the worker
asked its venue's image check without saying the job holds a subscription, so the check always read an API-key job.
On an image without `subscriptionRoles`, such a job ran, spent, and stopped at its first role child as
`model-not-allowed`. A worker from this release refuses it before anything is spent, as 5.4.3's row already says.
A subscription job on an image without `subscriptionAuth` is refused as before, with the same reason and comment when
that is all the image lacks. One whose image also lacks a later feature the job uses (`loadExclusions`,
`subscriptionAllowance`, `mergePolicy`, ...) is now refused as `job-image-subscription-auth-unsupported` rather than for
the later feature, both before anything is spent. The worker alone.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys, run records | Nothing changes. Nothing to move. |
| Mixed versions | Nothing to order: the worker alone. An older worker keeps running such a job until its first role child. |

#### A durable run and a resident's segment settle or give back their dollar hold and its windows in one step (#1156)

The other end of #1149's change. A worker from this release settles a `run.recover` run's dollar hold, or gives it back
when its container never started, and settles or gives back a resident segment's, in one Valkey script that moves the
hold in the budget ledger and every one of its dollar windows together. Before, it moved the hold first and the windows
second, and a worker that died between the two, or a resident's release that ran after its 2 s bound had given up on it,
left the hold finished while its windows kept the whole reservation until the day, week or month key expired; jobs and
residents could be refused as `dollar-cap` meanwhile (nothing was overspent). A settle or a release that Valkey does not
answer may have run whole, so its run record keeps the reservation as the floor and names no window in `reservedIn`.
The worker's `run_budget_ledger_error` line names these operations `settleHold` and `releaseHold`, where it said
`settle` and `release`. Jobs that do not arm `run.recover` settle as before. The worker alone.

| Stored state | What changes and how to move it |
|---|---|
| `run:budget:*`, `resident:budget:*`, `budget:usd:*` | Nothing changes: the same fields, states, keys and TTLs. Nothing to move. |
| Mixed versions | Nothing to order: the worker alone. An older worker settles and releases the holds a newer one recorded, in its two steps, and a newer one those an older one recorded. |

#### A usage read that lost a race with another write to its quota record no longer fails the job (#1172)

Two jobs admitted on one Claude connection within seconds, or one admission beside another write to the connection's
quota record, could fail the one whose write came second with `subscription authentication unavailable`, retried as
never started behind its scope lock. Such a job is now admitted on the fresh reading the record holds, or its own
reading is written once more when the other write left the record stale. A usage read that is still unavailable says
why in the worker log's `job_failed` line, for example `subscription authentication unavailable (usage:
subscription-stale-state)`, and another unavailable subscription answer says its reason. `pi-dispatch auth usage`
prints such a race as an observation, the record's reading, with the refusal as its `reason`. The worker alone; the
receiver, the console and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | Nothing changes: the same `dispatch:subscription-quota:` record, under the same rules. Nothing to move. |
| Mixed versions | Nothing to order: the worker alone. An older worker keeps failing such a job and retrying it. |

#### A question can offer named choices, answered by a button or `/choose` (#1165)

A skill's question can take `options: "choice"` with 2 to 4 named choices, answered by a console button or by
`/choose <key>` on the forge ([questions](questions.md#worked-example-fix-review-or-skip)). The worker and the job image
release together, and the console with them for the buttons. The receiver and the poller have no change.

| Stored state | What changes and how to move it |
|---|---|
| Job image | No new capability. A runner of this release offers `choice` only where its worker sets `PI_QUESTION_CHOICE=1`, which a worker of this release writes beside every `PI_AWAIT_INPUT`; an older runner ignores the variable and offers the two options it knows, so a derived image offers the choice once it is rebuilt. |
| Valkey keys | A `choice` question's record in `run:question:q:<id>` is `version: 2`, with its `choices` and, once answered, `answer.choice`; every other record stays at 1. A record once at 2 stays at 2 when it is asked again without a choice. An answer rule's row for a resume-mode choice question's park (`answerer:meta:*`) holds the new pass reason `choice-question`, and no draft job is started for it. Nothing to move. |
| Mixed versions | Release the worker and the job image together, then the console. An older console does not show a `choice` question: it skips a version 2 record as one a newer release wrote, so its Parked page and Needs you leave the question out, and its trigger edit preview's question counts become floors while one is open. An older worker picks up a `/choose <key>` comment as an ordinary comment job, and holds a console answer to a choice question as `newer-release` until a worker of this release takes it. An older console does not read an answer rule's row holding `choice-question`: it leaves that row out of its answer-rule results and reads them as partial. |

#### A resident may list six models, room for a decision pool (#1163)

A model-side resident may list up to six models, still on at most two providers, so a pool of decision models fits
beside a chat model ([residents](residents.md#the-model-side-keys-and-a-day-hold)). The worker, the receiver and the
console release together. The job image has no change.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | An entry listing more than four models needs `version: 15`, which a writer of this release stamps. A file whose entries list four or fewer keeps 14. A release from before refuses a fifth model as a broken entry, so the stamp makes it wait instead: an older worker holds every job (`newer_release_hold`), an older receiver keeps its last good file on a reload and refuses to start on a restart, and an older console writes nothing to the file. Upgrade every worker first, then every receiver, then the console, and only then list a fifth model. |
| Valkey keys | A dollar hold's record (`run:budget:<run>` and `resident:budget:<name>:<day>`) may now name up to 60 window keys, where it took 16: three per ledger, for the deployment, the folder or repository row, the project row, the work outside a budget split's projects and each listed model's row. A resident with three model rows and every window set passed 16 and was refused `budget-unreadable`; it now starts. A recoverable run (`run.recover`) with no model list reserves in every model row, and one whose hold would still pass 60 is refused as configuration, named in the worker's log (`run_budget_too_many_windows`), where it was retried as never started. A worker from before never reads a record's keys back: a hold it finds held (after a downgrade, or as a new lease holder) it settles at the floor, as before, and a hold wider than 16 that it would take itself it still refuses before reserving anything. Nothing to move. |
| Mixed versions | Release the workers before the receivers and the console, then list a fifth model. A segment of an older worker reserves as before; a hold a newer worker recorded is floored by an older one, never read for its keys. |

#### A resident's pages outlet, and HTML pages opened with scripts blocked (#1162)

A resident whose entry has `pages` gets a read-write `/pages` folder, which the worker reads once a minute into the
artifacts store, and the console opens a kept HTML page as a page where its host sets `PI_ARTIFACTS_RENDER_HTML=1`
([residents](residents.md#its-pages), [artifacts](artifacts.md#on-the-console)). The worker, the receiver, the console
and the job image release together.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | An entry with `pages` needs `version: 15`, which a writer of this release stamps; an older release refuses the field by name, so the stamp makes it wait (an older worker holds every job, an older receiver keeps its last good file on a reload and refuses to start on a restart, an older console writes nothing). An entry without `pages` keeps its digest, so no resident restarts at the upgrade. Upgrade every worker first, then every receiver, then the console, and only then add `pages`. |
| Residents folder | `<PI_RESIDENTS_DIR>/<name>/pages`, made at each start of a resident with `pages` and kept across restarts. Nothing to move. |
| Artifacts store | A new folder, `.residents/<name>/`, beside the runs' folders, with its own manifest and its own sweep (`resident_pages` on the retention timer). Every release's sweep of runs, an older one's included, skips it: no run folder starts with a dot. After a downgrade nothing reads or sweeps it; remove it by hand if you want the room back. |
| Artifacts channel | A request may name `resident` in place of `run`. A worker of an earlier release answers it `invalid-request`, which a console of this release says as "that host runs an earlier version". |
| Console setting | `PI_ARTIFACTS_RENDER_HTML`, unset by default: nothing changes until a console's host sets it to 1. A console of an earlier release ignores it and shows an HTML page as text. |
| Job image | A runner of this release counts `/pages` among a resident's mounts and reads no configuration from under it. A resident image built from an earlier job image still runs with the folder mounted. Rebuild it to get that check. |

#### A resident's living page, page.json, checked and published (#1164)

A resident with `pages` may keep `page.json` in its `/pages` folder; the worker checks it and publishes it in Valkey for
every console ([residents](residents.md#its-living-page)). The worker and the console release together. The receiver
has no change beyond #1162's version 15, and the job image none.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | A new key family, `resident:page:<name>`, a hash of the page, its head, the time the worker first read it, its digest and, after a refusal, the reason. Written behind the resident's lease, 35 days from each write, and deleted when the entry or its `pages` goes. Derived: the next read writes it again. Nothing to move. |
| Mixed versions | Release the workers, then the consoles. A worker of an earlier release reads no `page.json` and writes no key, so the residents rows of a console of this release carry no page for it (`page` says none was published). A console of an earlier release reads none of the key. A console of this release reading a head in a shape it cannot take (a later release's) carries its times and its refusal, and no tone or counts. |

#### A resident asks questions on its living page, answered into a read-only /inbox (#1166)

A resident whose entry says `"pages": {"questions": true}` may put up to three `question` blocks on its `page.json`; a
person answers them in the console, and the resident's worker writes each answer into its read-only `/inbox`
([residents](residents.md#its-questions), [questions](questions.md#questions-a-resident-asks)). Release the worker, the
console and the job image together, and only then switch questions on. The receiver has no change beyond #1162's
version 15.

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | `pages.questions`, under #1162's `pages`, so the file is `version: 15` already. `questions: false` is kept as no field, so an entry that does not ask keeps its digest and no resident restarts at the upgrade. |
| Residents folder | `<PI_RESIDENTS_DIR>/<name>/inbox`, made at each start of a resident that asks and kept across restarts, and the counter `inbox.seq` beside it, which numbers the answers and must never go back ([backup](backup.md)). Nothing to move. |
| Valkey keys | A resident's question is a record in `run:question:q:<id>`, keyed by the resident's name and the block's key, always `version: 2`, in the record-only mode `page`, with no item, flow or run; its subject set (`run:question:item:<id>`) holds its open, answered and delivered records. Its answer keeps the console token's name for an operator's read, and its delivery `{ seq, at }`. A record may end `withdrawn` or `closed` with the new cause `page`. Nothing to move. |
| Mixed versions | An earlier console skips a version 2 record as one a newer release wrote: its Parked page and Needs you leave a resident's question out without saying so, and its trigger edit preview's question counts become floors while one is open. An earlier worker reads no `page.json` at all, so it opens no record and delivers no answer; its sweep skips a resident's record as newer. A resident image built from an earlier job image reads configuration from `/inbox` as from any path; rebuild it from this release's job image, whose runner counts `/inbox` among a resident's mounts. |

#### A resident's egress check says when it could not read the proxy (#1158)

A resident's 30-second egress check that cannot read the egress proxy at all (removed, or not answering) now leaves a
fact in the resident's status: since when no check could read it, until a check does. Doctor, `pi-dispatch resident
list` and the console say it, with that no check can confirm or restore its grant meanwhile and that its container keeps
running ([residents](residents.md#running-restarting-and-stopping)). The worker and the console release together. The
receiver and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| `resident:status:<name>` | A new top-level field, `egressUnread`: null, or `{ since }` while no check has read the proxy since one could not; `v` stays 1. It is not inside `egress`, which a 5.5.0 reader refuses with any key but `lost`: a 5.5.0 reader builds the row from the fields it knows, so it drops this one and reads the rest as before. Derived: the next tick writes it again. Nothing to move. |
| Mixed versions | Release the worker and the console together. A worker of 5.5.0 writes no such field, so a console of this release shows none for its residents, as before. A console, doctor or CLI of 5.5.0 reading a row a worker of this release wrote shows the rest of the row and says nothing of a proxy no check could read, as 5.5.0 never did. |

#### The model role edit preview also names the jobs a host's job image or keys refuse (#1155)

A worker from this release publishes two more facts in its registry row: its job image's capability tokens and the
providers it holds a key for without a job's own secret (names only). A console from this release reads them in a model
role edit's preview on the Models page and names each job in line the edit makes a host refuse at pickup, with the
hosts: `job-image-model-roles-unsupported` (or `job-image-load-exclusions-unsupported`) where a scope's first role meets
an image built before model roles, and `provider-unconfigured` where a role moves to a provider a host has no key for
([editing in the console](model-roles.md#editing-in-the-console)). Release the worker and the console together. The
receiver and the job image have no change.

| Stored state | What changes and how to move it |
|---|---|
| `host:h:<name>` | Two new fields, `imageCaps` and `credProviders`, each JSON of a sorted list of names, "" while not yet known. Rewritten every beat, gone with the row. Nothing to move. |
| Mixed versions | Release the worker and the console together. A worker of 5.5.0 publishes neither field, so a console of this release cannot judge, on that host, a job the edit adds a capability or a provider to, and its preview says the jobs in line could not all be read, naming these reasons. A console of 5.5.0 ignores the fields. The worker package newly exports `@edgehero/pi-dispatch/image-preflight` and, from `@edgehero/pi-dispatch/provider-key`, the credential rule; the console's build inlines both, and the worker refuses and admits exactly as before. |

#### A viewer no longer reads a resident's purpose (#1176)

A resident entry's `purpose` is its operator's own words. The console now shows it to an operator alone: a viewer's
Residents cards and the line under a resident page's title leave it out, as Overview's chip already did, and a viewer's
`/api/state` rows have no `purpose` key ([residents](residents.md#in-the-console)). Console only.

| Stored state | What changes and how to move it |
|---|---|
| None | Nothing stored changes: the purpose stays in the triggers file, read as before. A script that reads `/api/state` as a viewer and used `purpose` reads it as an operator, or from the triggers file. |

### 5.5.0

#### Where a resident runs elsewhere is read from its lease, and the CLI's pause never writes over another (#1153)

A worker without a resident's lease writes no status, so `elsewhere` never reached `resident:status:<name>`: doctor's
"another worker holds its lease" line could never show, and the console never drew Runs elsewhere. Doctor,
`pi-dispatch resident list` and the console of this release say it from the lease by one rule: a lease another worker
name holds, or a lease whose holder's name two live workers carry. The holder writes the status, so where it has written
a fresh one, that status stays the resident's state (it counts as running, its crash loop still needs a person) and the
fact is said beside it; only where the holder has said nothing fresh does the console draw Runs elsewhere. The second
case needs a note: a worker from this release that finds the lease held under its own name by another process writes
`resident:elsewhere:<name>` every tick while it does, with how long it has seen that holder by its monotonic clock, and
only a holder seen for 35 seconds or more, past the lease's 30, reads as two workers, so a worker's own restart never
does, whatever its wall clock does ([residents](residents.md#two-workers-one-name)). Separately, `pi-dispatch resident
pause` read the stored pauses and then wrote its own with a plain write, so a crash loop or an exit 2 its worker stored
in between was overwritten as a person's pause. It now writes only where no pause is stored, and says "already paused
(<kind> by <by>)" where one was stored meanwhile, or, where that pause is gone again (a resume) or cannot be read by this
release, says so and exits 1.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | New `resident:elsewhere:<name>`: JSON (`host`, `holder`, `seenMs`, `at`, `writer`), written by a worker that does not hold the resident's lease, outside the lease's fence, never over another writer's, 60 s. Ephemeral: not backed up. |
| `resident:status:<name>` | A worker of this release never writes `elsewhere` there, and a reader of this release refuses a row that says it. An older worker could, for one tick: a slot that took the lease while still saying `elsewhere`, its check for a lapsed holder's container failing as the worker stopped. |
| Mixed versions | Release the worker and the console together: the console's build carries the rule and the read. An older worker writes no note, so a newer doctor, CLI or console sees no duplicate of its name, as before; a lease another worker name holds is seen whatever release holds it. An older console draws Runs elsewhere from a status row only, so at most for that one tick. |

#### A resident's egress check takes the proxy off through the detach gate, and says when its grant does not hold (#1152)

A worker from this release takes the egress proxy off a resident's network, when the resident's grant could not be
written again, through the detach gate every other detach asks, on the runtime the resident's venue admitted it on, and
reads whether the disconnect worked. Before, it ran its own `network disconnect -f`, which on a rootless Podman 4.x whose
network keeper does not hold tears the account's network namespace down, so every egress job and resident got 503
until the proxy restarted, and a disconnect that failed was not said. Where the gate refuses or the disconnect fails,
the proxy stays on the network without the resident's grant, and its requests pass as a job's do (the allowlist's
hosts, none of its private endpoints) until a check writes the grant again. Either way the resident's status says its
grant has not held since that check, and doctor, `pi-dispatch resident list` and the console show it with what it
reaches meanwhile; its container keeps running. The log says `resident_egress_detach_blocked` where the proxy stayed
([residents](residents.md#running-restarting-and-stopping)).

| Stored state | What changes and how to move it |
|---|---|
| `resident:status:<name>` | A new field, `egress`: null, or `{ lost: { at, why, detach? } }` while a running resident's grant has not held since a check; `v` stays 1. An older worker writes none, and an older reader ignores it. |
| Resident audit file | A new event, `egress-lost` (`reason` the check's word, `kind` `blocked` or `failed` where the proxy stayed), written when the fact begins or changes. A reader from before it drops a row whose event it does not know, so an older console's audit table leaves these rows out. |
| Mixed versions | Release the worker and the console together: the console reads the new field and the new event through the worker code its build carries. An older console shows neither; an older worker detaches as before, without the gate, and writes neither. |

#### A durable run and a resident's segment reserve their dollar windows and record the hold in one step (#1149)

A worker from this release reserves a `run.recover` run's dollar windows, and a resident segment's, and writes the
record of that hold in the run's budget ledger or the resident's day ledger in one Valkey script. Before, it reserved
first and recorded second, and a worker that died between the two left the reservation counted in every window it
touched, with no record naming it, so nothing settled it until the day, week or month key expired; jobs and residents
could be refused as `dollar-cap` meanwhile (nothing was overspent). The script checks every window before it reserves in
any, so a refused reservation now changes no counter. A reserve that Valkey does not answer is followed by the ledger's
release, and the windows are given back only when that release finds the hold; a resident's start is then refused as
`budget-unreadable`, as before. Jobs that do not arm `run.recover` reserve as before.

| Stored state | What changes and how to move it |
|---|---|
| `run:budget:*`, `resident:budget:*`, `resident:budget-days:*`, `budget:usd:*` | Nothing changes: the same fields, states, keys and TTLs. |
| Mixed versions | Nothing to order: the worker alone. An older worker reads, settles and releases the holds a newer one records, and a newer one those an older one recorded. The console is unchanged. |

#### The model role edit preview also names the jobs its later model checks refuse (#1150)

A console from this release asks, in a model role edit's preview on the Models page, the worker's own model checks after
the role step about every job in line, under the role map as it stands and as proposed, and names each job the edit
makes them refuse at pickup: `model-not-allowed` where the edit takes the job's model, or a listed model's declared
fallback, off its allowed-model list, and `model-unknown` where removing the last role leaves the job's own malformed
list read as it is ([editing in the console](model-roles.md#editing-in-the-console)). It named none, so an edit that removed or
remapped the only role listing the deployment default, which `PI_ALLOWED_MODELS` does not list, was previewed as safe
and the jobs running on the default were refused when a worker picked them up. A job whose model the worker picks
before those checks under the edited map (a random pool, a fallback list, a recovery) is not judged where the edit
moves its model, fallbacks or list, and the preview then says the jobs in line could not all be read. Workers check and
refuse exactly as before.

| Stored state | What changes and how to move it |
|---|---|
| Job data, triggers file, Valkey keys | Nothing changes: the same shapes and keys. The preview reads the jobs in line and writes nothing; its confirm reads none of them. |
| Mixed versions | The worker package's `@edgehero/pi-dispatch/model-catalog` exports the checks, `pickupModelGates`, which the worker now calls, and `@edgehero/pi-dispatch/model-roles` the rule for which jobs a later step picks a model for, `modelPickedLater`, with the worker's behaviour unchanged. The console's build inlines both. Release the console and the worker together. An older worker checks by the same rules, so it refuses what the preview names; an older console names none of these jobs. |

#### A running job's egress proxy is put back, and its loss recorded (#1147)

A worker from this release checks each running job's network every 30 seconds, as it checks a resident's: an egress
proxy recreated while the job runs is connected again, and a job granted private endpoints gets its grant written again
at the proxy's new address. Before, the job reached nothing for the rest of its run, its private endpoints included, and
the failure read as the agent's own. When the proxy cannot be put back, or its grant does not hold, the proxy stays off
the job's network: the job never reaches more than it was given. On a rootless Podman 4.x whose network keeper does
not hold, the detach gate leaves the proxy on the network without the job's grant, so the job keeps the allowlist's
reach without its private endpoints, which the record and the run page say. The log says `job_egress_reattached`, `job_egress_lost`, `job_egress_detach_blocked`
or `job_egress_unread`, and the run record keeps what happened as `egressProxy`, which a console from this release shows on
the run page ([egress.md](egress.md#the-shape)). The job image, the receiver and the sandbox gateway are unchanged; the
`openshell` venues have no job network and are not checked.

| Stored state | What changes and how to move it |
|---|---|
| Run records | A new CONDITIONAL key, `egressProxy` (`{ reattached, lost?, unread? }`), only on a run whose check put the proxy back, found it off the network and could not put it back, or could not read it; every other record is byte-identical, and `v` stays 1. |
| Grant folder (`egress-grants/`) | The same files: a check writes the job's grant at the proxy's new address and removes the one at the address it left. The teardown removes every grant naming the job's network, as before. |
| Mixed versions | Nothing to order. An older worker does not check its running jobs. An older console reads the record without the row; its `dispatch_runs` passes the key through whole (a count, a fixed word and an instant). |

#### The model role edit preview names the jobs in line it makes the worker refuse (#1145)

A console from this release asks, in a model role edit's preview on the Models page, the worker's own model role step
about every job in line, under the role map as it stands and as proposed, and names each job the edit makes the worker
refuse at pickup as `model-role-unknown`, `model-role-provider-conflict` or `model-roles-invalid`
([editing in the console](model-roles.md#editing-in-the-console)). It previewed such an edit as safe, and the job was
refused when a worker picked it up. Workers resolve roles and refuse exactly as before.

| Stored state | What changes and how to move it |
|---|---|
| Job data, triggers file, Valkey keys | Nothing changes: the same shapes and keys. The preview reads the jobs in line and writes nothing; its confirm reads none of them. |
| Mixed versions | The worker package's `@edgehero/pi-dispatch/model-roles` exports the step, `pickupModelRoles`, and the checks on a job's own model fields before it, `pickupModelPrecheck`, which the worker now calls, and the effective job it starts from moved to a module of its own, with the worker's behaviour unchanged. The console's build inlines both. Release the console and the worker together. An older worker resolves roles by the same rules, so it refuses what the preview names; an older console names none of these jobs. |

#### A GitLab merge request trigger that matches by label keeps its questions and approvals (#1144)

A worker from this release keeps the questions a GitLab merge request trigger asks when it matches by label (`on.any` or
`on.all`), and runs its gated jobs. GitLab reports such a match as a label while the trigger is a `pull_request` trigger,
and the worker held the two apart: each question was withdrawn as `question-policy-changed` at its first check (about
half an hour) with the fixed comment on its item, the run an answer queued was refused at pickup, and every gated job was
refused `approval-policy-changed` at pickup. A console from this release builds an approval typed into its run page for
such a job, where it said the trigger no longer declares resumable gates, and counts such a trigger's runs as its runs:
on its trigger page and its runs link, in the runs filter, in Insights' runs and costs by trigger, and on the run
page, which named no trigger for them. That includes runs recorded before the upgrade, since the record is read, not changed. Every other
trigger, and GitHub's, Forgejo's and Azure's pull request triggers, behave as before. The worker and the console; the
job image, the receiver and the sandbox gateway are unchanged.

| Stored state | What changes and how to move it |
|---|---|
| Run records | Nothing changes: such a run is still recorded `triggerType: "label"` with its `!` target, and the console reads that as its merge request trigger's run. An older console keeps leaving such runs out. |
| Question records (`run:question:` keys) | The same shape. A new question of such a trigger stores the trigger's own event, `pull_request`, in its `configDigest`, where it stored `label`; every other record's digest is the same as before. Nothing to move: a question stored the old way is withdrawn at its first check, as before, so none survives the upgrade by more than about half an hour. |
| Mixed versions | Upgrade the worker and the console together for approvals. An older worker checks a record a newer one wrote against the trigger's own event and agrees, so a question asked on a newer host survives an older host's check. An older worker still refuses such a trigger's gated jobs, and its own questions are still withdrawn. An older console still refuses an approval typed for such a job; a newer console beside an older worker queues the reply, and that worker refuses it `approval-policy-changed` and cancels the request. |

#### The token step of a browser terminal names a shell that is gone or replaced (#1133)

A console from this release refuses the token step of a browser terminal whose shell is no longer registered, or whose
registration now names another container, with "This exact sandbox shell is no longer registered. Open it in your
terminal first, then reload Sandboxes.", as a launch already did, where it said "This launch belongs to another tab or
sign-in, or has expired". A sign-in that ended while the console read the shell registrations still says the launch
changed, and a read that cannot say still says the authorization could not be read. A grant written before the shell
went is still revoked, so the browser cannot redeem it. The console only: the sandbox gateway, the worker, the job image
and the receiver behave as before.

| Stored state | What changes and how to move it |
|---|---|
| Control store (`sandbox-gateway:` keys) | Nothing changes: the same writes and revocations, with the same reasons. |
| Mixed versions | Nothing to order: the console alone answers the token step. An older console keeps the old words. |

#### A watcher on its driver's own gateway reads how the shell ended (#1132)

A sandbox gateway from this release ends a watch on the gateway process its driver runs on with the driver's own ending
when that ending is about the shell: "Shell no longer registered" (#1129) or "Sandbox ended". Such a watch said "The
driver disconnected" whenever its driver's terminal ended before the watch's own check, and the shell's word otherwise,
so two watchers of one shell could read different things. A watch whose gateway process stops now says "Gateway
stopped", where it said "The driver disconnected" because the gateway ends its driver first. A watch on another gateway
process ends by its own check, as before, and every other ending of its driver (a closed page, a revoked operator)
still reads "The driver disconnected".
The sandbox gateway only: the console, the worker, the job image and the receiver behave as before.

| Stored state | What changes and how to move it |
|---|---|
| Control store (`sandbox-gateway:` keys) | Nothing new is stored. Such a watch's intent is released with `shell-unregistered`, `sandbox-ended` or `gateway-stopped` where it held `driver-ended`, as it already was when the watch's own check came first. |
| Mixed versions | Nothing to order: the gateway process the driver runs on picks the word for the watches on that process, so one without this change still says "The driver disconnected" there. "Shell no longer registered" needs a console with #1129, as that block says. |

#### The trigger edit preview names every refusal the triggers file causes at pickup (#1141)

A console from this release asks, in a trigger's edit preview and under Before you change it on its page, the rest of the
checks a worker makes at pickup that read the triggers file, in the worker's order: after the question check, the approval
check, the one-shot's, the merge permission's and the private endpoints' grant. A job is named
`approval-policy-changed`, `once-already-spent`, `merge-policy-changed` or `private-endpoint-withdrawn` where the worker
will refuse it so, and the card preview of a gated trigger's cap edit says how many parked approvals it cancels
([the edit preview](console.md#what-a-triggers-jobs-get), [approval gates](approval-gates.md#a-trigger-that-changes)).
Workers refuse, decide and cancel exactly as before. A block of its own beside #1140's, since each says what one change
reads and asks of the worker.

| Stored state | What changes and how to move it |
|---|---|
| Job data, triggers file, Valkey keys | Nothing changes: the same shapes and keys. The console reads approval requests (by an item, by the id a parked run's record or a reply names, and off the deadline index) and never writes them. |
| Mixed versions | The worker package's `@edgehero/pi-dispatch/pickup-file-gates` holds all seven checks, and the approval runtime's pickup reads are split from its writes (`decideApprovalPickup`), with the worker's behaviour unchanged. The console's build inlines both. Release the console and the worker together. An older worker on another host makes the same checks in the same order, so it refuses what the preview names; an older console names none of these jobs. |

#### The trigger edit preview names the jobs in line the question check refuses (#1140)

A console from this release asks, in a trigger's edit preview and under Before you change it on its page, three of the
checks a worker makes at pickup that read the triggers file, in the worker's order: the pool check, the question check and
the skew check. The run an answer queued is named `question-policy-changed (the trigger that asked its question)` where the
change moves the asking trigger's event, forge, flow or ask mode; a comment that answers an open question is no longer
named `trigger-skew`, since the worker ends it at the question check. The card preview also says how many open questions
the trigger asked the change withdraws ([the edit preview](console.md#what-a-triggers-jobs-get),
[questions](questions.md#a-trigger-that-changes)). Workers refuse, bind and withdraw exactly as before.

| Stored state | What changes and how to move it |
|---|---|
| Job data, triggers file, Valkey keys | Nothing changes: the same shapes and keys. The console reads question records (the record, the decision key, an item's open records and the open index) and never writes them. |
| Mixed versions | The worker package exports its checks as one ordered list (`@edgehero/pi-dispatch/pickup-file-gates`), and the question runtime's pickup reads are split from its writes (`decideQuestionPickup`), with the worker's behaviour unchanged. The console's build inlines both, so a published console carries its own copy and never looks for the export at run time. Release the console and the worker together. An older worker on another host makes the same checks in the same order, so it refuses what the preview names; an older console names none of these jobs, and names a bound answer `trigger-skew`. |

#### Residents in the console (#1136)

The console shows residents under Fleet, Residents, and a resident's own page, and a person pauses or resumes one there
([residents](residents.md#in-the-console)). Host detail and Fleet say what residents reserve from a host's budget,
Overview's Needs you names a resident in a crash loop, refused or stopped after an exit 2, Spend's Capacity says
residents' share of memory, and the fleet's pause and resume previews name the residents they stop or start.

| Stored state | What changes and how to move it |
|---|---|
| Valkey keys | None new: the console reads `resident:status:<name>`, `resident:segments:<name>`, the lease and the day ledger, and writes only `resident:paused`, by the worker's own code. |
| Host registry | Each worker publishes `residentMemMiB`, `residentCpuCenti` and `residentCount` in its row. A worker from before publishes none, and the console says its residents' reservation is not said. |
| Day ledger | The console reads a model-side resident's day spend with its `spent` mark, which says whether the day's hold is spent; nothing new is written. |
| Audit log | Two new write kinds, `resident-pause` and `resident-resume`; the closed list of row actions is unchanged. |
| Release together | The console and the worker move together. The console's build carries the worker code it uses, so the reason is the data: it reads the registry's three reservation fields and the resident keys (`resident:status:<name>`, `resident:segments:<name>`, the lease and the day ledger), which only a worker of this release writes, the supervisor and the spend in segments included. Against an older worker the console shows those facts as not known or not said, never as none. |

#### Resident services, supervised outside the job slots (#1136)

A worker runs the [residents](residents.md) its triggers file names for it: long-running containers outside the job
slots, held to their own egress, folder and mounts. A resident holds one kind of credential or none: provider keys
spent against a day hold in segments, or a renewable GitHub token of the operator's own App, renewed while it runs and
withdrawn before every stop. The supervisor and the credentials and spend ship together in this release, with the job
image of the same release. A deployment that declares none keeps working through a plain
upgrade with no new step: no resident container, network or Valkey key exists, and the worker lists and reads nothing
for them. What changes for every deployment is the egress proxy's include, once it is rendered again (by
`pi-dispatch egress render`, or a fresh `pi-dispatch init`): it ends with the residents' static lines, and the grant
helper is then asked on every request a job makes. A job's reach is unchanged (measured with the pinned proxy image on Docker 27.5).

| Stored state | What changes and how to move it |
|---|---|
| Triggers file | A `residents` block needs version 14. **The order**: every worker first, then every receiver, then the console, and only then add the block. An older worker holds every job while the file is stamped 14 (`newer_release_hold`); an older receiver keeps its last good file on a live reload and refuses to start on a restart; an older console refuses to write the file. Going back: remove the block before you start an older worker, or it holds every job. |
| Valkey keys | New `resident:paused` (back it up), `resident:lease:<name>` and `resident:gen:<name>` (ephemeral), `resident:status:<name>` and `resident:segments:<name>` (derived), and, for a model-side resident, `resident:budget-days:<name>` and `resident:budget:<name>:<day>` (back them up, as `run:budget:*`; [backup](backup.md)), whose `spent` field keeps the rest of a spent day keyless. Nothing to migrate. |
| Logs folder | A new `residents/` folder: each segment's record and log (`<name>.s<n>.json`, `.log`), and `residents/audit/YYYY-MM.jsonl`, pruned on `PI_LOG_RETENTION_DAYS` (each resident's newest record stays). |
| Residents folder | New `PI_RESIDENTS_DIR` (by default beside the jobs folder), one `0700` folder per resident with its heartbeat folder and its feed copy, made at its first start, and a model-side resident's `models.json` copy or a writer's credential drop and file secrets. |
| Audit file | Each writer's token renewal and withdrawal is a line of `residents/audit/YYYY-MM.jsonl`, beside the starts, stops and pauses. |
| Egress proxy | The private include now ends with the residents' static lines, and the grant helper answers their questions. Before you add a resident, run `pi-dispatch up` (it puts the package's helper back), then `pi-dispatch egress render` and the reload it prints. A render now runs the helper inside the proxy before it writes a changed include even with no private endpoint declared, since the residents' lines ask it on every request; with nothing declared a helper that does not answer leaves the include as it is (said) and refuses nothing. Until then a resident is refused (`egress-not-ready`); jobs are not affected. Between the render and squid's reload the file holds the new lines while squid still runs the old include, and a resident started in that gap has a job's reach until the reload, so reload right after the render. |
| Settings | New `PI_RESIDENTS_DIR`, `PI_RESIDENT_MAX_MEMORY` (4g) and `PI_RESIDENT_MAX_CPUS` (2), and `PI_RENEWABLE_PROFILES` (env only), the resolvers of a writer's renewable token. |
| Release together | The worker, the receiver, the console and the **job image** move together: a resident's image is built from the job image of the same release, which declares the `resident` capability, and the worker refuses an image without it (`image-capability`), or without `credentialRefresh` for a writer. Only that job image ends a segment on a spent hold, restricts a resident to its listed models (and a resident that lists none, its pi children included), carries the exit line's `unansweredBoundMicros`, `inflightBoundMicros` and `keylessRefused`, goes on past a refused call for the keyless rest of a spent day, and removes a writer's token on a withdrawal. |
| Host budget | Each resident's size comes off the host budget the jobs see from the moment it passes its start's budget check, while it runs and while it waits to restart, until it is refused, paused, stopped as a crash loop or stopped, and while another process on this host holds its lease. On a full host the jobs see less room once a resident runs. Doctor's budget line and its CPU quota line say the same budget. |

#### A job lifecycle feed in the logs folder (#1136)

The worker and the receiver write the job lifecycle feed, one file per UTC day in a new `lifecycle/` folder of the logs
folder, and the console reads it at `GET /api/lifecycle-feed` ([lifecycle feed](lifecycle-feed.md)). `pi-dispatch
cancel`, the console and the `/dispatch` panel write into it too, for a job they remove before it ran. It is on by
default; `PI_LIFECYCLE_FEED=0` turns it off. Nothing else stored changes.

| Stored state | What changes and how to move it |
|---|---|
| Logs folder | A new `lifecycle/` folder (`0700`) of day files (`0600`), pruned on `PI_LOG_RETENTION_DAYS`. Nothing to migrate. The compose receiver writes into it only with the override the feed's page shows. Without it the receiver serves on, and its lines never reach the host's feed: with no `PI_LOGS_DIR` in its `.env` they land in its own container's home, said nowhere and lost when the container is recreated; with a `PI_LOGS_DIR` naming a host path it cannot write it says `lifecycle_feed_unwritable` once an hour. The receiver now reads `PI_LOG_RETENTION_DAYS` to prune the feed; a value the worker would refuse keeps 30 days there and says `lifecycle_retention_invalid`, and never stops the receiver. |
| Job data, triggers file, Valkey keys | Nothing changes: the feed is a file, with no Valkey key and no new job field. `enqueueForgeJob` adds `windowEndsAt` to its answer for a swallowed delivery. |
| Mixed versions | The receiver imports `@edgehero/pi-dispatch/lifecycle-feed`, which this release of the worker package adds. The release that ships the feed raises the receiver's dependency floor to it, and ships the worker, the receiver and the console together. An older worker or receiver writes no lines, so a host running one has a feed without that process's lines; an older console has no route. |

#### The trigger edit preview names the jobs in line a pool edit refuses (#1078)

A console from this release names, in a trigger's edit preview and under Before you change it on its page, each job in line
that a worker will refuse as `model-selection-policy-changed (its model pool)`: one whose random pool the file no longer holds
(a candidate added or taken off), or no longer allows (`PI_ALLOWED_MODELS` in the deployment's `.env` leaves a candidate out
where the trigger has no `run.models`). It asks the worker's own pool check of each job, and a schedule with a pool now reads
its jobs in line for it too ([the edit preview](console.md#what-a-triggers-jobs-get)). Workers refuse exactly what they
refused before, and nothing stored changes.

| Stored state | What changes and how to move it |
|---|---|
| Job data, triggers file, Valkey keys | Nothing changes: the same shapes and keys. The console reads the jobs in line it already read for the skew check, and `PI_ALLOWED_MODELS` from the deployment's `.env`. |
| Mixed versions | The worker package exports its pool check (`@edgehero/pi-dispatch/model-selection-policy`), which the console's build inlines, so a published console carries its own copy and never looks for the export at run time. Release the console and the worker together. An older worker on another host runs the same check, unchanged, so it refuses what the preview names; an older console names none of these jobs. |

#### The Add preview for a Qwen Token Plan provider on the shared key says what changes (#1125)

The preview of **Add key** for a Qwen Token Plan provider whose own variable is unset while the shared region variable
is set now says that the provider's future jobs use the new key instead of the shared one, and that the shared one
stays in place for the other plan that reads it ([the variables pi reads](provider-keys.md)). The worker's setup host
names the shared variable in its plan, so the worker and the console change together. What Add writes is unchanged.

| Stored state | What changes and how to move it |
|---|---|
| `.env` | Nothing changes: Add still writes the provider's own variable alone. |
| Mixed versions | A console older than this release cannot read the plan of a worker from this release for such an Add: it says "Host setup reports process-failed" and saves nothing (`up --console` refuses a worker and a console of different versions on one host). Upgrade the console with the worker. A console from this release beside an older worker previews the Add as before, without the two sentences. |

#### A browser terminal whose shell is gone or replaced says "Shell no longer registered" (#1129)

A console and a sandbox gateway from this release end a browser terminal whose shell is no longer registered (the
terminal that opened it stopped renewing the registration, so it expired) or whose registration now names another
container as "Shell no longer registered", where the page said "Operator session ended" though the sign-in was fine.
The page says the shell may still be running, since an expired registration does not prove the container stopped, and
to open it in your terminal again, then reload Sandboxes. Its watchers read the same, also on the driver's own gateway
(#1132). A terminal whose operator lost authority at the same time still says
"Operator session ended". The console and the sandbox gateway: the console stores the new reason with the revocation,
and the gateway carries the control store scripts that answer it. The worker, the job image and the receiver are
unchanged.

| Stored state | What changes and how to move it |
|---|---|
| Control store (`sandbox-gateway:` keys) | The same keys. A revoked intent's `reason` can be `shell-unregistered`, a new end reason. The scripts a gateway runs for an open terminal (its renewal, starting a driver, readying a watch, a driver's controls) answer that word for such an intent where they said `authorization-expired`, to the intent's own connection only; every other answer is unchanged. Nothing to move: a revoked intent expires a minute after its revocation. |
| Mixed versions | Upgrade the console and the sandbox gateway together. An older console never writes the word, so a gone or replaced shell still says "Operator session ended" with any gateway. A newer console beside an older gateway: that gateway cannot read an intent holding the new reason, so its next renewal ends the terminal as "Operator session ended" with a 5.4.4 gateway (as before) or as "Authorization could not be checked" with one that has #1039 and #1048, and its release of that attachment fails, so the shell's browser window stays held until its 15-second lease runs out: a browser terminal opened on the same container in that time reads "Already open". |

#### A shell registration read that does not answer no longer ends browser terminals as revoked (#1128)

A console from this release no longer revokes every browser terminal when the read of the shell registrations it makes
every second does not answer (it timed out on a slow Valkey, say), nor a terminal whose shell that read may have left
out: one past the first 256 registrations, or beside a registration that does not parse. Each page said "Operator
session ended" though nobody revoked anyone. The console now stops renewing those terminals while it cannot tell: a read
that answers at the next check costs nothing, and one that stays unanswered ends each terminal within its five-second
lease as "Authorization could not be checked" (with a sandbox gateway from this release). A shell that is gone from the
registrations, or that another container replaced, still ends its terminal at once. **Open in browser** on such a read
says the authorization could not be read and to retry, where it said the shell was no longer registered, and one whose
sign-in ended while the read waited says the launch changed. The console only: the sandbox gateway, the worker, the job
image and the receiver are unchanged, and nothing stored changes.

| Stored state | What changes and how to move it |
|---|---|
| Control store (`sandbox-gateway:` keys) | Nothing: the same keys, scripts and refusal words. The console writes no revocation for a read that did not answer. |
| Mixed versions | An older console revokes on such a read, as before. Upgrade the console and the sandbox gateway together, as #1039, #1048 and #1122 already need. |

#### Questions a skill can ask, shown until answered (#917)

`await_human_input` takes a dedup key, a fixed cue, answer options and a private question copy, and `run.awaitInput`
without `run.resume` is a new fresh mode in which the answer starts a new job of the asking trigger, allowed beside
secrets ([questions](questions.md)). One question record per item, flow and key is what every console surface shows.
The job image, the worker and the console change together. The receiver and the poller have no change of their own.

| Stored state | What changes and how to move it |
|---|---|
| Job image | A new capability, `questions`. A fresh-mode trigger needs it and `exitAuth`, or its job is refused before spend (`job-image-questions-unsupported`). Rebuild the image first: an older runner refuses `PI_AWAIT_INPUT=fresh`, and a runner of this release reports `withdraw_question` among its tools on every job armed to ask, which an older worker's record drops as an unknown tool (the run's `loaded` field). |
| Triggers file | Version 13 when it holds a fresh-mode trigger (`run.awaitInput: true` without `run.resume`); every other file keeps its version. An older worker or console defers a version 13 file, and an older receiver keeps the rules it had. |
| Job data | Two new fields, `questionAnswer` (a console answer) and `questionContinuation` (the job an answer started), and job data version 15 for both. An older worker defers such a job as `newer-release`. |
| Valkey keys | A new family, `run:question:*`: `run:question:q:<id>` (each question's record), `run:question:item:<sha>` (an item's open questions), `run:question:decision:<sha>` (the record a job answered, by the sha256 of that job's id, so a retried answer finds it), and the indexes `run:question:open`, `run:question:due` and `run:question:check`. Terminal records expire a day past a job's 31 days; an answered one, and its decision key, are kept at most 30 days past the answer plus that; open ones never expire. Nothing to move: no older build reads them ([backup](backup.md)). |
| Run records | Two conditional keys, `question` and `questionsWithdrawn`, and six reasons (`question-answered`, `question-already-answered`, `question-superseded`, `question-policy-changed`, `question-state-unavailable`, `job-image-questions-unsupported`). An older console shows a fresh-mode ask as a plain completed run and a new reason as a token it has no sentence for. |
| Mixed versions | Upgrade in this order: the job image, then every worker, then the console, then reinstall the receiver and the poller. The receiver and the poller have no code change and no floor change: their `^5.4.4` range takes this release's worker package when they are reinstalled, and one that is not reinstalled keeps the rules it had on a version 13 file, so it stops taking every edit of the triggers file, not only the fresh-mode trigger. Add a fresh-mode trigger only after the image, every worker and the console run this release and the receiver and the poller were reinstalled. A resume-mode park from an older runner still opens a record (with the default key, cue and options) once its worker runs this release. |

#### Dated requests, `pi:after:<date>` (#1126)

A `pi:after:2026-12-01` label beside a job label, `<phrase> after 2026-12-01` in a comment, `pi-dispatch run --trigger
<id> --after <date>` and the console's Run after hold a request's job until that date, then read the item (or the
trigger) again and start against it as it is then ([dated requests](wait-for.md#dated-requests)). The worker, the
receiver and the console change together; the job image is unchanged.

| Stored state | What changes and how to move it |
|---|---|
| Job data | Two new fields, `deferredStart` on a dated job and `deferredStartWake` on a wake notice, and job data version 14 for both. An older worker defers such a job as `newer-release` instead of running it now, so upgrade every worker before the receiver and the console start writing them. |
| Valkey keys | `wait:dated:<key>` (the dated lease) and `wait:item:<item>` (the held dated jobs of an item), both under `wait:*` and TTL'd to the hold, `wait:ended:<item and flow>` (when a hold its labels ended, kept an hour) and `wait:woke:<item>` (when a wake notice for the item was answered, kept an hour); the hold hash `wait:job:<id>` gains `source`, `dateLabel`, `readFailSince` and `wakeAt`. Nothing to move: an older console ignores the new fields. |
| Receiver status record | Gains `reads: ["dated-start"]`. An older console and an older doctor ignore it; this doctor names a live receiver that lacks it while a label trigger exists. |
| `.env` | A new optional `PI_DEFERRED_START_MAX_MS`, default 60 days; a garbled value stops the worker at boot. |
| Triggers file | A label predicate's lists take at most 256 labels and a label name at most 400 characters with no control character; a file beyond that, which loaded before, is refused at load with a message naming the list. |
| Mixed versions | Upgrade the worker, the receiver and the console in one install, worker first. A receiver older than this release ignores a date label and queues the job to run now; one of this release installed beside an older worker package fails at start, since that package has no `deferred-start` subpath. On the forge, add the date label first, or both labels in one change: a job label added alone starts its job at once, and a date label added after it cannot call it back. |

#### A browser terminal revoked while it opens says "Operator session ended" (#1123)

A sandbox gateway from this release reads the control store's answers while a browser terminal opens by the rule an open
terminal already used: a revocation read before its lease ends is "Operator session ended", and one read at or after
that, or a control store that could not answer, is "Authorization could not be checked". A terminal whose operator the
console revoked as it opened said "Terminal connection lost" (a revocation seen as its socket was accepted),
"Authorization could not be checked" (one seen while a watch waited for its driver's page, or as the terminal started),
or, for a driver, "The driver disconnected". A terminal whose window another connection took while it opened now says
"This browser window lost its attachment", as an open one does, where it said one of those three. The sandbox gateway
only (it carries the control store scripts it runs): the console, the worker, the job image and the receiver behave as
before, and nothing stored changes.

| Stored state | What changes and how to move it |
|---|---|
| Control store (`sandbox-gateway:` keys) | The same keys. Two scripts the gateway runs answer more exactly: starting a driver says `authorization-expired` of a revoked or lapsed driver and `window-lost` of a window another connection holds, where both said `driver-ended`, and readying a watch says `window-lost` of a watch window another connection holds, where it said `authorization-expired`. |
| Mixed versions | Nothing to order for the scripts: the gateway carries the ones it runs, so an older gateway keeps its old words and a newer one its new, and the console runs neither. An older console still revokes every terminal on a tokens or enrollment file it cannot read (#1122), and this gateway then says "Operator session ended" as a terminal opens too. |

#### A tokens or enrollment file the console cannot read no longer ends browser terminals as revoked (#1122)

A console from this release no longer revokes every browser terminal when it cannot read its tokens file or the gateway
enrollment file (`sandbox-gateways.json`), say while an editor that saves in place has the tokens file half written, nor
a remembered browser's terminal when that browser's record cannot be read. Each page said "Operator session ended"
though nobody revoked anyone. The console now stops renewing those terminals while the file cannot be read: a file it
reads again at its next one-second check costs nothing, and one that stays unreadable ends each terminal within its
five-second lease as "Authorization could not be checked" (with a sandbox gateway from this release, below). A terminal
whose operator did lose authority (a sign-out, a removed or rotated token, ended sessions, a read-only console, a
changed or removed enrollment) still ends as "Operator session ended" at once, also while the other file cannot be read.
[Change the tokens file](console.md#create-the-first-token) with the token commands, or write a new file beside it and
rename that over it. The console only: the sandbox gateway, the worker, the job image and the receiver are unchanged,
and nothing stored changes.

| Stored state | What changes and how to move it |
|---|---|
| Control store (`sandbox-gateway:` keys) | Nothing: the same keys, scripts and refusal words. The console writes no revocation for a file it could not read. |
| Mixed versions | An older console revokes on an unreadable file, as before. A terminal that lapses while a file stays unreadable says "Authorization could not be checked" with a sandbox gateway from this release; an older gateway, released before #1039 and #1048, can still read that lapse as "Operator session ended" when a renewal crosses the lease's end. Upgrade the console and the sandbox gateway together, as #1039 and #1048 already need. |

#### pi 1.7.0 (#1119)

The job image and the worker run pi 1.7.0. pi 1.7.0 removed its install telemetry, the `enableInstallTelemetry`
setting and `PI_TELEMETRY`, which also kept pi's attribution headers off a job's requests; the runner now keeps them off
itself, so a job sends a provider the headers it sent before. pi now prices an image model's output at its image output
price, and the cost cap bounds a model that has one at that price.

| Stored state | What changes and how to move it |
|---|---|
| Job image and workers | Both run pi 1.7.0. Upgrade the image first, then every worker, as [the order](#the-order) says. The image no longer sets `PI_TELEMETRY`, which nothing reads any more. |
| Overlay `models.json` | Same shape. pi 1.7.0 reads two more keys, `cost.imageOutput` (on a model's table or in `modelOverrides`, a number) and `compat.supportsReasoningReplay` (Bedrock, a boolean), and a worker from this release checks both the way pi does. A model with an image output price above 0 counts as priced: a job on a declared endpoint's model that has one reserves in the dollar windows, and the cap bounds its output at that price. |
| Mixed versions | Nothing to order beyond the image first. An older worker loads the two keys without checking them and counts a model priced only by its image output as free; an older image's pi ignores them. |

See [codemode's models](mcp.md) and [what the cap charges](costs.md#what-the-cap-charges).

#### A Qwen Token Plan provider on the shared key reads as set by it (#1068)

Since pi 1.6.0 each Qwen Token Plan provider reads its own variable first and then the region variable both plans
used to share (`QWEN_TOKEN_PLAN_API_KEY`, or `QWEN_TOKEN_PLAN_CN_API_KEY` for the two `-cn` providers). A console from
this release shows a provider whose own variable is unset and whose shared one is set as **Shared key set**, where it
showed **Other credential takes precedence**, and offers **Add key** for the provider's own variable, which pi prefers
from then on ([the variables pi reads](provider-keys.md)). The worker's setup host, which writes that key, refused it
the same way, so Add takes the console and the worker. Jobs are unchanged: they ran on the shared variable and still
do until the provider's own key is saved. Anthropic's rows read as before.

| Stored state | What changes and how to move it |
|---|---|
| `.env` | Add writes the provider's own variable and nothing else; the shared one stays for the other plan. Nothing to move. |
| Mixed versions | A newer console beside an older worker on its host offers Add, which that worker's setup host refuses as another credential source; upgrade the worker on the console's host for Add. An older console shows the row as before. `dispatch_connections` gains the source and reason `fallback-key` and a `fallbackKey` name on such a row. |

#### A browser terminal whose operator was revoked says "Operator session ended" (#1039, #1048)

A console from this release revokes a browser terminal whose operator lost authority (a removed or rotated token, an
ended sign-in, a read-only console, a changed gateway enrollment) at the start of its next one-second check, before it
reads the time and the shell registrations, and also while the previous check is still running. A slow registration
read could hold that revocation past the five-second lease, and the terminal then ended as "Authorization could not
be checked". A sandbox gateway from this release ends a driver the console revoked as "Operator session ended" also
when the driver's own roster acknowledgement (sent when a watcher joins) or watch control reaches the control store
before its renewal, where it said "Authorization could not be checked". It ends a terminal whose control store could
not be read, or answered with something that does not parse, as "Authorization could not be checked", where it said
"Operator session ended", and a runtime inspection that fails during a renewal as "Sandbox runtime unavailable". A
terminal whose lease ran out with nobody revoking it says "Authorization could not be checked" also when the store's
refusal is read a moment after the lease ended, before the gateway's own check, where it could say "Operator session
ended". The console and the sandbox gateway: the worker, the job image and the receiver are unchanged, and nothing
stored changes.

| Stored state | What changes and how to move it |
|---|---|
| Control store (`sandbox-gateway:` keys) | Nothing: the same keys, scripts and refusal words. |
| Mixed versions | Nothing to order. An older console revokes after its reads, as before; an older gateway keeps its old words. Each fixes its own half. |

#### Job credentials leave the docker and podman command line (#1114)

A worker from this release starts each job's `docker run` (or `podman run`) with every credential as a bare `-e NAME`
and its value in that command's own environment, so the host's process list (`ps`, `/proc/<pid>/cmdline`) shows the
names and no value for as long as the job runs. The provider key, the minted forge token, run secrets, forwarded
variables and secret bundle values all move, and so does every other variable no list marks as carrying no secret (a
secret file's path variable and the package canary's path among them); the model, the job id, the session and package
paths and the egress proxy stay `-e NAME=VALUE`.
The container gets exactly the environment it got before. The worker alone: the job image, the receiver and the
console are unchanged, and nothing stored changes. Restart every worker: one that is still running keeps putting the
values on its command line until it restarts.

A credential named like a variable the docker or podman command reads itself (`HOME`, `PATH`, a proxy variable,
anything starting `DOCKER_`, `CONTAINER_`, `SSH_`, `XDG_` or `LD_`, the full list is `CLIENT_ENV_GUARD` in
`worker/src/docker-run.mjs`) stays on the command line, and so does one that differs only by case from another
variable of the job: a run secret or forwarded `github_token` beside the minted `GITHUB_TOKEN` stays `-e NAME=VALUE`,
while the upper-case name, the minted token's, still goes bare. `pi-dispatch doctor` names the ones `PI_FORWARD_ENV`
and the triggers file configure (a twin with the name it differs from), and a job logs any it kept as
`secret_env_on_argv`, by name. Rename one to take it off. If the `docker` or `podman` on the worker's `PATH` is a
wrapper that starts the real one with a cleared environment (`sudo` without keeping the environment, `env -i`), the
bare names are absent from the container: point the worker at the real command.

| Stored state | What changes and how to move it |
|---|---|
| Run record, queue, files | Nothing. |
| Mixed versions | Nothing to order. Each worker starts its own jobs; one not yet restarted keeps the values on its command line. |

#### Doctor removes its own CPU-reserve helper, the worker keeps sweeping, and a VM memory warning (#1113)

On a daemon slow enough that removing a container takes minutes (issue #1022), the CPU-reserve helper of a doctor
run could stay in `created` until the daemon restarted. A doctor from this release whose read did not end cleanly runs
one more `docker rm -f` of its own helper at the end of its run and warns, with the command, when the helper is still
there: the warning prints at the end of its output, after any `--live` lines, and its published results file it under
sizing. A worker from this release removes CPU-reserve helpers left in `created` for ten minutes at every ten-minute
check, for as long as it runs, where it stopped after its first pass that left nothing. And on macOS and Windows
doctor warns, right after its host budget lines, when the daemon of the local Docker venue (Docker Desktop, OrbStack,
or a Podman machine serving the Docker API on this computer) runs in a VM with 75% or more of the computer's memory. The worker alone: the job image, the
receiver and the console are unchanged.

| Stored state | What changes and how to move it |
|---|---|
| Containers on the daemon | Fewer left behind: a doctor's helper is removed at the end of its run, or later by the worker. Nothing to move; a helper an older doctor left goes at the worker's next ten-minute check once it is ten minutes old. |
| Worker log | `cpu_reserve_leftovers_removed` keeps its fields and its rule (every pass that removed something, and once each for a pass that was cut short, could not remove one, or kept some). A quiet host logs nothing new. |
| Mixed versions | Nothing to order. An older worker stops sweeping after its first clean pass, as before; an older doctor leaves its helper as before. |

#### ChatGPT purchased credits are declared with `extraUsageCreditMicros` (#1057)

A ChatGPT connection whose account has purchased credits declares them with `extraUsageCreditMicros`, the field a
Claude connection declares paid extra usage with: every call on it then counts against the job's cost cap and the
dollar windows, and a job whose cap is above the credit is refused as `auth-credit-cap-required`. Without the field a
ChatGPT connection is notional, as before. The worker already read the field this way on a ChatGPT connection; this
release states it and pins it with tests, and `pi-dispatch doctor` prints a line for each ChatGPT connection the host
owns without the field. The worker alone: the job image, the receiver and the console are unchanged.

| Stored state | What changes and how to move it |
|---|---|
| `PI_AUTH_CONNECTIONS_FILE` | Same shape and version. To keep a ChatGPT account's purchased credits counted, add `extraUsageCreditMicros` to its connection and keep each job's cap at or below it. Nothing to move. |
| Mixed versions | Nothing to order: an older worker reads the field the same way; only doctor's line is new. |

#### An unknown cost on a subscription call no longer holds the billed dollar windows (#1058)

A job that mixed an API key with a subscription connection without paid extra usage settled every dollar window at its
whole hold when one subscription call came back with no price or with broken usage, although that call bills nothing.
A job image from this release counts those calls apart, and a worker from this release settles such a job to its
billed cost; one billed call whose cost is unknown still settles at the floor. A console from this release reads the
same rule for `≥` and shows the split on the run page. It takes the job image, the worker and the console.

| Stored state | What changes and how to move it |
|---|---|
| Run record `tokens.unpricedNotional`, `tokens.costUnreportedNotional` | New, additive: right after `tokens.costNotional`, only on a job with subscription entries, how many of the `unpriced` and `costUnreported` calls were on a subscription without paid extra usage, each part of its count. `v` stays 1, and an older reader ignores them. No migration or older-state detector is needed. |
| Run record `dollars` | Same keys. Such a mixed job now records `basis` `metered` at its billed cost where it recorded `floor` at its whole hold. Older records keep what they say. |
| Child ledgers (in the job, never kept) | Version 5: each row may count its subscription calls that were unpriced or had broken usage. A child writes at most 100 rows (120 before). A runner and its children are always one image, so no job holds two versions. |
| Mixed versions | Either one older keeps today's floor, in both directions: an older image writes no counts, so a newer worker floors such a job as before; an older worker drops the counts and floors it as before. An older console's cost views show such a run's dollar as `≥`, and its run page shows the counts without the split; a newer console reads a record without the counts as before. Upgrade the image, the worker and the console together. |

See [cost analytics](costs.md#a-subscription-call-whose-cost-is-unknown).

#### A Google model under a cost cap makes its calls again (#1067, #1059)

A job image from this release sends a Google call (google-generative-ai, google-vertex) under a cost cap. The cap's
check of the final request copied it in a way that turned the call's abort signal into an empty object, so every such
call failed before it was sent (the job exited 1 and its retries failed the same way). The same copy sent Bedrock's
image bytes as an object of numbers; they go as bytes now. The check also refuses a Google request whose
`config.automaticContinuation` a hook removed or turned on, and on Mistral it reads the `maxTokens` a hook raised. The
job image alone: the worker, the receiver and the console are unchanged, and nothing stored changes.

| Stored state | What changes and how to move it |
|---|---|
| Run record `reason` | Same words. A capped Google call now runs. A final request the check cannot bound (a Google request without `automaticContinuation: false`, or one holding a value that is not plain data, such as a Date or a signal anywhere but a Google request's `config.abortSignal`, which the old check turned into text or `{}`) and a Mistral call whose hook raised `maxTokens` past the room left are refused as `cost-cap` with `why: "final-payload"`, as any such final request already was. `v` stays 1. |
| Mixed versions | Nothing to order: the job image alone. |

### 5.4.4

#### A provider's spending limit is a used-up quota (#1106)

A job image from this release ends OpenRouter's 403 for a used-up workspace budget or a key past its limit as the
infrastructure exit with signed `quota-exhausted` evidence, where it ended as `provider-auth-refused`, so the model
cools down and a random pool or a fallback list passes it over. A 402 on an api whose status the runner observes
already ended as the infrastructure exit, without that evidence; it now carries it too, so only the 403 changes its
reason. A worker from this release keeps what the provider said beside a provider error in the run record and its
log. Both halves are needed for both: the job image gives the quota and the cooldown, the worker gives the message.

| Stored state | What changes and how to move it |
|---|---|
| Run record `reason` | Same words. An OpenRouter budget or key-limit refusal is now `container-infra-exit` with `providerFailure.kind` `quota-exhausted` (retried while attempts are left, then the quota comment) where it was `provider-auth-refused`. Older records keep what they say. |
| Run record `providerMessage` | New, additive: the provider's own message beside `provider-auth-refused` or a provider's error (`container-infra-exit`), off the signed exit line, with every secret value the attempt held taken out and cut to 500 characters, a conditional key before `v`. `v` stays 1 and every reader ignores it. The console's pages do not show it, and a console from this release leaves it out of what its tools hand a model; an older console's `dispatch_runs` hands it to the model whole, until the console is upgraded with the worker. No migration or older-state detector is needed. |
| Valkey `dispatch:model-cooldown:<digest>` | Same key and shape: a spending limit now writes the six-hour quota cooldown any used-up quota writes. |
| Mixed versions | A newer job image with an older worker: the refusal is `quota-exhausted`, the model cools down and the pool passes it over (an older worker reads that evidence as it reads any used-up quota), but the record keeps no message. An older job image with a newer worker: the refusal is still `provider-auth-refused` with no cooldown, but the record and the worker log keep the provider's message, which names the budget. Upgrade both. |

#### A job whose `docker run` never returns ends at its limit (#1104)

A worker from this release kills its own `docker run` 10 seconds after any stop on a runtime that does not answer,
bounds that stop at 10 seconds, records a container that never wrote a line as `container-never-started` (refunded,
and retried only when the job has attempts left) under the conditions
[job limits](job-limits.md#when-the-runtime-does-not-answer) names, and removes the leftover container through its
runtime once the runtime answers, before anything else runs on that container's name or folder. The worker alone: the
job image, the receiver and the console are unchanged.

| Stored state | What changes and how to move it |
|---|---|
| Run record `reason` `container-never-started` | Same word, same meaning, one more case: a time limit's stop of a container that never wrote a line, on a runtime that did not answer. Such a record names no `mainCredential`, as for every container that never started. `v` stays 1, and every reader reads it as before. |
| Host budget (process memory) | An orphan may carry `killedClient`, which makes the sweep remove its container whatever its state. The ledger is not stored: a restart starts it again from the boot listing, as before. |
| Mixed versions | Nothing to order. An older worker keeps waiting on such a `docker run` as before; only workers from this release end it. |

### 5.4.3

#### A pi child on a subscription holds an admission of its own (#1098)

A job image from this release lets a separate pi process that the job starts, a staged package's own child among them,
use the job's subscription through an admission of its own, which the child meter the image loads first in every pi
child runs, as the job's runner does. Before, such a child's first call was refused and the job stopped as
`model-not-allowed`.

| Stored state | What changes and how to move it |
|---|---|
| Image capability `subscriptionChildren` | New, not a gate: an image without it refuses such a child's subscription calls before they are sent, as before, so no worker refuses anything for it. |
| Run record `tokens.costNotional` | Same key, same meaning, wider: it now also holds the list price of a child's calls on the job's notional subscription providers, so the dollar windows settle only the billed rest, as for the runner's own calls: only the calls the child's own admission let through, which its ledger marks. Nothing moves, and no older-state detector applies. |
| Child ledgers (in the job, never kept) | Version 4: each row may mark the part of its cost the child's admission let through. A runner and its children are always one image, so no job holds two versions. |
| Mixed versions | Any worker reads the image's `costNotional` as it reads it today. An older image refuses the child's calls, as before. |

See [subscription authentication](subscription-auth.md#supported-jobs-and-visibility).

#### A subagent on a subscription (#946)

A job image from this release runs a subscription job's role child inside the runner, on the subscription it admitted,
with pi's built-in tools and the job's skills but no extension tools. Before, the child was a separate pi process, which
the subscription refused, and the job stopped at its first child call.

| Stored state | What changes and how to move it |
|---|---|
| Image capability `subscriptionRoles` | New: the runner runs a subscription job's role child inside itself. A worker from this release refuses a subscription job with a role map on an image without it, before it spends (`job-image-subscription-roles-unsupported`). |
| Run record `modelRoles.refusals[].reason`, reason `job-image-subscription-roles-unsupported` | New, additive: `subscription-child-unsupported`, a role child on the subscription that the runner could not run inside itself, refused before it started; and the image refusal. `v` stays 1. An older reader shows the new run reason as its token, and keeps none of a run's role refusals when one of them is the new one. No migration or older-state detector is needed. |
| Mixed versions | See the two rows on a subscription job with a role map in [mixed versions](#mixed-versions-what-is-safe): ship the image and the workers together. |

See [model roles on a subscription](model-roles.md#on-a-subscription).

#### pi 1.6.1 and its decision models (#1094)

| Stored state | What changes and how to move it |
|---|---|
| Job image and workers | Both run pi 1.6.1. Upgrade the image first, then every worker, as [the order](#the-order) says: an image older than this release records no provider response id for a watch decision, and a worker older than it ignores one an upgraded image wrote. |
| Valkey watch traces (`watch:trace:<finding>`) | A watch decision's trace entry may carry two new optional fields: `responseId` (the provider's id for the classify call, operator only) and `billed` (the provider billed the cost). An older worker drops both when it imports a trace, and an older console does not show them. The durable finding record is unchanged, so nothing needs moving. |
| Triggers file | Unchanged in shape. A watch `decide` or the Zero touch grouping model on a Radius decision model, or on an overlay classifier whose protocol the cost bound does not price, is now refused before a container starts (it was refused inside one). `openai/gpt-6-luna` as a `decide` or grouping model now loads, where it was refused. |
| Forks | A fork asking for thinking `off` on a Claude 5.5 model served through Amazon Bedrock, GitHub Copilot, Cloudflare AI Gateway or Vercel AI Gateway is refused as `thinking-level-unsupported`, since pi 1.6.1 would run it at the lowest level instead ([chat.md](chat.md)). |

See [watch decisions](watch-decisions.md#which-decision-models).

#### Another host's artifacts on any console (#942)

A console now shows and serves the files a forge job kept on another host, by asking that host over the deployment's
Valkey (the artifacts channel), so the link in the job's comment works on whichever console it names. The files stay
in `PI_ARTIFACTS_DIR` on the host that ran the job, under that host's retention.

| Stored state | What changes and how to move it |
|---|---|
| `PI_ARTIFACTS_DIR`, run records, job data | Unchanged. Each worker reads its store as before, and answers for it on the channel. |
| Valkey | No key. Two pub/sub channel names, `artifacts:request:<host>` and `artifacts:reply:<id>`, carry the requests and the replies and keep nothing ([backup.md](backup.md)). |
| Mixed versions | A host shows its files on another host's console only once it runs this release: an older worker does not answer, and the card says the host did not answer in time or runs an earlier version. The console imports the channel from `@edgehero/pi-dispatch`, so install the console's and the worker's packages of the same release together, as [step 4](#before-you-start) says. |

See [a run's artifacts](console.md#a-runs-artifacts).

#### Weights in a random model pool (#996)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file `run.modelSelection.weights` | New optional key inside a random pool: an exact candidate to a whole number from 1 to 100. A file that uses it is stamped version 12 by the writers; a file without it keeps its bytes and version. |
| Queued job data `modelSelection.weights` | New, at version 13, only on a job whose pool sets weights; every other job keeps its bytes and stamp. An older worker holds such a job (`newer-release`). |
| Valkey `dispatch:model-selection:v1:<digest>`, run records | Unchanged. The stored choice and the run record's pool carry no weights, so a weight-only edit refuses no queued job, and nothing needs moving. |
| Mixed versions | See the row on a random pool with `weights` in [mixed versions](#mixed-versions-what-is-safe). |

See [weighting the pool](triggers.md#weighting-the-pool).

#### Which key a run spent (#998)

| Stored state | What changes and how to move it |
|---|---|
| Run record `mainCredential` | New, additive: where the run's main model got its credential, `{ source, variable? }` (`host-env`, `pi-login`, `subscription`, `run-secret` with the declared variable's name, or `keyless`; never a value), a conditional key before `v`. `v` stays 1 and an older record without it shows no Credential row. An older console leaves it off its run page and `/api/run`, but its `dispatch_runs` passes the field to an agent whole, the declared variable's name included (a name, never a value), until the console is upgraded with the worker. No migration or older-state detector is needed. |

See [which key a run spent](console.md#which-key-a-run-spent).

#### Declared keys for the answer and grouping models (#1013)

| Stored state | What changes and how to move it |
|---|---|
| Triggers file `answerRules[].secrets`, `answerRules[].secretsProfile`, `zeroTouch.secrets`, `zeroTouch.secretsProfile` | New optional fields, the provider API keys an answer rule's models or the grouping job's models take, by reference. A file that uses one is stamped version 12 by the writers; a file without them keeps its bytes and version. A console save of a group name keeps the block's fields and its stamp. |
| Queued answer-draft and grouping jobs | Unchanged and unversioned: each is built from its rule or the block when it starts, and carries the declared names from there. One queued before a rule or the block gains or changes either field ends as `config-changed` (`question-group-config-changed`), buying nothing. |
| Mixed versions | See the row on answer rules and the `zeroTouch` block in [mixed versions](#mixed-versions-what-is-safe). |

See [a key of the rule's own](answer-rules.md#a-key-of-the-rules-own) and [secrets](secrets.md).

#### Quota reserve (#1008)

| Stored state | What changes and how to move it |
|---|---|
| Valkey `defer:job:<id>` | A new reason, `subscription-reserve`, for a job the quota reserve holds. The record expires with its wait, so nothing needs moving. A console from before this release lists such a job under "A reason this console does not know". |
| Valkey `dispatch:subscription-status:<host>` | A Claude connection the host owns carries `reservePercent` when the host sets `PI_QUOTA_RESERVE_PERCENT`. It expires within 90 seconds and is published again, so nothing needs moving; an older console ignores it. |
| `triggers.json` | `run.quotaReserve` is new and needs no `version`: every older loader drops it and loads the file. A watch rule refuses it. |

See [the quota reserve](subscription-auth.md#quota-reserve).

#### A local command trigger that keeps no sandbox (#1023)

| Stored state | What changes and how to move it |
|---|---|
| `triggers.json` | `run.retainSandbox` is new, needs no `version` and does not raise the file's. Only a local command trigger takes it; a watch rule and every other kind refuse it when the file loads. A worker or a receiver from before this release reads a file that has it on a local command trigger exactly when it reads that file without it, and drops the key (measured on 5.4.2). A file whose `version` is above what that release reads is refused by it whole, with or without the key: 5.4.2 reads up to 10. The receiver never needs it. An older worker keeps the sandbox, as it always did, so upgrade the worker on the host that runs the command for the flag to take effect. Nothing stored needs moving: a run that kept no sandbox simply has no directory under `PI_SANDBOX_DIR`. |

See [keeping no sandbox](triggers.md#keeping-no-sandbox-for-a-local-command).

#### Poller heartbeat (#970)

| Stored state | What changes and how to move it |
|---|---|
| Valkey `poller:live`, `poller:h:<name>` | New, a display: a running `pi-dispatch-receiver poll` publishes its heartbeat, which `pi-dispatch status` and Connections read. It expires on its own (five minutes past a beat in a cycle, the wait plus five minutes past the beat before a wait) and a stopped poller deletes it, so nothing needs moving, backing up or cleaning, and no older-state detector applies. Deleting it changes no polling. |
| Mixed versions | A poller older than this release publishes none, so a newer `status` says no poller has published and Connections says "no poller reported" while it runs: upgrade the receiver package where the poller runs. An older `status` or console reads none of it, and an older reader of the receiver records never sees it, since it has keys of its own. |

See [is it running](polling.md#is-it-running).

#### The cost cap counts billed calls only (#1008)

| Stored state | What changes and how to move it |
|---|---|
| Container `PI_SUBSCRIPTION_AUTH` | An entry gains `notional: true` for a connection with no paid extra usage, absent otherwise. A renewal keeps it, and an older image ignores it (it accepts extra keys). Not stored on the host, so nothing moves. |
| Run record `tokens.costNotional`, `notionalProviders` | New, additive: the notional part of `tokens.cost` (only for a job with subscription entries) and the providers whose calls were notional (a conditional key before `v`). `v` stays 1, an older reader ignores both, and an older record without them reads as all billed. No migration or older-state detector is needed. |
| Dollar window counters | Same keys and TTLs. From this release a worker charges a job's billed cost only, and reserves nothing for a job whose every model is on a subscription without paid extra usage, which also leaves its `model:<provider>/<model>` rows. Counters written before keep what they held. |
| Mixed versions | See the three rows on subscription jobs in [mixed versions](#mixed-versions-what-is-safe): the image and the workers each need this release before a subscription call stops counting. |
| Triggers file `run.maxSubscriptionUsd` | New optional field, the list-price allowance for a job's subscription calls. A file that uses it is stamped version 11 by the writers; a file without it keeps its bytes and version. |
| Jobs with an allowance | Told once, at 70% of the allowance by the settled list price of their subscription calls, to report and push, as for the cap. Nothing to set. |
| Queued job data `maxSubscriptionUsd` | New, at version 12, only on a job whose trigger set an allowance; every other job keeps its bytes and stamp. An older worker holds such a job (`newer-release`). |
| Container `PI_SUBSCRIPTION_ALLOWANCE_MICROS`, image capability `subscriptionAllowance` | Written only for a job with an allowance, only to an image that declares the capability; a job with one on an older image is refused before it spends. |
| Run record `tokens.allowanceMicros`, reasons `subscription-allowance` and `job-image-subscription-allowance-unsupported` | New, additive: the allowance a job ran under (only with one), a runner policy stop with its own comment, and the image refusal. An older reader shows an unknown reason as its token. |

See [what the cap counts](costs.md#what-the-cap-counts) and [a subscription allowance](triggers.md#a-subscription-allowance-per-job).

#### Waiting under the cost cap (#985)

| Stored state | What changes and how to move it |
|---|---|
| Run records | A `cost-cap` record's `why` can be `final-payload` or `turn` (a call that cannot wait refused while another process's call waited), each from the worker's closed list. A capped run's `tokens` gain `costChargedMicros`, `costLiftedMicros`, `costWaited` and `costWarned`, and a `cost-cap` record with a `why` gains `costRefusal`, the refusal's four numbers. Nothing moves: older records keep their values and show none of these rows on the run page. |
| Jobs | A job with a cost cap above 0 is told once, at 70% of the cap by what it has spent, to report and, if its flow pushes, to push ([job limits](job-limits.md#warnings-before-the-limits)). Nothing to set. |
| Mixed versions | A worker older than this release drops a `why` it does not know, so a newer job image's `turn` or `final-payload` stop is recorded as `cost-cap` with no `why`; the stop itself is the same. It also drops the four new `tokens` keys and `costRefusal`. An older job image writes none of them and sends no warning. The job image and the worker ship in one window ([the order](#the-order)). |

See [reasons.md](reasons.md#cost-cap) and [what the cap charges](costs.md#what-the-cap-charges).

#### Ended receipts for label jobs (#971)

Workers now post a fixed receipt, marked `pi-dispatch-ended:v1`, on a polled GitHub label job that was refused, stopped
or failed for good, after the comment that says why. It names the job, how it ended and the reason. Run records, job
data, queue keys and the completion receipt are unchanged; no migration, backup path or older-state detector is
needed. Older workers post none, so upgrade every worker. Jobs that ended before the upgrade get no receipt and are not
backfilled. See [ended receipts](github.md#ended-receipts).

#### Refusals before start say why (#969)

Workers now post a comment for every forge job refused before anything was spent whose refusal had no comment of its
own: the reason's explanation from [reasons.md](reasons.md), word for word. Before this, a refusal at the model
selection (`auth-mixed-billing`, `model-selection-policy-changed` and others), `settings-overlay-invalid`, the
subscription admission and the prepare stage (`sha-gone`, the `.pi/` caps, the `skills-dir-*` refusals) posted nothing,
and a label job's requester waited for a job that would never come. Run records, job data, queue keys and the trigger
label are unchanged; no migration, backup path or older-state detector is needed. An older worker keeps refusing these
in silence, so upgrade every worker for the comments to appear. See [when another event starts a job](triggers.md#when-another-event-starts-a-job).

#### The Zero touch page settles nothing by itself (#1076)

Opening the console's Zero touch page, or the touched runs list, no longer writes to Valkey. Before, each view settled
the accounting an earlier write had left unfinished (an action whose touch was not recorded, a fix whose completion
was lost). Now the page says how many wait, and an operator settles them with **Preview settling** and **Confirm**. The
worker's daily sweep still records unfinished touches on a host that shares the logs folder. Run records, job data,
queue keys and the accounting keys are unchanged; no migration, backup path or older-state detector is needed. An older
console keeps settling on a view. After upgrading, open the Zero touch page once as an operator and settle anything it
says is waiting. See [Zero touch](zero-touch.md).

#### The Zero touch fix history keeps its retention (#1072)

| Stored state | What changes and how to move it |
|---|---|
| Valkey `zero-touch:fixes:meta:<id>` | A settle, a refusal and an Undo now keep the expiry the record was given when its change was staged, where each gave it a new retention. Records written before keep the expiry they have. Nothing moves, and no older-state detector applies. |
| Valkey `zero-touch:fixes:index` | Each new fix now also removes the entries older than the retention. The page no longer reads an entry past the retention, so a fix whose record expired is no longer counted as missing and the page stops saying "Fix history is incomplete" for it. Nothing moves: the entries already there are trimmed with the next fix. |
| Mixed versions | An older console reads the whole index, so it says the history is incomplete whenever a fix's record has expired and no newer console has recorded a fix since. A settle or an Undo on an older console still gives the record a new retention; a newer console leaves such a fix out once its change is older than the retention. Upgrade every console. |

See [Zero touch](zero-touch.md).

#### The Zero touch fix history records how a change ended (#1072)

| Stored state | What changes and how to move it |
|---|---|
| `<PI_LOGS_DIR>/zero-touch-outcomes/<fix id>.json` | New folder, written by the console: one small file per fix whose change ended while its accounting in Valkey was not yet written, holding only the outcome (`applied` or `refused`) and its time. The console removes it once Valkey answers, a settle removes it once it settles the fix, and the worker's sweep removes one older than the history's retention. Nothing to move or create; back it up with the rest of the logs folder ([backup](backup.md)). No older-state detector applies. |
| Fixes staged before the upgrade | They have no such file, so a settle judges them by their file's bytes, as before. |
| Mixed versions | An older console neither writes nor reads the folder, so a fix it settles is judged by its bytes. An older worker does not sweep the folder; the console and a settle still remove what they wrote. |

See [Zero touch](zero-touch.md#fix-a-recurring-cause).

#### Warnings before the turn and time limits (#1055)

A job is now told once, at 70% of its turn limit (`run.maxTurns`) and at 70% of its time limit (`run.maxMinutes`,
`PI_JOB_MAX_MINUTES`), to write its report and, if its flow pushes, to commit and push, as it already was at 70% of its
cost cap ([job limits](job-limits.md#warnings-before-the-limits)).

| Stored state | What changes and how to move it |
|---|---|
| Run records | A run's `tokens` gain `turnsWarned` (on every run that watched its turn limit) and `timeWarned` (on a run with a time limit), each 1 when the warning was queued, else 0, after `costWarned`. `v` stays 1. Nothing moves: older records have neither and show no row for them on the run page. |
| Jobs | Every job now gets the turn warning when it reaches 70% of its turn limit: the default 30 warns at the end of turn 21. A job with a time limit gets the time warning at 70% of it. Nothing to set. |
| Configuration | The worker writes `PI_JOB_MAX_MS` and `PI_JOB_LEFT_MS` into a job with a time limit and refuses both names anywhere else: a trigger's `run.secrets`, a secret bundle's `endpoints` or what its resolver returns, an overlay `mcp.json` server, and `PI_FORWARD_ENV` ([before you start](#before-you-start), step 9). |
| Mixed versions | An older job image ignores both variables and sends neither warning, and writes neither key; the time limit still stops the job. An older worker sends no time limit, so a newer image sends the turn warning only, and drops both keys from the record. Upgrade the job image and the worker in one window ([the order](#the-order)). |

See [reasons.md](reasons.md#max-minutes) and [runner-policy](reasons.md#runner-policy) for the stops themselves.

#### A provider's refusal stop is not retried (#950)

A job image from this release exits 2 as `provider-stop-refusal` when the AI provider ends the reply with an explicit
refusal (Anthropic's `refusal` stop reason, read from pi-ai or from the Claude subscription adapter). Before, the run
exited 1 and the queue ran the whole paid job again. The worker gives the stop its own comment, a page through
`PI_ON_FAILURE` and a reason in the run record; a polled label job's ended receipt reads
`end=stopped reason=provider-stop-refusal`.

| Stored state | What changes and how to move it |
|---|---|
| Run records | A new reason, `provider-stop-refusal`, additive. `v` stays 1 and an older reader shows the token as it is. Nothing moves, and no older-state detector applies. |
| Mixed versions | A job image older than this release still exits 1 on a refusal, which the queue retries as before: upgrade the image for the stop to take effect. A worker older than this release reads the new exit line as `runner-policy`, which is not retried either, with that reason's comment. Upgrade both in one window ([the order](#the-order)). |

See [reasons.md](reasons.md#provider-stop-refusal).

#### The worker sweeps the held-jobs index (#1075)

Workers now remove the stale entries of the held-jobs index (`wait:held`, the jobs held on `run.waitFor`) on their
retention sweep, every `PI_SWEEP_INTERVAL_HOURS` (not at boot, and not at all at `0`). An entry is stale when its job's
hold record is gone or has no start time; before, only the `/dispatch` panel and `/dispatch status` removed one, so a
deployment run from the tools and the web console grew the index until `dispatch_waits` said its list was not
`complete`. The panel and `/dispatch status` now remove through the same one step as the sweep. The key, its members
and the hold records are unchanged; no migration, backup path or older-state detector is needed. The index is shared,
so one upgraded worker sweeps it for the whole fleet. An older panel or `/dispatch status` still prunes as before. See
[watching and cancelling](wait-for.md#watching-and-cancelling).

#### A receipt for every write in the audit log (#1072)

Every write that lands now appends a `write-applied` row to the console audit log after its `ok` row, on the same
ticket, for a person and the `/dispatch` panel as for an agent, whose writes had one already. The audit page reads a
write that has neither that receipt nor a `failed` row after it as **outcome unknown**: whatever made it stopped during
the write. It judges a write that way only from the first receipt of its own role on, so the rows written before this
release read as they did.

| Stored state | What changes and how to move it |
|---|---|
| `PI_LOGS_DIR/console-audit/` | One more row for each write a person or the panel makes: an existing action, `write-applied`, with no new field or outcome. The chain and its verification are unchanged; nothing moves, and no older-state detector applies. |
| Mixed versions | An older console's audit page shows a person's receipt as one more `ok` row, and its Agent writes today still counts agents' receipts alone. A pi session that still runs an older admin extension writes the panel's writes without a receipt: once a panel receipt has been written, its writes read **outcome unknown** on the audit page. Reload pi on every host that shares the logs folder after upgrading. |

See [the audit log](console.md#the-audit-log).

### 5.4.2

#### Completed label-job receipts (#920)

Workers now post a fixed scheduling-only receipt after BullMQ confirms an original GitHub polling label job
completed with exit 0, even with no artifacts. Upgrade the worker to 5.4.2 to produce these comments. Existing comments,
run records, job data and queue keys are unchanged; no migration, backup path or older-state detector is needed.
Older jobs without a receipt remain unknown and are not automatically backfilled. Consumers must continue to
require independent task verification and existing authority. See [GitHub completion receipts](github.md#completion-receipts-for-polled-label-jobs).

#### Append-file source hashes (#954)

| Stored state | What changes and how to move it |
|---|---|
| Run record `loaded.promptAdditions` | Optional `{overlay, repository}` source hashes, each lowercase SHA-256 or null, on full and compact reports. Minimal and older reports may omit it; omission means unknown. No record version, migration or older-state detector is needed because absence remains valid. Upgrade the image, worker and console to produce, validate and show it. Existing records remain readable. |
| Overlay and doctor | No new store, setting, key or backup path. Loader reloads retain their initial append text; restart the session to pick up a later staged edit. Doctor's append-file check uses its existing record and publication rules. Hashes identify loaded source text, not the complete provider prompt. |

See [the global overlay](global-pi-overlay.md#what-a-run-loaded-and-where-to-read-it) and
[the Loaded card](console.md#what-a-run-loaded).

#### Local close-actor grants (#951)

| Stored state | What changes and how to move it |
|---|---|
| Trigger `on.closeActors`, trigger version 10 | Optional exact actor grant for GitHub local close commands. Upgrade every worker, receiver and console to 5.4.2 before adding it. Older readers hold version 10 instead of silently dropping the grant. Configurations without it retain their existing minimum version. Changing or removing it invalidates pending local-event work through the existing complete-definition digest. |
| Local-event state and queued jobs | No shape, key, TTL, receipt or job-data version changes. No migration or older-state detector is needed: a listener without a grant remains a supported permission-based policy, not obsolete state. Before rollback, remove the grant with an upgraded writer and settle its pending work; restore a backup only if losing later edits is intended. |

See [local event commands](triggers.md#a-forge-event-running-a-local-command). A grant admits the named actor
only to its configured local close command; ordinary forge close jobs keep their existing permission gate.

#### Explicit auxiliary model routes (#949)

| Stored state | What changes and how to move it |
|---|---|
| Trigger `run.auxiliaryModels`, trigger version 9 | Optional, hand-authored finite model grant requiring explicit `models` and positive `maxCostUsd`. Move all workers, receivers and consoles to 5.4.2 first, then author the grant. Older readers hold version 9 instead of silently dropping it. Files without the field retain their existing version. |
| Queue job `auxiliaryModels`, job-data version 11 | Every supported producer and rerun preserves the grant. An old worker holds the new version; a new worker refuses a producer that dropped an authored grant. Existing jobs without it keep their behavior. No migration or older-state detector is needed: absence is still a current supported policy, not an obsolete representation. |
| Container inputs and accounting | Existing `PI_ALLOWED_MODELS`, subscription snapshots and cost guards carry the selected root plus auxiliary routes. No new image wire contract, ledger, backup path or provider credential store is introduced. Images still need the ordinary model-policy, cost-cap and subscription-auth capabilities for the routes requested. |

#### Claude adapter 0.3.11 and Opus quota admission (#948)

Upgrade the worker and job image together to 5.4.2 before selecting `pi-anthropic-oauth@0.3.11`. Stage the exact
package, then update the connection’s adapter, active staged root and digest and authenticate it as described
in [subscription authentication](subscription-auth.md#claude-community-compatibility). Old workers and images
refuse the new adapter identifier. The existing 0.3.6 and secondary profiles retain their approved receipt
revisions; no credential-store or run-record shape changes, state rewrite or older-state detector is needed.

The reviewed modern Fable weekly limit no longer blocks exact `anthropic/claude-opus-5-5`; older workers
remain conservative until upgraded. Existing opaque quota IDs and fields stay unchanged. Refresh usage with
`pi-dispatch auth usage claude-main` to retain the provider's fractional-second reset timestamps, formerly
shown as unknown. No quota deletion, store migration or older-state detector is needed: missing resets and
unknown scopes remain valid states, while ordinary fresh observations replace the affected reset values.

### 5.4.1

#### File secrets (#919)

Upgrade the job image, every worker and receiver, the console and every `/dispatch` to 5.4.1 before adding
`run.secretFiles` or a bundle binding's `files` selection. Follow [the order](#the-order); derived images must
advertise `secretFiles` too. Environment-only triggers keep their existing behavior and minimum store versions.

The triggers file requires version **8** when a trigger carries `run.secretFiles` or any `secretBundles` binding
carries `files`; the writer stamps it from the content. Queued jobs carrying direct file references require
`dataVersion: 9`. Older readers refuse the newer file or defer the newer job, rather than interpreting its grant
without file delivery. A new worker catches a stale producer that dropped an authored `run.secretFiles` as
`trigger-skew`; rerun that delivery after upgrading the producer. File-only grants route through their explicit
profile or `default`, so profiles must be available on the selected hosts.

Run records gain optional `secretFiles`, containing only names resolved for file delivery. The field can remain
when a later gate refuses or startup fails; it does not prove the container started or read a file. Old records
remain readable and no run-history rewrite is needed. Upgrade all readers first: an older reader may omit or pass
through unknown metadata, while this release projects file names to counts for models. The names are not evidence that an old
run lacking the field received files. No older-state warning is added for this optional field: its absence and
lower minimum file/job versions are still valid output of this release, so neither identifies an older writer.

Keep `PI_JOBS_DIR` disjoint from every local job folder, skill source and global overlay, in both directions.
This release refuses an overlapping source even on jobs without a file grant, since it could expose another
attempt's credentials. Move the jobs directory or narrow the source; symlink and directory aliases count too.

Active jobs stage credentials in sibling `job-*.secret-files` roots under the jobs directory, with `secrets` and
host-only `owner.json` children. These are temporary secret material, excluded from backups, checkpoints and
retained workspaces. Stop running jobs and let the upgraded worker clean them before rollback. The new boot sweep
uses owner identity and successful venue reaping; it preserves live or unknown owners and reports them. An older
worker does not know this staging shape, so inspect and remove any leftover root only after its owning worker and
container have stopped. Removing a retained workspace alone does not remove a sibling staging root.

Before rollback, remove file grants from the triggers file and let a current writer recompute its version;
drain or cancel queued version-9 jobs, because an older worker will defer them. Do not lower a version while
leaving file fields in place. Restore an older triggers backup only if losing later edits is intended. See
[secrets](secrets.md#file-secrets-a-key-file-with-a-path-in-the-environment) and [backup](backup.md).

#### Queue consumer health and retention (#924)

Restart workers after upgrading. New workers add version-1 `consumers` observations to their expiring host
registry row; doctor, status and the console must also be upgraded to show them. Older workers remain readable
but report unknown consumer health. An exact 5.3.3 or 5.4.0 row without observations produces a `state.older` warning;
it retires when the upgraded worker publishes or the old row expires. A retained observation from another
process generation is ignored. Older readers ignore the new field. No queue, job or run-record migration is needed.

Session and fork-source sweeps may leave `.retired-<pid>-<epoch-ms>-<sequence>` directories while deletion is
in progress or after interruption. These names mean deletion was committed; they are not recoverable sessions
and should not be restored under live keys. New workers retry removal. A rollback leaves these reserved names
untouched, so they may need removal by their exact paths after the worker stops. Sandbox `.reap-*` behavior and
pin restoration remain compatible. See [consumer health](multi-host.md#queue-consumer-health) and [backup.md](backup.md).

#### Dropped requests answered on the forge (#932)

Queued job data gains `duplicateOf` and `windowEndsAt`, at version 10, on a new kind of queued job: a notice that the
ten-minute window dropped a request against a job that had already ended. The receiver and the poller add it; the
worker answers it with one comment and a run record whose reason is `duplicate-request`, and never runs it. A worker
older than 5.4.1 holds a notice as `newer-release` instead of reading it as a forge job, so move the workers
first ([the order](#the-order)): a receiver upgraded first leaves its notices waiting until they are. No existing job,
record or key changes shape, and nothing older is detected. The read of the window's owner also asks BullMQ's failed
set and the key's remaining time, both read from the pinned BullMQ 5.80.4; the pin is unchanged.

#### Forge job artifacts (#920)

`PI_ARTIFACTS_DIR` (default `~/.pi-dispatch/artifacts`) is a new store: one folder per run holding what a forge job
left in `/artifacts`, with a version 1 `manifest.json`, kept for `PI_ARTIFACTS_RETENTION_DAYS` (default 14). The run
record gains an optional `artifacts: { kept, bytes, dropped }`, numbers and reason tokens only, which an older reader
ignores; its `v` stays 1. No existing file, record or key changes, and nothing older is detected. The job image gains
`/opt/pi-dispatch/ARTIFACTS_PROTOCOL.md`; rebuild derived images so their agents are told about the folder (a job on
an older image still gets it). To keep the old behaviour, set `PI_ARTIFACTS_MAX_FILES=0`. See [artifacts](artifacts.md).

### 5.4.0

#### Random model selection (#922)

Random pools require `triggers.json` version 6 and queued job-data version 7 (`modelSelection` and producer-owned `modelSelectionGeneration`). Upgrade every worker, receiver and console to 5.4.0 before enabling them; older readers hold newer work. Existing fixed/fallback configurations retain their previous minimum version.

Back up the new `dispatch:model-selection:v1:*` state with its BullMQ jobs. Active choices have no expiry; terminal choices use the existing finished model-state retention, and Retry preserves them. Do not delete a choice to force another draw: create a fresh run after checking the original. Saved parked sessions gain a bounded version-1 `model-selection` sidecar coupled to their exact transcript. Preserve it with the session and approval stores. Missing or mismatched binding refuses a random continuation.

Random checkpoints add a separate `cp-N/model-selection.json` annotation bound to the unchanged manifest bytes. Preserve it with the snapshot; random recovery refuses if the annotation is missing, and holds a newer version. No older version of these new stores exists to detect or migrate. The optional `resetAt` field on defer records preserves known availability separately from polling; older records omit it and newer readers report an unknown reset. This additive display field needs no state cleanup. Optional run-record selection facts are additive; historical records without them remain valid and do not need cleanup. A rollback must restore the corresponding queue/config/session backup or remove random policies only after their jobs and continuations are settled. Legacy failover state, subscription observations and approval request formats are unchanged. See [random pools](triggers.md#choosing-randomly-from-a-reviewed-pool) and [backup.md](backup.md).

#### Private endpoints (#918)

`private-endpoints.json` (`PI_PRIVATE_ENDPOINTS_FILE`) is a new store, version 1, which an older release never reads.
`egress-private/` holds what `egress render` and `init` write from it and from the package; `egress-grants/` holds
one grant per running job, written and removed by the worker, and is not backed up. `triggers.json` gains optional
`run.privateEndpoints` at version 7, and a job carrying it is stamped job data version 8; an older service refuses
the file or holds the job, and no existing file or job is migrated. The run record gains
`privateEndpoints: { ids, basis }` on a granted job's record only, which an older reader ignores. The fleet's
endpoint leases gain keys for a private endpoint's `slots`, hashed from `private:<id>`, under the model endpoints'
key family. The steps are [above](#540-private-endpoints).

### 5.3.3

#### Event-driven local commands (#911)

Event-local commands add `triggers.json` version 5 and queued job data version 6. The new trigger fields are
`on.forge`, `on.id`, `on.debounceSeconds`, `on.reviewAuthors` and `run.worker`; local queued jobs carry `worker`
and event-local jobs carry `localEvent`. Existing configurations keep their previous minimum version. Upgrade
all workers, receivers and operator consoles to 5.3.3 before enabling these fields; old workers defer newer jobs.

Valkey gains `local:event:*`: durable current/next command intents and delivery receipts. Keep this state and
BullMQ together when backing up or restoring. Do not remove active intent state to force a retry: first establish
that its container is gone. An active intent whose queue job disappeared remains blocked and is reported as
`local_event_queue_job_missing`; inspect the named worker and its runtime before restoring a consistent backup.
There is no older form of this new state to migrate or detect. Existing run records remain readable and unchanged;
new event-local records add `localEvent: { id, forge, type, digest }`. Records without it are ordinary older runs,
not stale state requiring cleanup. Local command queue retention stays unchanged; receipts outlive it so a late
redelivery cannot recreate a finished command. See [event-local triggers](triggers.md) and [backup.md](backup.md).

#### Trigger merge permission (#908)

`triggers.json` gains optional `run.mayMerge` at version 4, and enabled queued jobs carry `mayMerge` and
`mayMergePolicy` at data version 5. Older services refuse or defer these versions. The input selector and new
refusal reasons are described [above](#533-trigger-merge-permission); no existing file or job is migrated.

### 5.3.0

| Store | What changed, and what an older release does with it | Guide |
|---|---|---|
| `.env` | `GITHUB_INGEST` says which transport carries GitHub (#879): `poll` makes `pi-dispatch-receiver serve` mount no GitHub route and need no `WEBHOOK_SECRET`, `webhook` makes `poll` refuse to start, and `pi-dispatch setup github --no-webhook` writes `poll` (a later run with a webhook turns it into `both`). A receiver older than this release ignores the line and decides as before, so under `poll` its `serve` still refuses to start without `WEBHOOK_SECRET` wherever your triggers name github or `GITHUB_AUTH_SOURCE` is set: move the receiver with the workers. An existing `.env` keeps what it says and boots as before; where only a `GITHUB_AUTH_SOURCE=gh` line makes `serve` serve GitHub, `pi-dispatch doctor` says so and that the line may go. A new scaffold carries that line commented out, so a new deployment's receiver serves GitHub only once a GitHub rule exists when it starts: its first GitHub trigger, added while it runs, takes webhooks after a restart, and the receiver logs `github_rules_unserved` until then | [polling.md](polling.md) |
| `console-login-codes/` | `pi-dispatch-console link` and `/dispatch console --link` make a sign-in code to type beside the link (#882), filed under a slow salted hash with the salt in `.short-code-salt`. A console of an older release has no field to type it in and refuses its shape, so restart the console after the upgrade before you use a code. The link beside it works with either | [console.md](console.md#sign-in-without-pasting-the-token) |
| `console-devices/` | A link or a code from the host remembers the browser it signs in, and at 32 remembered browsers for one token the one used least recently is ended as `removed` to make room (#882). The record shape is unchanged; an older console reads every record as before | [console.md](console.md#remembered-browsers) |
| `sandbox-gateways.json` | Where it enrolls a `consoleOrigin`, every command now prints that origin, links and codes included (#882); before, they printed the listen address, which the console refused at sign-in unless the two were the same. Without enrollment they print `http://pi-dispatch.localhost:<port>/`, so a browser remembered at `localhost` or `127.0.0.1` signs in once more there | [sandbox-gateway.md](sandbox-gateway.md) |
| `triggers.json` and queued jobs | Three `run` fields bound a trigger's jobs (#888): `idleTimeoutMinutes`, `stallTimeoutMinutes` and `maxMinutes`. A file that uses one is stamped version 3, and a job that carries one version 4, so a host of an older release refuses such a file and leaves such a job waiting rather than run it under its own fixed 30 minutes. Move every host before you add one. Jobs stop being killed at 30 minutes: a job runs until it is idle (15 minutes by default), stalled (4 hours without a step by the AI) or at a ceiling you set (`PI_JOB_MAX_MINUTES`). A job image built before this release keeps the 30-minute limit, and so does a derived image until it is rebuilt on the new base | [job-limits.md](job-limits.md) |
| run records | A record of a job that took a slot carries `limits` (#888): what bounded it, and why when that was the 30-minute fallback. Its reasons gain `idle`, `stalled` and `max-minutes`; the 30-minute limit that was `worker-abort` is `max-minutes` now. An older console shows the reason as an unknown token and ignores the field | [job-limits.md](job-limits.md#what-the-run-record-says) |

### 5.2.1

| Store | What changed, and what an older release does with it | Guide |
|---|---|---|
| `triggers.json`, secret bundles, the overlay `mcp.json` and `PI_FORWARD_ENV` | The worker now writes `PI_JOB_SIZE_CPUS` and `PI_JOB_SIZE_MEMORY_MIB` into every job (#865), so both names are reserved: a `run.secrets` key or a bundle's `endpoints` key with either name is refused when the file loads, and `PI_FORWARD_ENV` naming either stops the worker at boot. A project secret bundle whose resolver returns a variable of either name is refused when each job of that project is picked up (`secret-name-reserved`, before anything is spent; the worker log names the variable, and `pi-dispatch doctor --secrets`, which resolves the bundles, fails its bundle line), so every job of the project refuses until it is renamed in the secrets manager. An overlay `mcp.json` server that references either name is refused for the jobs that name it (`mcp-secret-reserved`). Rename such a variable before you upgrade. An older worker sets neither name and passes such a value through | [sizing.md](sizing.md#how-many-cpus-a-jobs-tools-see) |
| `doctor:loads:<name>` in Valkey | Each flow row carries `basis`, a short digest of the trigger fields doctor judged its answer from (#869), and the trigger page and a fresh sandbox answer from a row only where it matches the triggers file they read. The record stays `"v": 1`. An older console drops the field and reads every row as before. A row an older doctor wrote has none and is read as before too, and a host keeps writing such rows until it runs this release | [console.md](console.md#what-a-triggers-jobs-get) |

### 5.2.0

| Store | What changed, and what an older release does with it | Guide |
|---|---|---|
| `pause-windows.json` | A key written twice is refused (#846): the worker does not start on such a file, a live reload keeps the last good windows, and doctor fails on it. The console and the panel have refused to write one since 5.0.0, so only a hand edit makes one. An older worker reads such a file as `JSON.parse` does and keeps the last value | [pause-windows.md](pause-windows.md#the-files-version) |

### 5.1.0

| Store | What changed, and what an older release does with it | Guide |
|---|---|---|
| `console-devices/`, beside the console tokens file | New: one owner-only file for each remembered browser (#849). Nothing is written until someone chooses to remember a device. An older console ignores the folder, so a browser remembered on the new release signs in again after going back. | [console.md](console.md#remembered-browsers) |

### 5.0.0

| Store | What changed, and what an older release does with it | Guide |
|---|---|---|
| Settings file (`PI_SETTINGS_FILE`) | Every writer keeps a key it does not know. An optional top-level `version`, written only when a key needs it (none does yet). A `version` you added by hand is now read. A 4.x `/dispatch` drops every key it does not know when it writes, and a 4.x worker ignores `version` | [backup.md](backup.md#a-key-or-a-file-from-a-newer-release) |
| `pause-windows.json` | An optional `version`, as above. The writer keeps top-level keys it does not own. A 4.x writer drops them and `version`; a 4.x worker reads a newer file and drops what it does not know | [pause-windows.md](pause-windows.md#the-files-version) |
| `triggers.json` | An optional `version`, as above. A trigger with `run.excludeExtensions` or `run.excludeExtensionTools` makes the file version 2, which a writer stamps. A cron `on.id` longer than 176 characters is refused. A 4.x writer (the panel, and the worker's one-shot disarm) writes `triggers` alone, dropping `version` and every other top-level block, `secretBundles` among them; 5.0.0 refuses a file that holds either key after that. A 4.x worker or receiver reads a newer file and drops what it does not know, so it runs those triggers' jobs wider than the file says | [triggers.md](triggers.md#the-files-version), [what a fleet needs](#what-a-fleet-needs-before-a-trigger-leaves-something-out) |
| Queued jobs and the sandbox manifest | An optional version. A canary from the Updates page queues job data version 2 (issue #796), which a 4.x worker would run as the trigger's ordinary job, without the candidate package: every worker on 5.0.0 before anyone runs one. A job of a trigger with either key above is job data version 3. A worker defers a job or a file a newer release wrote as `newer-release`; a 4.x worker runs a job by the fields it knows | [console.md](console.md#updates), [sandbox.md](sandbox.md), [what a fleet needs](#what-a-fleet-needs-before-a-trigger-leaves-something-out) |
| Follow-up jobs (`/outbox`) | A follow-up job now inherits its parent's `"packages": false`, so a follow-up job of such a trigger loses the staged packages it used to load: their extensions, tools, skills and prompts. Its flow is its repository's, as every follow-up job's is, so it still starts. A 4.x worker builds the follow-up without the key, as it always did | [exclude-tools.md](exclude-tools.md) |
| The job image's capabilities | The `loadExclusions` capability. A job with `run.excludeTools` whose scope has a role map needs it too | [what a fleet needs](#what-a-fleet-needs-before-a-trigger-leaves-something-out) |
| Run records (`PI_LOGS_DIR`) | Written to a temporary file and renamed into place, with `"v": 1`. A record that reserved in the deployment's dollar windows says which ones (`dollars.reservedIn`: dates and a hash of the Valkey's address, never the address). Doctor's `dollars.window-reset` counts only such records, so it sees nothing of the runs before 5.0.0. Each queue job's record says when its job was queued (`jobCreatedAt`), and the Zero touch view counts a touch against a run only from then on; a record without it sets no such start. A 4.x reader ignores fields it does not know, and its sweep leaves a crash leftover `<job id>.json.<pid>.<12 hex>.tmp`, which is harmless | [backup.md](backup.md#stop-copy-start), [costs.md](costs.md#when-a-counter-resets) |
| The web console | New: `console-tokens.json`, `console-login-codes/` and `<PI_LOGS_DIR>/console-audit/`. A token of a role a console does not know is kept and signs in nowhere. An audit row with an action or outcome a console does not know reads as unknown, not as damage. `PI_CONSOLE_AUDIT_RETENTION_DAYS` keeps the audit for its own number of days. 4.x has no console and leaves these files alone | [console.md](console.md#managing-tokens), [console.md](console.md#the-audit-log) |
| Durable runs, steering, approvals, live transcripts, watch, zero-touch, Updates, the sandbox gateway, model failover | New Valkey keys and new files, listed in [backup.md](backup.md#what-the-valkey-volume-holds). A 4.x worker knows none of them, so a run held for an approval or waiting for its recovery is not continued | [durable-runs.md](durable-runs.md#across-versions) |
| Workspace checkpoints | The boot sweep keeps the job folder of a checkpoint pointer of any version. A recovery whose checkpoint a newer release wrote waits for an upgraded worker instead of being refused | [durable-runs.md](durable-runs.md#across-versions) |
| Run mirror (`runs:*`) | `PI_RUN_MIRROR_MAX_RUNS` (5000 by default, 1000 to 20000) caps it; the lowest setting in a fleet wins. A 4.x worker trims at 5000 | [multi-host.md](multi-host.md#what-the-panel-and-doctor-show-you) |
| Valkey image | Pinned to `valkey/valkey:8.1`. Doctor's `state.older` names each of these still on `valkey/valkey:8`: a compose file's `valkey` service, a Quadlet, and a container this deployment's `up` started and still runs. `up`'s summary names that container too | [Valkey and BullMQ](#valkey-and-bullmq) |
| Cron run ids | One reader for `repeat:<id>:<time>` and `manual:<id>:<time>` everywhere. A run record's cron id is read whatever its length, and the console and `/dispatch` name a schedule whose id is 177 to 200 characters long, which an earlier release made and showed with no id, so you can find and remove it. An id no release makes (a time with a leading 0, a `:` in the id) no longer counts as a cron run | [triggers.md](triggers.md#trigger-types-what-fires-each-one-and-what-it-runs) |
| Model ids | A model id defined in the overlay can be the deployment's default only in the shape a trigger's `run.model` takes (issue #673). Outside it `PI_MODEL` stops the worker at boot, and a settings file holding one refuses every job | [global-pi-overlay.md](global-pi-overlay.md#custom-providers) |
| The job image's pi | From 4.3.1's pi 1.2.0 to 1.5.0 (issues #693 and #796). 129 catalog models are gone and 192 are new, and a trigger whose `watch.decide` names a removed one refuses the triggers file. Each session key starts cold once, as after every pi change | [job-image.md](job-image.md#pi-150-upgrade-issue-796), [sessions.md](sessions.md#when-it-silently-doesnt-resume) |
| Console tokens | A token may carry the `agent` role (issue #766) | [console.md](console.md#managing-tokens) |
| The `@edgehero/pi-dispatch/defer-reasons` subpath | `dueOfScore`, `isSchedulerNext` and `DELAYED_SCORE_SHIFT` now live in `@edgehero/pi-dispatch/bullmq-internals` and are exported from both, so an import keeps working | |

### Earlier releases

| Release | Store | What changed | Guide |
|---|---|---|---|
| 4.3.0 | `triggers.json`, the session store (`PI_SESSIONS_DIR`) | Parked runs (issue #625): a trigger's `run.awaitInput`, and a `parked` mark in a session key's folder while its last run waits for an answer. A 4.2 worker drops `awaitInput` and runs the job without the tool that asks, and never reads or clears a `parked` mark; a 4.3 worker refuses a job a 4.2 receiver queued without the field (`trigger-skew`), and a 4.2 receiver does not route a reply that lacks the comment trigger's phrase | [sessions.md](sessions.md#parked-jobs-the-agent-asks-then-waits) |
| 4.0.0 | `scoped-limits.json`, run records | Job sizes per project need version 3 (issue #596), and each record keeps the run's memory and CPU use. A 3.x worker refuses a version 3 file at start, and one already running keeps its last good file | [sizing.md](sizing.md#2-set-a-size-per-project), [scoped-limits.md](scoped-limits.md#job-sizes-version-3) |
| 3.1.0 | `triggers.json`, `PI_PROVIDER`, `PI_ALLOWED_MODELS`, scoped limits, `subscriptions.json`, the overlay `models.json` | pi 1.0.3 (issue #587): the provider `azure-openai-responses` is now `azure`. A job on the old id is refused before it spends | [triggers.md](triggers.md#choosing-the-model-and-the-turn-limit) |
| 3.0.0 | `scoped-limits.json`, `pause-windows.json`, `projects.json` | Forge-qualified scopes and counters keyed by their row (issue #498), and projects (issue #499). A qualified row needs version 2, which a 2.x worker refuses; a 2.x worker reads a qualified pause window as a name no job has | [scoped-limits.md](scoped-limits.md#the-limit-schema), [multi-host.md](multi-host.md#two-bounds-that-used-to-multiply), [projects.md](projects.md) |
| 3.0.0 | Settings file, `scoped-limits.json`, Valkey `budget:usd:*` | Dollar caps and windows (issue #501). A settings file with a key written twice is refused, and so is a misspelled dollar key | [costs.md](costs.md#dollar-caps), [backup.md](backup.md#an-overlay-that-does-not-load-stops-every-job) |
| 3.0.0 | The overlay's `models.json` and `extensions/` | Models are checked before a job spends, a `models.json` link is refused and `PI_GLOBAL_PI_DIR` must be absolute (issue #502). Loose files in `extensions/` load, and some package layouts there now load nothing (issue #544) | [global-pi-overlay.md](global-pi-overlay.md#custom-providers) |
| 3.0.0 | `model-endpoints.json`, the egress rules | Declared model servers; the proxy mounts `model-endpoints.conf` (issue #503) | [egress.md](egress.md#upgrading-a-deployment-from-before-503) |
| 2.0.0 | Run history, settings file | The defaults moved from the OS temp directory to `~/.pi-dispatch` (issue #290). Doctor names records still at the old place | [backup.md](backup.md#upgrading-from-a-version-that-kept-state-in-the-os-temp-directory) |
| 2.0.0 | Jobs and kept workspaces | One temp root per account, `<OS temp dir>/pi-dispatch-<uid>` (issue #464). Workspaces kept under the old shared path are no longer opened or swept, and doctor names them | [sandbox.md](sandbox.md#read-this-before-you-leave-it-on) |
| 2.0.0 | Valkey, `.env` | A password per deployment, `VALKEY_PASSWORD` (issue #468) | [podman.md](podman.md#setup), [secrets.md](secrets.md) |
| 2.0.0 | `egress-proxy.conf` copies | Doctor names a copy that differs from the package's, and `up` refreshes it (issue #484) | [egress.md](egress.md#lines-about-leftovers) |
| 2.0.0 | Podman units | The rootless network keeper (issue #458) | [podman.md](podman.md#setup) |

## Rolling back

1. **Pause and wait** for the running jobs, as for an upgrade. Let durable runs finish, and answer or cancel parked runs
   and pending approvals: a release from before a feature does not continue it.
2. **Install the older exact version** of every package, and its job image, on every host, and restart every service.
3. **Fix what the older release refuses.** Its doctor names most of it. The known cases:
   - `scoped-limits.json` with a size (version 3) is refused before 4.0.0, and one with qualified or dollar rows
     (version 2) before 3.0.0;
   - a triggers file with `replicas` on a trigger that is not GitHub is refused before 1.1.0, and only a hand edit
     removes the field ([replicas.md](replicas.md#upgrading-and-rolling-back));
   - a `version` above what the older release reads, in the settings file, `pause-windows.json` or `triggers.json`, makes
     a 5.0.0 or later worker refuse `triggers.json` or `pause-windows.json` at its start, and defer jobs after a live edit or on a newer settings file; a 4.x worker ignores it and drops what it does not know. A release writes one into
     `triggers.json` only for what its [version list](triggers.md#the-files-version) names, `run.excludeExtensions` and
     `run.excludeExtensionTools` among it, 5.7.3 writes version 2
     into the settings file for `maxTurns: "none"`, and no release writes one into `pause-windows.json` yet. So take both keys off every trigger before you go back to 4.x, which runs those triggers' jobs with what the keys
     took away;
   - projects.json of version 3 or 4 (a project with `"followUps": false` or a `council`) is refused before 5.7.0, and one of
     version 2 (a `roadmap`) before 5.6.0: take the field out and set the version back ([5.7.0](#570-tasks-and-a-page-per-task-follow-ups-that-start-paid-jobs-new-task-and-a-projects-council));
   - a triggers file of version 23 (a trigger with `run.repositoryLock`) is refused before 5.8.0: drain its jobs, put back
     the file from before the field and check it on every host before the readers go back
     ([5.8.0](#one-lock-chosen-by-repository-1394));
   - a triggers file of version 24 is refused before 5.9.0: take each of these out. 4 or 5 rounds a task
     ([rounds](#a-task-gets-rounds-and-then-asks-once-how-it-should-end-1568)), a lock with `whilePaused` ([locks](#a-sandbox-that-waits-for-its-answer-1567)),
     the gate `protected-change` ([the gate](#a-change-to-a-protected-file-approved-in-the-console-1571)), `run.requires`
     ([labels](#machine-labels-and-a-job-placed-by-its-venue-1321)), `run.memory` and `run.cpus` ([its size](#a-triggers-own-job-size-1610)), `run.egress`
     ([lists](#allow-and-block-lists-and-refused-hosts-1416)), a source with `health` and `run.healthRepair` ([health targets](#health-targets-1316)),
     `run.knowledge`, `run.proposeNotes`, a resident's `proposeNotes` and an answer's `sources`, `adopted`, `reviewAfterDays` and `folder`
     ([what a project knows](#what-a-project-knows-1317)), and `run.proposeViews` ([views](#a-projects-own-views-1328));
   - a triggers file of version 25 is refused before 5.9.0 too: take out `mergeFloor`, `classes`, `together` and a mode for each class from every merge
     grant, each `after_merge` automation, and `run.followUp` where `run.resume` is not set
     ([merging and main](#merge-classes-main-after-a-merge-and-changes-in-several-repositories-1315-1581-1319-1569));
   - a triggers file of version 26 is refused before 5.9.0 as well: take out each `run.onlyWhenOff`, whose schedule then runs every day, and a dispatcher's `starts`,
     `proposes` and `wake.sameFields` ([the week and what a dispatcher starts](#the-week-a-push-for-a-person-pages-of-your-own-and-what-a-dispatcher-starts-1572-1326-1329-1626-1268));
   - projects.json of version 8 (a project with parts) is refused before 5.9.0: take each `progress` out. The parts' history stays in Valkey and goes by itself
     ([its rows](#what-works-in-a-project-week-by-week-1668));
   - projects.json of version 6 or 7 is refused before 5.9.0: take `optOut` and `taskKinds` out of each project and set it back to version 5, or lower;
   - projects.json of version 5 is refused before 5.9.0: press **Back to shadow** where a council decides
     ([the council's notes](#a-council-that-decides-1241)), clear every goal and switch `into-now`, `out-of-now` and `drop` off
     ([a goal](#a-goal-with-a-day-and-two-more-things-a-roadmap-may-do-alone-1363)), and take out each project's `egress`
     ([lists](#allow-and-block-lists-and-refused-hosts-1416)). Then set it back to version 4;
   - a triggers file of version 27, 28 or 29 is refused before 5.9.1: give each automation and review that names a shared pool one model or a pool of its own
     (27), take out each `run.onlyLogins` (28), and each `modelAgents` and each `agents` of a pool (29);
   - projects.json of version 9 is refused before 5.9.1: take each `onlyLogins` out;
   - whoever takes such a field out by hand also lowers `version` to what the rest of the file needs. A plain file that still says 24, or 5, is refused all the
     same. The console lowers it itself;
   - a console token of a role the older console does not know is kept and signs in nowhere (5.0.0 and later).
   Fix those by hand, or restore the copy you took before the upgrade. Restoring `triggers.json` re-arms the one-shots
   that fired since: keep the newer `on.disarmed` marks ([backup.md](backup.md#restoring)).
4. **What stays harmless.** An older release ignores the run record fields it does not know. A 4.x worker leaves crash
   leftovers `<job id>.json.<pid>.<12 hex>.tmp` in the logs folder: delete them by hand. Every earlier release leaves
   `console-audit/` alone: a 4.x worker's sweep reads only the top of the logs folder
   ([console.md](console.md#the-audit-log)).
5. **Valkey stays on `valkey/valkey:8.1`** unless you recreate it. A 4.x `up` and compose file name `valkey/valkey:8`,
   which pulled the same 8.1 image on 2026-11-03, and 8.0.2 loaded an 8.1.11 volume when measured. Move it back
   across any other minor only with a copy of its volume from before the upgrade.
6. **Resume** with `pi-dispatch resume` once the older release's `pi-dispatch doctor` is clean on every host. The pause
   from step 1 is kept in Valkey, so it outlives every restart, and no worker takes a job until you resume.

## Notes kept in each guide

- [answer-rules.md](answer-rules.md#a-key-of-the-rules-own): every worker, receiver and console before a rule declares
  a key.
- [artifacts.md](artifacts.md#upgrading): the new store, the record's optional field, and the image's instruction file.
- [backup.md](backup.md#a-key-or-a-file-from-a-newer-release): keys and files a newer release wrote, the `version` you
  may have added by hand, and [state from before #290](backup.md#upgrading-from-a-version-that-kept-state-in-the-os-temp-directory).
- [costs.md](costs.md#a-call-that-reports-no-usage): the image before the worker, and
  [when a counter resets](costs.md#when-a-counter-resets).
- [egress.md](egress.md): turning the proxy on, [the #503 rules](egress.md#upgrading-a-deployment-from-before-503) and
  [a copy older than the package's](egress.md#lines-about-leftovers).
- [global-pi-overlay.md](global-pi-overlay.md#custom-providers): models the worker can see, links refused, model ids,
  and the [extensions layout](global-pi-overlay.md#extensions-the-sharp-edge--staged-and-loaded-by-default).
- [job-image.md](job-image.md#pi-150-upgrade-issue-796): pi 1.5.0, and [pi 1.4.0](job-image.md#pi-140-upgrade-issue-693).
- [locks.md](locks.md#upgrading): every worker, receiver and console before a trigger names the first lock.
- [replicas.md](replicas.md#upgrading-and-rolling-back): the admin's bundled validator, and rolling back.
- [residents.md](residents.md#upgrading): every worker, then every receiver, then the console, before the file holds a
  `residents` block, and the job image with the worker.
- [secrets.md](secrets.md): workers before the receiver and the console, and the
  [floor for `run.secrets`](secrets.md#six-things-worth-knowing-before-you-wire-one).
- [service.md](service.md#control-the-worker): Upgrade from the console, and the unit an earlier release installed
  without the umask line, which doctor names until it is installed again.
- [scoped-limits.md](scoped-limits.md#job-sizes-version-3) and [sizing.md](sizing.md#2-set-a-size-per-project): every
  worker before you write a size.
- [multi-host.md](multi-host.md#what-the-panel-and-doctor-show-you): mixed releases, `fleet.store-versions`,
  `fleet.versions`, and [the forge-qualified scopes](multi-host.md#two-bounds-that-used-to-multiply).
- [triggers.md](triggers.md#the-files-version): the file's version, and the receiver for
  [`models`](triggers.md#limiting-which-models-a-job-may-call) and [`maxCostUsd`](triggers.md#a-dollar-cap-per-job).
- [wait-for.md](wait-for.md#1-a-receiver-below-the-floor-drops-the-field-and-the-job-runs): a receiver below the floor.
- [mcp.md](mcp.md#naming-servers-in-a-trigger) and [sessions.md](sessions.md#parked-jobs-the-agent-asks-then-waits):
  the receiver with the worker.
- [sessions.md](sessions.md#when-it-silently-doesnt-resume): each new job image starts every session key cold once.
- [durable-runs.md](durable-runs.md#across-versions): checkpoints across versions.
- [pause-windows.md](pause-windows.md#the-files-version): the file's version.
- [podman.md](podman.md#setup): the keeper, the Valkey password and the Valkey image on the rootless venue.
- [sandbox.md](sandbox.md#read-this-before-you-leave-it-on): workspaces kept under the old shared path.
- [canary.md](canary.md#enforced-execution-boundary): every queue consumer before a canary.
- [console.md](console.md#managing-tokens): tokens of an unknown role, the [audit log](console.md#the-audit-log), and
  [Updates](console.md#updates).
- [zero-touch.md](zero-touch.md#what-the-numbers-can-prove): tracking starts with the release that records it.
- [notifications.md](notifications.md): what changes with nothing configured.
- [starters.md](starters.md#upgrading-one): a ledger from before version 2, which its upgrade records, and
  [each machine's copy](starters.md#each-machines-copy), which a machine's doctor names once it runs 5.8.0.
- [lifecycle-feed.md](lifecycle-feed.md#upgrading): the worker, the receiver and the console together.
- [work.md](work.md#upgrading): a mixed fleet lists only the runs that ended on upgraded hosts.

## For maintainers

A pull request that changes what pi-dispatch stores (a file, a run record, job data, a Valkey key, the Valkey image or
the BullMQ pin) adds its row here, under the release it will ship in. When the older shape stays readable, it also
registers a detector in `worker/src/older-state.mjs`, which doctor reports as `state.older`, gated so that it retires
itself once nothing is left in the older shape. Release numbers on this page come from `git tag --contains <commit>`
in a clone with the tags; CI has no tags, so no test can check them. `worker/test/upgrading-doc.test.mjs` checks the
rest: that every release note links this page, that the guides with upgrade notes link it, and that every link here
resolves.
