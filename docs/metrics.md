# Metrics file

`pi-dispatch metrics` prints the deployment's numbers in the Prometheus text format, so a dashboard you already run can
chart queues, runs, waits, dollars and pull requests beside everything else. With `--out <file>` it writes them to a
file that a collector on the same machine reads, such as the node exporter's textfile collector.

It sends nothing anywhere, opens no port and needs no new credential. It reads what `pi-dispatch status`, `pi-dispatch
capacity` and the console read: Valkey, this machine's logs folder and the run mirror. Every number is made by the
function its console page uses, so a chart and a page cannot disagree.

```bash
pi-dispatch metrics                              # print it
pi-dispatch metrics --out metrics/pi-dispatch.prom   # write it, whole or not at all
```

Run it in the deployment folder. On a fleet, one machine is enough: it reads every machine's runs from the run mirror.

## Every minute

The console's Spend page has a switch, **Write the metrics file**, for each machine set up from the console, and a machine's
Settings have the same under Services. It makes the
timer below for you, writes `metrics/pi-dispatch.prom` in the deployment folder, and turns it off again. By hand:

A systemd user timer, `~/.config/systemd/user/pi-dispatch-metrics.service` and `.timer`:

```ini
[Unit]
Description=pi-dispatch metrics

[Service]
Type=oneshot
WorkingDirectory=/home/you/pi-dispatch
ExecStart=/home/you/pi-dispatch/node_modules/.bin/pi-dispatch metrics --out metrics/pi-dispatch.prom
```

```ini
[Unit]
Description=pi-dispatch metrics every 5 min

[Timer]
OnActiveSec=10s
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
```

Or one cron line:

```cron
*/5 * * * * cd /home/you/pi-dispatch && node_modules/.bin/pi-dispatch metrics --out metrics/pi-dispatch.prom
```

Point the collector at the folder: `node_exporter --collector.textfile.directory=/home/you/pi-dispatch/metrics`. The
folder has to be there: the command makes no folder.

## What is in it

Every metric is a gauge over a window that is counted again each time, not a counter: old run records are removed, so a
counter would fall.

| Metric | Labels | What it is |
|---|---|---|
| `pidispatch_queue_jobs` | `queue`, `state` (`waiting`, `active`, `delayed`, `failed`, `paused`) | jobs in each queue now |
| `pidispatch_hosts_online` | | machines whose worker reported in the last 90 seconds |
| `pidispatch_host_beat_age_seconds` | `host` | how long ago each one did |
| `pidispatch_runs` | `window` (`24h`, `7d`), `outcome`, `project`, `flow` | runs that ended in the window |
| `pidispatch_runs_by_reason` | `window`, `reason` | the same, for runs with a reason on record |
| `pidispatch_run_seconds` | `window`, `flow`, `quantile` (`0.5`, `0.95`) | how long they took |
| `pidispatch_queue_wait_seconds` | `window`, `quantile` | how long first attempts waited for a slot |
| `pidispatch_settled_usd` | `window` (`day`, `week`, `month`), `project`, `model` | dollars settled since the UTC day, Monday or month began, as the caps count them |
| `pidispatch_notional_usd` | the same | the list price of what subscriptions carried: billed to nobody, and not in the line above |
| `pidispatch_login_runs` | `window` (`24h`, `7d`), `payer` (`plan`, `credit`), `login`, `host` | runs that ended on a [subscription login](subscription-auth.md#several-logins-of-one-provider), by its id and its machine, and whether its plan or the credit it includes paid |
| `pidispatch_credit_settled_usd` | `window` (`day`, `week`, `month`), `login`, `host` | dollars runs took of [the credit a plan includes](subscription-auth.md#the-credit-that-comes-with-a-plan). In no other line: it is on no bill and is no plan's use |
| `pidispatch_credit_usd` | `login`, `host`, `part` (`amount`, `spent`, `set-aside`, `left`) | each login's credit now, in its own cycle, by our own count; no `left` while that count is not known |
| `pidispatch_cap_usd` | `window` | the deployment's caps; no line for one that is not set |
| `pidispatch_parked_runs` | `window` (`7d`, `30d`) | runs waiting for a person now |
| `pidispatch_waiting_hours` | `window` | hours runs waited for a person |
| `pidispatch_touch_rate` | `window`, `project` | the share of runs a person had to touch, 0 to 1 |
| `pidispatch_pull_requests` | `window`, `state` (`merged`, `closed`, `open`) | pull requests the window's runs worked on |
| `pidispatch_cost_per_merged_pr_usd` | `window`, `state` | dollars billed for every run on a merged one, divided by the merged ones |
| `pidispatch_credit_per_merged_pr_usd` | `window`, `state` | dollars that [the credits plans include](subscription-auth.md#the-credit-that-comes-with-a-plan) paid for runs on a merged one, divided by the same merged ones. Beside what was billed, not in it, and there only where a credit paid any |
| `pidispatch_evidence_complete` | `source` (`history`, `mirror`, `touch`, `spend`, `capacity`, `outcomes`, `credit`) | 1 where every number from that source is whole. `credit` only where a login has one, or where no one could say |

A run of no project, or with no flow or model on record, has `~` there.

## A missing line is not a zero

A number that could not be made whole is left out, and `pidispatch_evidence_complete` is 0 for its source. That happens
where:

- the run mirror did not answer, or began after the window did (a young deployment, or a Valkey that lost its keys);
- another machine is in the deployment and nothing mirrors its runs, because its worker has no `PI_WORKER_NAME`;
- `PI_LOG_RETENTION_DAYS` is shorter than the window: with the default of 30, the month's dollars are left out on the 31st;
- a run record is too large to read, or a newer release wrote it;
- a login's machine did not say what is left of its credit, or that count was lost: `credit` is then 0.

One number is printed while it may be short: `pidispatch_settled_usd` with a run in it whose cost is not known. It is what
was settled, and `spend` is 0 beside it. A project with no run that ended in the window has no touch rate, which is not a
rate of zero.

Alert on `pidispatch_evidence_complete == 0` as well as on the numbers, and on the file's own age
(`node_textfile_mtime_seconds`): a registry or a queue that did not answer ends the command with exit code 1 and leaves the
old file, so a chart shows old numbers rather than wrong ones.

## The same numbers from the console

A signed-in session also gets the numbers of Spend, Zero touch and Outcomes as JSON, at `/api/spend`, `/api/zero-touch` and
`/api/outcomes` ([the console](console.md#spend-zero-touch-and-outcomes-as-json)); one signed in with an agent token reads
what a viewer reads. None takes a token in a header, so a collector takes the file.

## Labels

Every label is a closed word or a name of your own deployment: a project id, a flow, a machine's name, a model. One
metric names at most 32 flows, 64 projects, 16 models, 20 reasons, 64 machines and 64 logins, the largest first; the rest are added up in
`other`. No repository, branch, issue number, title or text is ever in the file, a login is
its id and never the name or the plan you wrote, and nothing a console viewer cannot see.
