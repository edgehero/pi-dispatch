# Model-role canaries

This page is about trying a **model**, and [an instruction](#try-an-instruction). To try a new version of a staged **extension** on one paid job, see [Updates](console.md#updates).

`pi-dispatch canary --role editor --model anthropic/<model-id> --flow edit --cap-usd 1`
replays recent completed jobs whose main session used the named role and flow. It prints each original
run beside its candidate run, their recorded cost and outcome, and a link to the console's what-if
estimate. Add `--count 1` through `--count 10` (default 3), or `--json` for the report as JSON.

The candidate must be a chat model in the pinned pi catalog. This command does not change the reviewed
role map. A completed result means the flow completed under the candidate; it does not establish that
its patch is correct or better. Compare the work and use your repository's checks before adopting a
candidate. What-if remains a price estimate, separate from the paid canary's observed results.

The experiment divides its cap between the selected jobs before starting. Each job also obeys the
deployment's smaller per-job cap and reserves against the real deployment job-count and dollar windows.
Token accounting uses the ordinary runner and worker ledgers. Missing or incomplete usage never buys
another replay: the experiment does not recycle a reported saving into extra spending. A candidate whose
first call exceeds its share is refused without making that call.

## Retained sources

Run the command on the host retaining the originals, within seven days of their completion and within
their sandbox retention window. Enable `PI_SANDBOX_RETENTION_HOURS` before producing the original runs.
A run whose sandbox is gone is passed over and the next one takes its place, at most 100 of them. So an automation that runs once
a day usually has one run to replay at the default 24 hours, whatever `--count` says, and more once you keep sandboxes longer. With no run left the
canary refuses, and says which setting it is.
The source needs its original read-only prompt, event, role snapshot and a host-written base commit in
its sandbox manifest. Older retained runs without `baseSha` are refused; run the flow again after updating.
The command never reconstructs private task text from the PII-free run record.

Each replay checks out that base into a fresh disposable repository. It reads ordinary source objects,
never the original repository's git configuration, hooks, remotes, edits or credentials. Sources with
object-store alternates or links are refused. The original workspace and run record remain unchanged.
Every new run record carries its original run ID, role and candidate model as bounded lineage.

## Enforced execution boundary

The supported execution venue is local Docker under a non-root account. A dedicated, pinned proxy
allows TLS connections only to the chosen first-party Anthropic or OpenAI API host; direct outbound
connections and forge hosts are blocked. Gateways, custom endpoints and role snapshots needing another
provider are refused because this boundary cannot establish their downstream access. The proxy image
must already be available locally, as must a job image declaring cost caps, model policy, model roles,
arbitrary non-root UID support and authenticated exit reporting. Run `docker pull` for the pinned proxy from `deploy/docker-compose.yml`
and rebuild the job image before the first experiment.

The container receives only its provider credential. It gets no forge token, operator overlay, staged
packages, secret bundle, MCP server, shared session or outbox. The worker has no publication, comment or
child-queue collaborator in this path. Shell commands, extensions and child processes share the same
restricted network and disposable workspace; no prompt instruction is relied on to prevent a push or
comment. Original runs depending on a previous session, secrets, recovery or a fork are refused.

A deployment with a budget split over projects ([an envelope](allocation.md), here or anywhere in the fleet), with model
endpoints of its own or with another venue is refused before spending. Your limits are no reason to refuse: a replay goes
[through them](#limits-pause-windows-and-room). A paused
deployment refuses new experiments; a pause noticed during a replay stops its container. Each replay
also has a thirty-minute timeout. Failed cleanup names the remaining Docker resources and fails the
command so the operator can remove them before another experiment. The proxy carries the label
`pi.dispatch.helper=canary-proxy` and is removed whenever the command tried to start it, including a start the
daemon did not answer in time, since a slow daemon can still create it afterwards. If the daemon creates it only after
that removal, nothing removes it later: `docker ps -a --filter label=pi.dispatch.helper=canary-proxy` lists it, and
`docker rm -f` removes it.

The command takes a renewable deployment lease before checking that every shared and host queue has
zero active jobs. Ordinary workers defer new starts while this lease is held, so the experiment cannot
run alongside ordinary jobs or another canary. A job that only [waits in its sandbox](questions.md#a-sandbox-that-waits) for an answer
runs nothing and does not count; an answer that comes meanwhile waits until the canary is done. Losing the lease stops the current replay and prevents
the remaining ones from starting. It never pauses or resumes the operator's queues itself.

The flow must be in the retained base repository's `.pi/skills/`, or among the skills the automation brought itself
(`run.skillsDir`, as every starter does). Those are the copy the kept run was given, so a replay has the skill **as it was then**: a
skill you changed since is not what you try. A flow that is only in this machine's shared folder
is refused before the first paid replay. Other roles retain their original snapshot mapping; the
candidate replaces only the role whose main-session runs were selected.

Upgrade every queue consumer before running a canary ([the order](upgrading.md#the-order)), and keep legacy worker builds stopped throughout the experiment. The exclusive admission lease is honored by this implementation; older workers do not check it. The command takes the lease before checking all discovered active lists, and ordinary upgraded workers defer before paid work. It stops candidate runs on lost lease ownership. The usual lease residual remains: a control process frozen beyond its lease lifetime cannot stop its container until it resumes.

## Limits, pause windows and room

Every replay is judged as the job of its original run would be, right before it starts: the files and your settings are read again each time.

| What you set | What a replay does |
|---|---|
| Limits per repository, folder, project or model, in runs and in dollars ([scoped limits](scoped-limits.md)) | It reserves its share of the cap in each one that holds for the original run, before its container starts, and settles to what it cost. |
| The deployment's own day, week and month limits | The same. |
| [Pause windows](pause-windows.md) | A window that is on refuses, and says until when. A canary holds every start of the fleet, so it does not wait. |
| The machine's job budget and a project's share of it ([sizing](sizing.md)) | It runs at the size the original's job would have now. It is refused where that does not fit beside always-on automations and questions that wait in their sandbox. |

- **Whose limits.** The repository and the project come from the original run's job. The queue holds a forge's job
  for 31 days, and one on a folder for a day at least. Once it is gone, nobody can say which limits are its own. Where you set a limit (one on a model aside) or
  a pause window, the canary passes over such a run and takes the next one, so it may replay fewer runs than you asked. It refuses where none is left.
- **A full limit ends the experiment.** The report says which limit it was and which runs were not tried; the replays that finished keep their
  results, and the command ends with exit code 2. A replay the limit refused is in the run history, and counts in no comparison. Where not even
  the first replay may start, nothing is paid and the exit code is 1.
- **The run record names the project,** so Spend shows a replay where its money went. The small job that compares two questions counts on the
  project and the deployment.

## Try an instruction

`pi-dispatch canary --instructions --trigger <number> --candidate <text> --cap-usd <amount>` tries one more sentence of an automation's
[instructions](triggers.md) on runs it already had (issue #1314). [Zero touch](zero-touch.md#try-it-on-kept-runs) copies the whole command, with
the sentence in base64url, so nothing a model wrote is ever read by your shell. The command prints the sentence before it starts.

- **What it replays.** Up to five kept runs of that automation (`--count 1` to `5`, default 5) that ended in the last seven days: completed ones,
  and with `--group <id>` runs that stopped to ask that group's question. Each replay keeps its original's model, skill and roles. All are of the
  newest run's provider, since a canary reaches one provider's host. Each run is checked against its own kept job: one that was started by
  another automation is passed over, and the next takes its place.
- **What it changes.** The sentence goes after the instructions the automation has now, in the one place of the kept prompt where instructions
  stand. Every other byte stays as it was. A prompt whose place is not certain is refused.
- **A question ends a replay.** It is never paused, posted or answered. With `--group` the replay's question is compared once with a kept question of
  that group, by the model that groups your questions, in a small container of its own. The report then says same or another question.
  Where that model is not one of Anthropic or OpenAI, or the grouping has keys of its own, the question is only counted, and the report says why.
- **What it costs.** The cap is for everything: it is split over the replays before the first one starts, and what each comparison may cost is held
  in it too. A replay never gets more than the deployment lets one job cost.
- **What stays.** Each run record names its source run, the automation, the group, one word for the question, and a digest of the whole
  instructions. The sentence and the question are in none. No instruction is changed.

Everything under [Retained sources](#retained-sources) and [Enforced execution boundary](#enforced-execution-boundary) holds here as well. Automations
on a schedule, watch rules and ones that run a command are refused, since they take no instructions.

## Retained comparisons in Models

**Spend → Models → Change** rebuilds comparisons, under Proposals and canaries, from retained candidate/source records. The read is bounded to
1,000 recent records over 30 days and at most 64 named source lookups. It names missing or truncated
evidence. Results are grouped by role, candidate and flow; they are retained samples, not a reconstruction
of the original experiment. The records carry no experiment ID, original experiment cap or adoption scope.

The comparison links each candidate and source, shows recorded execution completion and cost per metered
run, and averages turns and tokens with their known-value counts. Missing metrics are unknown, never zero.
Incomplete, lower-bound or unmetered costs do not enter exact averages; the known-value counts say what was measured. Completion is not a quality score. The what-if link remains a separate estimate.

Operators can open Adopt to choose a scope and review a role-map edit. Its confirm repeats the bound
comparison; stale evidence requires reloading.

## Run canary from Models

**Try a model first** has a **Run canary** form for a role and a skill that automations use. **Run more** on a comparison opens the
same form filled in. It takes the role, the skill, the model and the host that kept the source runs, the cap in dollars
for the whole experiment, and how many runs (1 to 10). The preview is that host's worker's own plan. Before anything is
paid it refuses what the canary would refuse first: a deployment that is not the local Docker venue alone under a
non-root account (or has a budget split over projects or declared endpoints), a candidate
that is not a pinned first-party chat model, a host that kept no completed run of that flow under that role in the last
seven days, another canary holding the deployment lease, and for the runs it would replay a pause window that is on, a
machine without room, that none of them has its sandbox any more, or that the queue holds the job of none of them. It then names the runs it replays, each replay's share of
the cap (never past the per-job cap), the bound (30 minutes a replay and ten more), and that it holds every start on
the fleet while it runs. The confirm is a paid one, "Run the canary for up to $X", and is audited as `host-canary`.
Only a person can run it: no tool, agent token or kept page can.

The host's worker runs the same `pi-dispatch canary` command as its own child. Its replays show under the comparison
as each one finishes. A preview on that host says how the last canary there ended, in plain words: completed, some
replays not completed, refused before it paid (another canary held the lease, jobs were running, the queue was
paused, the job image lacks what a canary needs, the provider key was missing, a limit was full, a pause window was on,
the machine had no room), a replay failed, or stopped.

If the worker stops or restarts while a canary runs, it sends the canary a SIGTERM and waits up to 20 seconds before it
kills it. The canary stops its replay's container at the signal, starts no other replay, removes its container, proxy
and network, and releases the lease, so the fleet does not start jobs beside a replay that is still running. A
second signal (systemd signals every process of the unit, and the worker signals the canary's group) changes nothing.
The same holds for a canary run from a terminal and stopped with Ctrl-C, at any step, and for a canary reaching its
bound. The command stays folded below the form ("Or on the host"), with a cap placeholder to replace.
