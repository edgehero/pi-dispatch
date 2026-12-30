# Spend and insights

Spend has four views on the [operator console](console.md), all readable by operators and viewers. Each is drawn once per load. The tabs preserve the range, project and path choices the destination supports.

Each page answers one question and keeps the rest one press away: a line under **The rest of it**, or a link at a card's title, opens the part it names on the same page. That part has an address of its own, so a link or a bookmark opens it.

- `/spend`: **Paid**, today and in the range, and how much was merged, with a bar for each day; **Where it went**, each project with what it merged and what one merged change cost; **Limits**; **On plans**, how full each login is; and **What if**, the last 24 hours' paid runs on the cheapest model a role or a pool of yours already names. Behind them: each day in numbers, every limit and its form, putting a counter back, each login and its credit, today's money and what is held, job sizes, paid by skill and by model, the plans, the what-if with a model you type, and where a dashboard of your own reads the same numbers.
- `/spend/breakdown`: the money of the range **by** automation, repository, model or skill, the skills with what each paid, and what a plan was worth. Behind them: every row in numbers, each plan and its form, a chart by skill, each day, the what-if for one skill, what the kinds of money mean and where the numbers come from.
- `/spend/budget-split`: **Who gets what**, each project's share, what it paid and what it always gets, with Set priorities; who decides; the last changes, each with a way back; why it is split so (an operator's to read); and the envelope. Behind them: the priorities, the envelope and its form, [the portfolio manager](portfolio-manager.md), plans on or off, every change, and the numbers for each project: its floor and share, what it merged in 30 days and what one merged change cost (issue #1318), its roadmap's Now and Next, and what a finished item cost and took. The last four are what the last portfolio snapshot gave the portfolio job, with "not known" and why where it had none.
- `/spend/capacity`: whether there is room, how much of the slots was in use, the most jobs at once and how long a job waited; a line for each machine with its bars; what jobs keep beside what they use; and who used the hours, by project. Behind them: the same in numbers, each machine's own chart in your own time zone, what is counted, and how to read the chart. Time that nobody recorded is drawn as no data, never as idle.

The Flows map was a fifth view until #1359. It is [Automations > Map](console.md#the-map) now, at `/automation/map`, and `/spend/flows` answers with it: it answers what starts what, and counts its runs and its money over one window, the last 30 days of run records.

## Ranges and projects

Spend, Breakdown and Capacity offer 24 hours, 7 days (the default), 30 days, 90 days and month to date. Project chips narrow Spend and Breakdown to one project, and Budget split's rows; Budget split's totals stay the whole envelope's, and it has no range, since the envelope has its own window. Capacity always covers every machine. What names its own time (Today, "last 24 hours", a cap's window) keeps it whatever the range is.

The sums are over every machine's runs, from this machine's run records and [the run mirror](multi-host.md). Where they are one machine's alone, or some could not be read, or the mirror began after the range did, the page says so and marks the sums ≥, at least this much. Raise `PI_LOG_RETENTION_DAYS` (30 as it comes) for 90 whole days; the console reads it from the deployment's `.env`, as the worker does, so restart it after a change. History is bounded by the 92-day scan cap too. A day nobody could read is a "?", never an empty bar. Reload to refresh: the numbers are at most 30 seconds old, and new after any change you confirm in this console.

A run record a newer pi-dispatch wrote (issue #761) is left out of every total, chart and count on these pages. Each view says how many it left out ("2 records from a newer pi-dispatch not read: the totals leave them out."), of the selected project alone when one is selected. The runs list and the run's own page still show which run it was, how it ended and when ([console.md](console.md#a-run-a-newer-release-recorded)).

## Paid, on plans and included credit

Each day in numbers, on Spend, starts with up to three numbers for the range, and they are never added up. **Paid** is what is on a bill. **On plans** is the runs a
subscription carried, for each login by its name ("Claude, work 148 runs"), with what they would have cost at list price. **Included credit** is what
[the credit that comes with a plan](subscription-auth.md#the-credit-that-comes-with-a-plan) paid. It stands there only where a login has one, or
a run in the range was on one. Each login and its credit has a bar for each, with what was spent and what is set aside for runs at work, what is left, and when it renews.
Where a plan is full, a line says what pays for the next job: its credit, the next login, paid extra usage, or nothing yet, so its jobs wait.

Breakdown has a row for each login and one for what its credit paid. A viewer reads a login's id where an operator reads the name you gave it.

## Merged changes and what one cost

Spend counts the pull requests merged in the range that runs worked on, on the day each was merged, from [what became of the work](outcomes.md). What one cost is everything billed for the runs that worked on it, over the merged ones whose cost is known. One whose outcome could not be read is said apart and counted neither as merged nor as not merged; a merged one whose cost is not known is counted, is not in the average, and is said beside it ("$1.30 each, 1 of 5 with no known cost"). Where some of the days were not read, the count is marked ≥ and the cost says "in part": a mean over a part may be too high as well as too low. A day from before pi-dispatch followed what its runs delivered, or since a run that was not followed (its worker had `PI_OUTCOMES=0`), has no number of merges ("merges not known" in its line), never 0, and one seen merged on it is marked ≥.

## A dollar counter that Valkey lost

Every dollar cap is a counter in Valkey. A Valkey that lost its keys starts it at zero, and the cap then lets more through than it says. Spend compares the deployment's counters with what every machine's runs put into them. Where a counter holds less, the page says so first, and an operator sees **Put it back** there and under If Valkey lost its history: it asks each machine what its own runs counted, shows the sum, and after the confirm raises the counter to it. It never lowers one. It refuses, and says which machine, where one is off, was renamed or removed in that window, or runs an earlier release: a sum with something missing is not a total. With an always-on automation that has a day hold, paused or not, there is no button at all, since no run record says what it holds; the page says so and [costs.md](costs.md#when-a-counter-resets) has the way by hand. A run that ends while you press it ends in no change, and you look again. The sum leaves out what an always-on automation that is gone now spent before, which the preview says. Jobs that run keep their holds.

## The numbers for a dashboard of your own

`pi-dispatch metrics` writes a file for Prometheus ([metrics](metrics.md)), and `/api/spend`, `/api/zero-touch` and `/api/outcomes` give the numbers of Spend, Zero touch and [Outcomes](outcomes.md) as JSON to a session that is signed in, an agent token's included, which reads what a viewer reads ([the console](console.md#spend-zero-touch-and-outcomes-as-json)).

## Settled, held and caps

Today's settled amount comes from run records: the runs that reserved in today's day counter when the record says so, else the runs that ended today. From 5.0.0 a record names the deployment's day counter that holds its money (`dollars.reservedIn`, [costs](costs.md#when-a-counter-resets)), so a run that reserves before midnight UTC and ends after it counts on the day it reserved in, as the counter does, and raises no reconciliation mismatch. That needs a daily dollar counter of the deployment's own that the page could read, and a record written against the Valkey the page reads it from (the console's `VALKEY_URL`). An older record, one that names no day, one written against another Valkey or against another host name or address for it, and a project with its own day window keep the end-time rule. The daily bars count a run on the day it ended, so today's bar can be higher than today's settled amount by the runs that crossed midnight. An enforcement record marked `unreserved` with zero dollars means no dollar window was charged; a paid run still shows its recorded metered cost. The view names counter-charged settlement separately when it differs. Missing prices remain unknown, and partial or estimated totals keep their marks. Held money comes from the live workers' actual reservations and their reservation times, never from the difference between a counter and the records. Older workers or incomplete job lists leave the hold total incomplete and are named. Any remaining difference from the enforcement counter is named separately. Past daily bars show settled money only.

Dollar counters include settled charges and reservations. A dollar window can be full before the displayed counter reaches its cap because another job's per-job reservation would not fit. Only global job-count windows have a soft hold; scoped job-count windows have hard caps. At that hold the worker refuses new starts; it does not leave them waiting. Tokens are refused at their cap alone.

A prepaid plan changes reporting, not enforcement: its runs count against every cap, including dollar windows at API-equivalent price. A [subscription connection](subscription-auth.md#the-cost-cap-and-the-dollar-windows) without paid extra usage is different: its calls bill nothing, so they count against no dollar cap or window, and their API-equivalent cost is recorded as notional (`tokens.costNotional`). See [cost accounting](costs.md#what-the-cap-counts).

Spend says that notional part apart from what was billed (issue #1008). Today's settled amount and the daily bars are billed money only, also where a plan in `subscriptions.json` covers the subscription (a plan prices the plan cards, never a billed amount); Today says the list price once, on a "Subscription calls at list price, not billed" row, and a day's values add it after the billed amount ("$0.33; $59.75 notional, not billed"). The flow, model and project rows read `$59.75 notional` for subscription work alone and `$0.33 + $59.75 notional` for a mix ([how to read the numbers](costs.md#how-to-read-the-numbers)), and Metered and plan marks a model run on a subscription `subscription`, not `metered`. Where any such work is in view, Today and Caps say that dollar windows hold billed spend only. The average per metered run, the job sizes and a trigger's spend measure a run by its billed part, which is all the job cap counted, so a run on subscriptions alone counts as the exact $0 it billed. A run recorded by an image from before this (no `tokens.costNotional`) reads as billed, as the worker settled it.

## What-if estimates

**What if** on Spend compares the paid runs of the last 24 hours with the cheapest model a role or a pool of yours already names. **Try another model** takes any model, over the last 24 hours or this week. Each eligible run's ledgered tokens are repriced and summed; excluded runs are counted. The estimate names plan coverage beside API-equivalent cost. Outcomes can differ because a cheaper model can take more turns or fail more often.

Breakdown estimates one flow's median ledgered run at another model's rates, then multiplies by that flow's run count in the selected window. It names coverage, exclusions and the pricing version. A flow without ledgered history has a seeded band, not a measured price.

`/dispatch insights [7d|30d|mtd]` prints Spend's URL. `/dispatch insights whatif <provider>/<model> --flow <flow>` prints Breakdown's answer URL. Existing `/spend?whatif=<provider>/<model>&flow=<flow>` links redirect to Breakdown.

## Budget split actions

Operators use structured fields rather than JSON. Every change uses the existing preview, five-minute single-use confirmation ticket, audit and worker validators. Viewers see neither controls nor plan reasons. Plan reasons are escaped, including visible escapes for invisible or direction-changing characters.

History row numbers start at 1. Revert previews the target weights and writer `operator-revert`. It skips the interval and step limits, but remains bounded by the envelope and refuses while delegation is off or this host has a different envelope. A row without a plan restores today's neutral split. The portfolio job continues and may move the split again. Undo identifies the previous plan by id because history row numbers move.

Changing the envelope writes this host's file and re-bases the split without a step. Other hosts must receive the same file or their governed jobs refuse with `envelope-mismatch`.

**Set up the portfolio manager** writes its skill, its priorities file and its weekly trigger, and adds the project it is paid from and its floor in the envelope where there is none, in one preview. **Stop it** deletes its schedule, and the split it wrote stays until it ends. **Stop plans** takes the default weights back and refuses every later plan, yours too. **Remove** takes the split out of Valkey once no machine names an envelope. It stands on the page for as long as Valkey holds a split, with a manager or without one, also on a machine that names no envelope.

## Plans

A plan is an entry of `subscriptions.json`: what a subscription costs a month and what its runs would have cost otherwise. Operators add, change and remove one on Breakdown, with the same preview and confirm. It changes what the pages say, and no cap ([plans](costs.md)).

## Breakdown's rules and paths

An automation's row opens that automation's own page; a run no automation of now started is in the row Not known which.

Charts fit the phone viewport. Tabs and project chips scroll inside their own containers. Both themes retain readable labels and keyboard focus.

Local folders are shown by their last folder. Only an operator asking for `paths=full` receives full local paths; a viewer always receives basenames. No inline script or style is used. Chart tooltips and map node data are escaped hidden lists, and list view carries no map node data.

## What each run records about resources

Every run record carries `resources`: what the job's container used, read from its own cgroup just before the
runner's last line (issue #596). It is in each `<logsDir>/<jobId>.json`, and a project's page draws the memory part of it in its Settings, under **Money and size**.

| Field | What it is |
|---|---|
| `memPeak` | the most memory the container held at once, in bytes (page cache included) |
| `swapPeak` | the most it held in swap at once, in bytes. `memPeak` does not count swap. Since job sizes a container gets no swap beyond its memory, so this is 0 on a current worker; a run from an older worker could swap as much as its memory |
| `oomKills` | processes the kernel killed for memory |
| `memSomeUsec`, `memFullUsec` | microseconds some or all of its tasks waited on memory |
| `cpuUsec` | CPU time used, in microseconds |
| `throttledUsec`, `throttled` | time and periods the CPU limit held it back |
| `pidsPeak` | the most processes at once |
| `pidsRefused` | how often a process or thread was refused because the job was at its [process limit](sizing.md#how-many-processes-a-job-may-have). Above 0, a program in it may have hung. Null where it cannot be told: a job image from before this field, a machine with cgroup v1 (which gives no `pidsPeak` either), or a job whose own cgroup has no limit, where `pidsPeak` near the limit shows it. Not measured on Podman |

- Each field is a whole number, or null when the venue did not expose it. The whole block is null for a run on an
  older job image, or on a venue that hides the cgroup. A runner killed before its last line still has one: the
  image's supervisor reads the cgroup when it reports the death, so a job killed for memory carries the numbers that
  show it.
- **These numbers are advisory.** They are produced inside the job's container, which runs code the job controls, so
  a job can inflate any of them (or report less). The size suggestions read them again as untrusted: a value that is
  not a whole number is ignored, one past the container's own bounds is clamped to them, and no suggestion is applied
  by anything but the call it names, which you confirm.
- A job whose container ran out of memory ends `oom-killed`, outcome `policy`, and is not retried. The worker reads it
  so only when the image's supervisor reported it on a signed line, the container exited 137 without the worker
  stopping it, and `memPeak` reached 90% of the container's memory limit: the kernel counts a kill by the HOST's
  out-of-memory killer the same way, and a machine short of memory says nothing about the job's size, so such a run
  retries. A job where only a child process was killed keeps its own outcome, and `oomKills` above 0 shows it.
- Each job runs at its size: its trigger's own `memory` and `cpus`, else its project's, else `PI_JOB_MEMORY` and `PI_JOB_CPUS` (default
  4 GB and 2 CPUs). Every record says which in `size` (`memMiB`, `cpuCenti` in hundredths of a CPU, and `source`:
  `trigger`, `project`, `env` or `default`). Compare `memPeak` with it to choose a size ([job sizes](scoped-limits.md#job-sizes-version-3),
  and [sizing jobs](sizing.md) for the whole path).
- Disk I/O, disk space and network are not measured or isolated.
