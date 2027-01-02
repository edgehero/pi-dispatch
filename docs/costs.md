# Cost analytics

Every run records what it spent (`docs`: run history; `specs`: `REQ-TOKEN-ACCOUNTING-AND-CAPS`). The
cost analytics make that history analyzable: what a flow costs, what a month costs per model, what a
subscription is actually saving, and what a flow *would* cost on a different model. It informs; it
changes nothing — no auto-switching, no vendor API calls, no database (`REQ-COST-ANALYTICS`,
`DES-COST-FOLD-BY-SCAN`).

The surface is **Spend** ([`insights.md`](insights.md)), `/spend` on the operator console
([`console.md`](console.md)): what was paid each day and the caps, and on its **Breakdown** view (`/spend/breakdown`) each plan
against its price, each day by skill, and the money by automation, skill, model, repo and project. The tool `dispatch_costs`
gives the same sums. This document explains the semantics behind every dollar they show.

The **by-trigger** breakdown answers "which trigger burns the most" and "what did its failures
cost": each row is a `triggers.json` entry (attributed by the persisted index-and-type join the
topology uses). Runs no trigger claims stay visible as their own rows, never blended in:
`(chained runs)` for children spawned by another run, `(manual/local)` for CLI dispatches,
`(unattributed)` for forge runs whose recorded trigger no longer matches the current file. A
`run.command` trigger is a `triggers.json` entry like any other: its row reads `/name` and its jobs'
spend folds the same way — dispatching a workflow extension is not cheaper by classification. The
**by-repo** breakdown groups spend by the target repository (issue and MR numbers stripped), with
`local:<folder>` targets as their own rows. A forge row is named with its forge, `github:acme/web`, so one repo
served by two forges is two rows. The `repo` filter of `dispatch_costs` takes either form: `acme/web` selects
that repo on every forge, `github:acme/web` one forge.

The **by-project** breakdown groups spend by the `project` id each run record carries
([projects](projects.md)). The worker writes that id when it picks the job up, so the fold never looks at
`projects.json` as it is today:

- A run outside every project is `(no project)`.
- A run recorded before projects existed is `(no project)` too, even if its repo is a member now. Records are
  never moved into a project after the fact.
- The page's bars carry the id. A project's display name sits under the list, escaped and isolated.
- The `project` filter of `dispatch_costs` takes an id (`shop`) and scopes every part of the fold to the runs
  recorded under it.

## How to read the numbers

Every dollar carries its class, rendered by one shared formatter — these markers are contractual
(`REQ-COST-ANALYTICS`), not decoration:

| rendering        | meaning |
|---|---|
| `$4.12`          | metered — the stream-time price pi-ai computed when the run happened |
| `≥$4.12`         | a floor: some spend was unpriced/unresolved, a `pi` child process could not be metered, a call was priced past a long-context threshold (`longContext`), legacy calls may have run unjudged (`costUnjudged`), a failed call may have been billed (`costUnanswered`), a call's answer reported no usage (`costUnreported`), the run fell back to the in-session meter (which cannot see subagent spend), or the run pre-dates the meter |
| `plan:kimi`      | covered by a declared subscription — prepaid, **never shown as $0.00** |
| `$0 (unrated)`   | a model the rate table prices at $0, with **no** declared subscription covering it: unrated, never "free" |
| `$59.75 notional` | a subscription connection without paid extra usage carried these calls (issue #1008): their list price, which nobody was billed |
| `$0.33 + $59.75 notional` | billed, then the list price of the bucket's subscription calls, never one number |
| `~$4.12 est.`    | an estimate (what-if, API-equivalent, or a sum containing any estimate) |
| `~~$4 seeded`    | seeded from no history — a band, never a point |
| `—`              | there is no number behind this cell: a null typed value, such as a flow with no plan-covered rows (no api-equivalent) or a plan with no attributed runs (no amortized figure) |

Since pi 1.5.0 OpenRouter's `cost` is what OpenRouter billed, not a rate-card estimate, and a call on your own provider
key (BYOK) includes that provider's upstream cost, so such a job now counts its upstream inference against the cost cap.
Each `usage.models` row on the run record carries `providerBilled`, the number of its calls priced this way; every other
priced call is pi's estimate, and a record from before pi 1.5.0 reads 0. The rendering above does not change: both are the
stream-time price of the run.

A run whose container died before reporting tokens contributes no row of its own: it makes its bucket a
floor and demotes it to `est.` with coverage, so nothing renders as an unclassified dollar.

Most runs refused before they could spend are an exact `$0` and never a floor. The record says so: no
tokens, no container exit, and `budgetReserved: false`. Such a run still counts as a run, but not as an
unmetered one, and it does not change a bucket's class or coverage. A record that lacks any of the three keeps
the floor, because a run that did start can lack the other two. So some refusals stay a floor: `over-budget`
and the soft hold keep the budget slot they took, so does any refusal whose job-count give-back failed, and a
container the runtime failed to start (often exit 125) carries that exit code.

**Billed and notional** (issue #1008). A run record names the providers whose calls a subscription without paid extra
usage carried (`notionalProviders`) and their list price (`tokens.costNotional`). Each usage row of such a provider is of
class `subscription` (`dispatch_costs` returns it so, with the list price as `notional`): it adds nothing to a billed
total, and its list price is said beside it. A subscription row never demotes a sum to an estimate, since what it
billed is an exact $0: a flow that billed $0.33 on an API key and ran its root on a subscription reads
`$0.33 + $59.75 notional`, and one that billed nothing reads `$59.75 notional`. A plan declared in `subscriptions.json`
still sets the price: a row it covers reads `plan:<id>` as before, and it is never billed either. Both keys are needed:
a record from an image that predates `costNotional` names `notionalProviders` but charged those calls to the cap, so it
reads as billed, as the worker settled it, and so does one whose `costNotional` is above its cost (the worker settles that
at the floor on the whole cost). A record with no usage ledger is split the worker's way: `tokens.costNotional` is
notional and the rest of `tokens.cost` billed, what its settlement charged.

A bucket (a trigger, flow, repo or day) whose every run one declared plan covers reads `plan:<id>`, and
`dispatch_costs` returns its typed value as class `"plan"` with that `planId`. A bucket that mixes plan
and billed runs, that two plans cover (an id may hold any character, so no separator could name both),
or that holds a floor reads as the estimate it is, `~$4.12 est.` or `~≥$0 est.`, with its coverage.

Metered numbers are pi-ai's computed prices, not invoices. The series is bounded by run-history
retention (`PI_LOG_RETENTION_DAYS`, default 30 days; the scan hard-caps at 92 days even when retention
is the keep-forever `0`), and the screen says which window it shows. Plan proration denominates on the
window you asked about, not on when the runs happened to land: a quiet fortnight does not shrink a
plan's share of the month, and verdicts do not read SAVING just because the deployment is young.

A run record written by a newer pi-dispatch (one whose `v` is above what this release reads, or is not a version at
all, issue #761) is left out of every number here: its tokens, usage and dollars may mean something else in that
release, and a misread one would be a wrong dollar on every total. The page and `dispatch_costs` say how many were left
out ("2 records from a newer pi-dispatch not read: the totals leave them out", `newerSkipped`), so a total is never
silently short. Upgrade the console to count them.

## Declaring subscriptions

Explicit [subscription authentication](subscription-auth.md) is configured separately. Its connection policy
and quota observations do not change this accounting file or its hypothetical plans. A call on a connection
without paid extra usage bills nothing, so the dollar caps and windows do not count it, while the run still records
its API-equivalent cost ([what the cap counts](#what-the-cap-counts)); a connection with paid extra usage, or with
ChatGPT purchased credits declared (both `extraUsageCreditMicros`), keeps conservative model-cost reservations and
normal dollar caps. A vendor quota percentage or prepaid plan
is not an exact per-request cash charge, and missing provider credit units are not assumed USD.

The rate tables pi ships never state a subscription plan's price. Some subscription providers ship
all-zero tables (the `qwen-token-plan` and `xiaomi-token-plan` families), so their runs record `cost: 0`:
prepaid, not free, and undeclared they read `$0 (unrated)`. Others (`kimi-coding`, `zai` and `zai-coding-cn`
at the pinned pi; all three were all-zero before pi 0.99.1) carry an API-equivalent rate, so their runs
record a cost you did not pay per token, and undeclared they read as that metered dollar figure. A
declared plan reads `plan:<id>` either way, for runs recorded before the change and after it. The real
price can only come from you: declare each plan in
`subscriptions.json` (scaffolded by `pi-dispatch init` into the working directory; see
`subscriptions.example.json`). Three routes point the admin at that file: the working-directory default,
an explicit `PI_SUBSCRIPTIONS_FILE`, and the deployment pointer at
`~/.pi/agent/pi-dispatch-deployment.json`, whose env allowlist includes `PI_SUBSCRIPTIONS_FILE` so a
deployment built in some other folder is found from any cwd. `/dispatch setup` takes the third route for
you: it scaffolds the file and writes that pointer entry (a variable you exported yourself always wins
over the pointer). Since the week of a project ([outcomes](outcomes.md#what-a-week-came-to)) a worker reads it too, its own
`PI_SUBSCRIPTIONS_FILE` or `subscriptions.json` in its folder, so give every worker the same file. The file feeds arithmetic only — it never touches execution, routing, or auth
(`DES-SUBSCRIPTIONS-ARE-COUNTERFACTUAL-ONLY`).

- `counterfactualModel` names a *priced* pi-ai model used for the "this month at API rates" comparison —
  the verdict line. Without it the verdict honestly degrades to "no API-rate baseline declared".
- Quota `windows` take `unit`/`limit` **as far as the vendor states them** — `null` is first-class
  "undisclosed", and the screen then shows peak-usage facts instead of inventing a burn-down.
- `hypothetical: true` marks a plan you are *considering*: its verdict reads WOULD SAVE / WOULD LOSE,
  computed against what those runs actually cost you today.
- Editing the file re-classifies history retroactively — classification happens when the screen folds,
  not when the run was recorded.
- A write from the panel or a tool needs a file it can read whole (issue #761). Only a missing file is started from
  empty. A file that cannot be read or parsed, does not validate, or was written by a newer pi-dispatch is refused,
  saying which of these it is without quoting the file, and left as it is: rebuilding it, as writes used to, dropped
  every plan you had declared. Fix the file (or upgrade, for a newer one) and write again. With
  `PI_SUBSCRIPTIONS_FILE` unset nothing is written.

## The what-if

"This flow, same token profile, on a different model." Estimates re-price the flow's *recorded*
per-model token ledgers (cache split included) through pi-ai's own `calculateCost` (tiers come along for
free), and are always marked `est.`, name the rates version, and report coverage (runs without a ledger
are excluded, never back-derived).

The 1h cache-write split is the one judgment the façade makes, and it changes how a cross-provider
what-if should be read. The 2x-base-input premium is an Anthropic billing rule and only Anthropic ever
reports the field, so `cacheWrite1h` is forwarded only when the *target* provider is `anthropic` (and is
clamped to `cacheWrite`, so a malformed profile cannot drive the price negative). Re-price an
Anthropic-recorded flow onto any other provider and every write is priced at the short rate: the estimate
is a floor on that side of the comparison, not a like-for-like. Cross-provider comparisons carry a
second caveat too: same token profile, different tokenizers — directional only. A flow with no ledgered
history gets one offer: the `$0.5–$5/job` band recorded at `OQ-002`, scaled by the flow's run count and
labeled `unmeasured (OQ-002)`.

## The surfaces

- Spend (`/spend`) shows caps, actual running-job holds, settled charts and an estimate of the same ledgered runs on another model, for 24 hours or this week.
- Under what was paid in 7 days Spend says how much more or less that is than the 7 days before, in paid dollars alone, and names the automation that made most of the difference.
  It says nothing where a machine's runs of either week, or your plans, could not be read.
- Breakdown (`/spend/breakdown?range=7d|30d|mtd`) shows the classified cost fold and plan comparisons. Its per-flow what-if uses the median ledger profile, multiplied by the flow's runs in the selected window. Unknown models offer nearby priced ids; a flow without ledgered history has a seeded band.
- `/dispatch insights [7d|30d|mtd]` prints Spend's URL. `/dispatch insights whatif <provider>/<model> --flow <flow>` prints Breakdown's answer URL. Saved flow what-if links at `/spend` redirect there.
- The `dispatch_costs` tool returns the fold as JSON in which **every monetary value carries its
  `class`** — a model reading it can no more launder an estimate into a fact than the page can.
  Beside the fold, `dollars` holds the dollar caps' enforcement amounts (below): integer micro-dollars from the
  window counters and the run records, which are facts rather than classified estimates, so they carry
  no `class`. The key is present when a dollar window is set, a dollar setting cannot be read, or a run
  in the window carries `dollars`; its amounts are integer micro-dollars.

## Environment

| variable | default | effect |
|---|---|---|
| `PI_LOGS_DIR` | `~/.pi-dispatch/logs` | the run history this whole fold scans. The default is per user, and this fold runs in the PANEL's account: if your worker runs as a different one, set this explicitly on both sides or the numbers here are silently zero rather than wrong |
| `PI_SUBSCRIPTIONS_FILE` | `./subscriptions.json` | where the admin reads plan declarations (relative to its own working directory; the deployment pointer can set an absolute path instead) |
| `PI_DISPATCH_ASCII` | unset | `1` = ASCII glyphs (frames, meters, sparkline ramp) for glyph-hostile terminals |
| `PI_LOG_RETENTION_DAYS` | `30` | bounds the analyzable history (`0` = keep forever; scan still caps at 92 days) |

## Dollar caps

For supported subscription transports, the guard checks a counted call's final shaped request before dispatch as
well as its original call (a call on a connection without paid extra usage is not counted, so not checked:
[what the cap counts](#what-the-cap-counts)). Added messages, system or tool data may enlarge the existing reservation ticket within
the job's remaining cap. The check measures the larger of the original request and the final one, never the
two added together. A final request that fits only once other calls finish waits for them
([Parallel calls](#parallel-calls)); one that cannot fit or be bounded refuses as `cost-cap` with
`why: "final-payload"`. It sends no provider request. Authentication shaping never grants extra tokens,
unlisted models or a different account.

The rest of this page reports spend after the fact. The dollar caps act on it before the fact (issue #501). This
section follows one dollar from the setting to the run record.

### The settings

| setting | env | what it caps |
|---|---|---|
| `maxCostUsd` | `PI_MAX_COST_USD` | what one job may spend |
| `dailyCostUsd` | `PI_DAILY_COST_USD` | what all jobs may spend per UTC day |
| `weeklyCostUsd` | `PI_WEEKLY_COST_USD` | per week, Monday to Sunday, UTC |
| `monthlyCostUsd` | `PI_MONTHLY_COST_USD` | per calendar month, UTC |
| env only | `PI_TASK_DRAFT_COST_USD` | what one [draft of a task](work.md#a-draft-by-pi) may spend: $0.05 where it is not set, $0.15 for a task with pictures, at most 1.00, 0 for no drafts. Set, it is also the cap of [new steps for a request](questions.md#ask-pi-for-the-steps), $0.20 where it is not |
| env only | `PI_GOALS_LOOK_COST_USD` | what one [look of pi at your goals](goals.md#let-pi-organise-them) may spend: $0.40 where it is not set, at most 1.00, 0 for none. pi begins at most 4 a day by itself |

Write each as a plain decimal string (`"2.50"`): above 0, at most 1000000, at most 6 decimals, no exponent. A JSON
number in the overlay is also accepted, read by its value (`1e2` is $100). Set them in `.env`, in the settings
overlay (`/dispatch set`), or with `dispatch_set`, which shows the effective value and its source, checks the
value, and asks you to confirm. A dollar window needs a per-job cap, because the window reserves that cap for
every job:

- a window in the overlay with no `maxCostUsd` anywhere: every job is refused `settings-overlay-invalid`;
- a window in the env with no `PI_MAX_COST_USD`: the worker refuses to start;
- a scoped-limits dollar row with no per-job cap: each job it applies to is refused `config-refused`, unless its
  trigger sets `run.maxCostUsd` to an amount. The refusal's comment says so, and names `PI_MAX_COST_USD`.

`dispatch_set` warns before the first two; `pi-dispatch doctor` names all three.

A trigger may narrow the per-job cap with `run.maxCostUsd`, and limit its models with `run.models`
([triggers](triggers.md#a-dollar-cap-per-job)). No `dispatch_*` tool sets either: a person writes them in the triggers file, or
changes them on the [trigger's page](console.md#what-a-triggers-jobs-get). The trigger tools refuse a call that carries
them, and an edit keeps the values the entry has. `"maxCostUsd": "none"` lifts a trigger's own cap and leaves the
deployment's in force ([no limit](triggers.md#no-limit)); the settings in the table above take no such word, and leaving one
out is how a deployment sets none.

`scoped-limits.json` version 2 adds the same windows per repo or folder (`dayUsd`, `weekUsd`, `monthUsd`) and per
model (`model:<provider>/<model>` rows) ([scoped limits](scoped-limits.md#dollar-windows-and-model-rows-version-2)).
`dispatch_limit_add` and `dispatch_limit_edit` take those fields behind their confirm, check them with the same
parser the worker uses before they ask, and write version 1 until a row needs version 2.

### A job cap on a trigger

**It can only lower the deployment's cap.** A job runs under the smaller of the two, so a trigger's cap above the deployment's
would read as allowing more than it does. On a [trigger's page](console.md#what-a-triggers-jobs-get), the preview refuses one: "A
trigger's job cap can only lower the deployment's: $7.00 is above its $5.00." It offers this trigger's cap or none as the way
out, and no way to move the deployment's cap, which belongs to its settings. When the deployment sets no cap, the trigger's applies
on its own. Removing a trigger's cap, or raising it, is said as a widening when it lets a job spend more. Setting it to
`none` is always said as one, also where the deployment's cap stays the same, since it lets a pool that mixes subscriptions and
API keys spend a key with no cap of the trigger's.

**What one call needs.** The runner refuses a call when the most it could cost would pass the cap, and that bound holds the
model's whole output limit, so a cap can be too small for any call at all. The preview works out two amounts for each model the
trigger names (its main model, its `run.models`, its fallbacks and its random candidates), from the same bound as the runner:

- **The floor**, for a 4,096 byte request, the least any call can be bounded at. It is never the amount you are told to set: no job
  sends so small a request, since the default prompt and tools alone come to about 5 KB at the pinned pi.
- **A short task's first call**, for 10,667 bytes, which is what a short task's first request measured. This is the amount the
  preview names, as "at least", because a repository's context files and a longer task need more.

| Model | The floor | A short task's first call |
|---|---|---|
| `anthropic/claude-opus-5-5` | $2.62144 | $2.654295 |
| `anthropic/claude-sonnet-5-5` | $1.31072 | $1.327148 |
| `anthropic/claude-haiku-4-5` | $0.33536 | $0.343574 |

These are at the pinned pi's prices. Against the cap a job would run under, the smaller of the trigger's and the deployment's:

| The cap is | The preview |
|---|---|
| Below the floor | Of the trigger's main model and the model a job starts on, refuses, because the runner would refuse every call to it before it is sent: "anthropic/claude-opus-5-5 needs at least $2.654295 for a short task's first call, above this trigger's $2.00 job cap". It tells you to choose another model or set that amount. If it is the deployment's cap that is too small, it says choose another model, since a trigger can only lower it. Of a listed or fallback model, previews, and warns: "anthropic/claude-opus-5-5 needs at least $2.654295 for a short task's first call, so a job cannot use it under this cap." |
| From the floor to just under a short task's amount | Previews, and warns: "anthropic/claude-opus-5-5 clears this $2.62144 job cap only for the smallest first call: a short task's needs $2.654295, so most jobs that call it would be refused before they spend." The Confirm still writes it, because you have read that. |
| A short task's amount or more | Says nothing of it. A longer task can still be refused when a job runs. |

It judges this only when the change sends the model, the provider, a list or the cap, so nobody is refused over a change that moves
none of them, and then it asks of each of those models, since the entry as it will be is what a job runs on. It judges what the
trigger itself names, and not the deployment's list or a role map's other models: a job under a cap simply cannot call one that does
not fit. The trigger's main model is judged whenever its amount is known, whatever this host's list says and whether or not it has fallbacks, because a
host whose list holds it starts on it, pays for a container and stops at its first call. A model no cap can bound (a local server whose output limit may be ignored, Radius) is refused under any cap as the main model of a trigger with no fallbacks, and warned of as any other model, a main with fallbacks
included, since the worker's selection answers `model-unpriced` and no container starts on it: a job cannot use it under this cap. Any other model the preview has said a job cannot use on this host gets no amount beside that. A price it cannot read fails open, and the preview says which: "The first call on ollama/free could not be
bounded here."

### One run, end to end

1. **Reserve.** Before the container starts, the worker adds the job's per-job cap to every active window: the
   deployment's, the job's repo or folder row, and each model row it may use. If any window would pass its cap,
   the job is refused `dollar-cap`, everything it added is given back, and no container starts. Under an
   allocation envelope the window may be the project's share of the split or the envelope total, and then the
   refusal is `allocation-cap` ([allocation](allocation.md)). A job whose every
   allowed model is a declared local endpoint priced at zero reserves nothing (`basis: unreserved`), and so does
   a job whose every model is on a subscription without paid extra usage or priced at zero, which keeps its cap.
2. **Run.** The runner checks the per-job cap before every model call, against the most that call could cost.
   The call is refused (`cost-cap`) when it could pass the cap. When only other calls still running stand in its
   way, it waits for them first ([Parallel calls](#parallel-calls)). So the reservation bounds what the runner
   meters, except for the gaps listed under "What the caps do not cover".
3. **Settle.** After the run, each window is charged what the job's billed calls really cost, and the rest of the
   hold is given back. A model window is charged that model's own share, from the run's per-model usage.
4. **Record.** The run record says how it settled, under `dollars`
   ([run record](../specs/interfaces.md#int-run-history-file-contract)).

### What the cap counts

The cap and the dollar windows count the calls that can be billed (issue #1008): every call on an API key, and every
call on a [subscription connection](subscription-auth.md#the-cost-cap-and-the-dollar-windows) that declares
`extraUsageCreditMicros` (Claude paid extra usage, or ChatGPT purchased credits, issue #1057), since any of those may
be billed and nothing tells which. A call on a subscription connection without it is taken to bill nothing, so the
calls of a ChatGPT account with purchased credits count only once its connection declares them
([paid extra usage](subscription-auth.md#paid-extra-usage)). Such a call is notional: the runner lets it through with no bound and
no charge, the run record still prices it at list price in `tokens.cost`, and `tokens.costNotional` is that part.
The windows are charged `tokens.cost` less `tokens.costNotional`, and `notionalProviders` on the record names the
providers whose calls were notional.

So a subscription job's limits are the account's quota (checked before it starts), its turn and time limits and, when
its trigger sets one, its list-price allowance (below). A
job that mixes them, a subscription model with an API-key `run.auxiliaryModels` entry for example, reserves its cap
and settles only what its API-key calls cost. A job whose every model is notional reserves nothing, and
`pi-dispatch doctor` warns when a trigger's own `run.maxCostUsd` then bounds nothing on that host.

The job image and the worker both have to know this. An image from before this release counts every subscription
call against the cap, as before (the safe side); with a worker from before it, the connection is never marked, so
every call counts. A worker of this release with an older image settles the whole cost of a mixed attempt, since the
image writes no `costNotional`. See [the upgrade guide](upgrading.md).

**A list-price allowance for subscription calls** (issue #1008). A trigger's `run.maxSubscriptionUsd` limits the
list price of the job's notional calls, the `tokens.costNotional` part, which no cap counts: the catalog price, without
the long-context surcharge the cap adds to an Anthropic call past 200,000 input tokens. The runner checks it
between calls against what those calls settled at and holds nothing for a call still running: the calls already running
when it is reached finish and count, so `costNotional` can end above it, and the next subscription call stops the run
as `subscription-allowance`. A subscription call whose cost cannot be read (absent, not a number, negative) leaves the
total unknown and stops the run at the next subscription call the same way; a model priced at zero adds nothing and is
not bounded by it. It is counted per attempt, as the cap is. It never counts a call that can be billed, and the record
carries it as `tokens.allowanceMicros`. No deployment value stands behind it, so a trigger without one leaves its subscription calls
with no dollar limit. A malformed value on a queued job reads as 0 and refuses the first subscription call. See
[triggers.md](triggers.md#a-subscription-allowance-per-job).

### Parallel calls

A job that runs subagents makes several model calls at once. Each call holds the most it could cost against the cap
until it finishes, and then only what it really cost stays counted. The most a call could cost is far above what it
usually costs: it counts every byte of the request at the dearest input price and the model's whole output limit at
its output price, or at its image output price where that is higher (pi 1.7.0 prices image tokens there, and every
output token when the provider does not say how many were images). So
six or seven calls at once can hold most of the cap while the job has spent a fifth of it.

A call that would pass the cap only because of what other calls still hold does not stop the job. It waits until
those calls finish, and runs when the cap has room for it. The cap is never passed while it waits: the call holds
nothing, and it is sent only when what the job spent, plus what the calls in flight hold, plus its own most, fits the
cap. Calls wait in the order they came, so a large call is not overtaken by small ones.

A call is still refused, and the job stops with `cost-cap` and `why: "over-cap"`, when waiting cannot help:

- nothing else is running, so no room will appear;
- what the job already spent, plus this call's most, is over the cap whatever the other calls cost;
- it waited 15 minutes with no call finishing (the job's idle limit, also 15 minutes by default, usually ends such a
  job first, as `idle`).

One kind of call never waits, and is refused as before when it does not fit: a call made inside another call that is
already running (a provider that forwards to another model, or a call from a request hook), because the call it runs
inside may be waiting for it. While a call in another process of the job waits, such a call is also refused when it
fits but it is not its process's turn (below), with `why: "turn"`: admitted, it could take the room the waiting call
takes. Before calls could wait it would have been admitted, and the other call, the one now waiting, refused; so the job
stops in this case as it did then, under the other call. Raising the cap does not help such a stop.

Calls in other processes count too. A role's parallel tasks run as pi child processes, each with its own meter
([pi child processes](#pi-child-processes)). A child's call that does not fit only because of what its siblings and
the job's own calls still hold waits for them, and a call of the job waits the same way for what its children hold.
What another process already spent counts as spent: waiting cannot bring that back. Each process sees the others as
of the runner's last count, at most a second old, so a call waits up to about a second after room appears elsewhere.
While any process of the job has a call waiting, every new call in every process takes turns: in each second only one
process starts calls, and the others see what it started before they try. So a waiting call and a new call elsewhere
never take the same room, and a call can wait up to about two seconds for its turn when waiting begins. When nothing
waits there are no turns and no delay. A call that waits takes its turn even when the job has no child processes, so
the first wait of a waiting period runs about 1.5 to 2 seconds after room appears instead of at once (measured: a call
that waited half a second for another to finish ran after 2.0 seconds). A waiting child stays alive while it waits. A stop of the job reaches a waiting child within a
second, and its call ends without being sent.

The final request is measured as the larger of the original request and the request as built for the provider. When
that is more than the call held, and only other calls stand in its way, the call gives back what it held, waits ahead
of every other waiting call, and takes the larger amount when room appears. Nothing is sent before then.

A call that waits leaves two lines in the job log, `cost_wait` when it starts waiting and `cost_waited` with
`waitedMs` when it runs (a child's call leaves none: a child's output goes to the tool that started it). A call that
fits but waits for its turn has `why: "turn"` on its `cost_wait`. `cost_wait` and `cost_refused` carry
`externalInflight`, the part of the children's spend still running, beside `external`. A refusal after a wait carries
`waited` on its `cost_refused` line. All three hold numbers only.

### What the cap charges

The cap is judged against what the runner charges each call, and that is not always pi's price for it. A capped run's
record says both, under `tokens` (issue #985):

| key | what it is |
|---|---|
| `costChargedMicros` | what the cap charged: every settled call of the run and of its pi child processes, in micro-dollars |
| `costLiftedMicros` | the part of that above pi's own price |
| `costWaited` | calls that waited for room ([Parallel calls](#parallel-calls)) |
| `costWarned` | 1 when the warning at 70% of the cap was queued for the agent, else 0 ([job limits](job-limits.md#warnings-before-the-limits)) |

`tokens.cost` is pi's price for each call, added up. `costChargedMicros` less `costLiftedMicros` is the same amount,
each call rounded up to the micro-dollar. The lift comes from two rules that keep the cap a hard limit where pi's price
is not the whole cost:

- **A call charged its most** (the bound under [Parallel calls](#parallel-calls)): one that failed or was cut after its
  answer started, since its usage is partial and pi sends it again (on Anthropic's own API, `api.anthropic.com`, such a
  call is charged the input it reported plus its most output instead, since that API reports the input it bills before
  the answer starts); one whose answer reported broken usage
  ([A call that reports no usage](#a-call-that-reports-no-usage)); one with no price at all; and the call of a provider
  that forwarded to another model, or whose dispatch threw.
- **The long-context rate**: an Anthropic call past 200,000 input tokens is charged twice the input rates and 1.5 times
  the output rate, which pi does not price ([Long context](#long-context)).

So a run can stop at its cap while `tokens.cost` reads a fraction of it. A large `costLiftedMicros` says the cap went on
these rules, not on pi's price: look for cut or failed calls and long contexts in the job log.

When the cap refuses a call, the record's `costRefusal` holds the numbers that refusal judged, in micro-dollars:
`spentMicros` (what the refusing process had been charged), `inflightMicros` (what its other calls still held),
`externalMicros` (what the rest of the job had spent and held: the run's pi child processes, or, for a refusal inside a
child, the run and the other children) and `boundMicros` (the most the refused call could cost). A refusal inside a pi
child process, such as a role's task, that stopped the job is recorded as the job's, with the child's rule and numbers
(it leaves no `cost_refused` line in the job log: a child's output goes to the tool that started it).

- For `over-cap` and `final-payload` the four add up to more than the cap, except for a call refused after waiting 15
  minutes with no call of the job finishing: its numbers can fit, and its `cost_refused` line carries `waited`. Raising
  the cap does not help that stop; look in the job log for a call that hung.
- For `turn` they fit, and raising the cap does not help that stop either.
- There are none for `unboundable` and `external` (no bound, or no reading of the other processes, to give), for a
  `final-payload` refusal whose final request could not be bounded or whose reading of the job's other processes
  failed, and from an older image. The record's `why` is there all the same.

Before this, the numbers were only on the job log's `cost_refused` line.

On the console's run page, the job cap's meter plots `costChargedMicros` against the cap (or `tokens.cost` on a record
from before that key, which is what that image counted), never the run's recorded cost: a run stopped at $141.70 charged
once read 25% of its $150 cap there, and its Job cap is the cap the run ran under (`tokens.costCapMicros` for a run that
reserved nothing, never that reservation's $0). A run with subscription calls shows **Billed** (`tokens.cost` less
`tokens.costNotional`, what the cap and the windows counted) and **Notional** (that list price and the providers) apart,
the Model usage table marks each such row `notional`, and a run whose trigger set `run.maxSubscriptionUsd` shows
**Subscription allowance**: the list price used of it, and the percentage. Both name their basis: "at list price", or
for a Google AI Ultra plan "at the Gemini API list price"
([the plan](#the-google-ai-ultra-plan-at-the-gemini-api-list-price)).

### How a run settles

`dollars.basis` is one of four words:

- `metered`: the cost was fully known, so the windows were charged exactly its billed part, rounded up to the
  micro-dollar (the metered cost less `tokens.costNotional`, rounded down, [what the cap counts](#what-the-cap-counts)).
  A `costNotional` that is not a number at or above 0, or is above the cost, settles at the floor.
  All of these must hold:
  - a **trusted exit line**: the container ended on its own (no timeout, cancel, shutdown or detach) and the
    exit line's own `code` matches the container's real exit code. On an image that declares `exitAuth` the line
    must also carry the run's signature: a run with no verified line settles at the floor;
  - the runner's own meter counted the run (`tokens.metered` is `true`, not the fallback meter);
  - `tokens.costCapMicros` is present and not above the reservation;
  - every "not fully counted" counter is present and 0: `unresolved`, `unpriced`, `boundExceeded`,
    `longContext`, `costUnjudged`, `costUnanswered`, `costUnreported` and `unmeteredChildren`. `unpriced` and
    `costUnreported` count only their billed calls ([a subscription call whose cost is unknown](#a-subscription-call-whose-cost-is-unknown));
  - a per-model usage ledger is present, unless the run made no model call at all.
- `floor`: the cost was not fully known. The windows keep at least the whole hold, and more when the measured
  part already costs more.
- `refunded`: no container ran (it never started, or the job was refused), so the hold was given back.
- `unreserved`: the job could not spend, so nothing was held: every model it may call is a local endpoint priced at
  zero (it ran under a cap of 0), or a subscription without paid extra usage or priced at zero (it ran under its
  own cap).

Some cases worth knowing:

- **A run that called no model** (for example one whose first call the cap refused) settles metered at $0. A
  command job is not one by itself: the extension command it runs may call models like any other job.
- **A 401 or 403 before any answer settles at the floor.** This is by design. The failed call counts as
  `costUnanswered`, because a request that got no answer may still have been billed. The worker cannot tell that
  apart from a label written inside the container, and such a label must never release money. A bad key therefore
  costs one per-job cap in each window.
- **A refusal whose dollar give-back failed** records `dollars.basis` `floor` with the whole hold. The window
  counter really holds that amount until it expires. The cost views still show the run as `$0`, because nothing
  ran.
- **A run the worker stopped** (timeout, cancel, shutdown) settles at the floor: its exit line is not believed.
- **A call whose answer reported no usage settles at the floor.** See [A call that reports no usage](#a-call-that-reports-no-usage).
- **A retried job** keeps only its last attempt's record. The window counters are the truth for every attempt. What its tries took of Antigravity's limits is added up in that record, since nothing else counts it.

`dollars.modelBasis` says how the model windows settled. It is `floor` when the per-model split is not known: the
usage ledger was folded, some spend was on no named model, there was no ledger, or the job's own basis was not
metered.

### A subscription call whose cost is unknown

A subscription call without paid extra usage bills nothing, so not knowing its cost does not make the billed cost
unknown (issue #1058). The runner's meter still counts such a call in `unpriced` (no price came back) or
`costUnreported` (its usage came back broken), and also counts it in `tokens.unpricedNotional` or
`tokens.costUnreportedNotional`, right after `tokens.costNotional`. The windows and the cost views read only the
billed part, the count less its subscription part: a job that mixed an API key with such a subscription call settles
to its billed cost, and its dollar shows no `≥`. One billed call whose cost is unknown still settles the whole job at
the floor. On the run page, **Unpriced calls** (in Model usage) and **Cost unreported** (in Tokens and dollars) say how
many calls were billed and how many were on a subscription.

The two subscription counts are read only beside a valid `tokens.costNotional`, and only on a trusted line from the
runner's own meter, so a forged count cannot lower a charge. A count that is not a whole number at least 0, or is above
the count it is part of, settles at the floor. A `pi` child process counts its own the same way, and the runner counts
them only for a provider it holds notional itself.

The job image and the worker both have to know this. An image from before it writes neither count, and a worker from
before it drops them: either way every such call counts as billed and the job settles at the floor, as before. The
console reads the counts only from a record that carries them. See [the upgrade guide](upgrading.md).

### The Google AI Ultra plan at the Gemini API list price

pi prices the four models of a Google AI Ultra plan at $0 (#1397). A plan call still bills nothing, but a figure of $0
would make the plan's work look free in the insights, and a subscription allowance (`run.maxSubscriptionUsd`) or a
resident's day hold could never reach its limit. So pi-dispatch counts each plan call at the Gemini API list price of
the same model: a call on `google-ai-ultra/gemini-4-hydrogen` is counted at what `google/gemini-4-hydrogen` costs for
the tokens the call reported.

- **Where the price comes from.** The runner reads the Gemini API's rates from pi's catalog in the job image, the same
  table it pins for the cost cap when it starts, and prices the call's tokens with pi's own cost function, so cached
  input and any price tier count as they would on the Gemini API. pi's own $0 for the call is not used.
- **What it counts in.** The figure is the call's `cost`, its row in Model usage and `tokens.costNotional`, all at
  once, so the billed part (`cost` less `costNotional`) stays $0. The cost cap and the dollar windows count nothing of
  it, as for any subscription call without paid extra usage. The allowance and a resident's day hold count all of it.
- **Before the call.** Under an allowance the runner first bounds the call at the Gemini API's rates. A plan model with
  no priced twin on the Gemini API, which none of the four is at the pinned pi, cannot be bounded, so its call is
  refused before it is sent and the run stops `subscription-allowance`. Without an allowance such a call runs and is
  counted unpriced, never as $0.
- **Where it shows.** The run page's **Notional** and **Subscription allowance** rows say "at the Gemini API list
  price", the cost views class the plan's rows `subscription` with the figure beside the billed amount as notional,
  and a resident's **Model login** row says its calls count at the Gemini API list price against its day hold.
- **What it is not.** It is not what Google charges: the plan has a monthly price and an allowance of its own. It is a
  list-price measure of the work, so a budget written in dollars means the same on the plan as on an API key. Whether
  the plan reports the same token counts as the Gemini API for one request is not measured
  ([open question](../specs/open-questions.md), `OQ-064`).

### A draft of a task

[A draft by pi](work.md#a-draft-by-pi) has a cap of its own, $0.05 where you set nothing, and its calls are weighed so that one can be made
inside it. Each call names an output cap of at most 2,048 tokens. On Anthropic's, Google's and OpenAI's own addresses a model's thinking
counts inside that cap, as it does for a [council](council.md); elsewhere a model that always thinks is weighed by all it may write. For what a provider adds
around the request a draft counts 1,024 tokens on Anthropic's own address, for the models whose number Anthropic documents, and
8,192 as every other job does anywhere else. A call that is billed past what it was weighed at ends the draft, and the run record says so (`boundExceeded`).

The call that writes the draft is kept back whole before pi may ask for a file, so a draft does not end at its cap with nothing. What that leaves for reading
depends on the model. At today's catalog prices, with an API key, words of a sentence or two and a cap of $0.05:

| Model | Needs at most | Fits $0.05 | Files it can read |
|---|---|---|---|
| `anthropic/claude-sonnet-5-5` (the default) | $0.04 | yes | some 5 KB |
| `anthropic/claude-haiku-4-5` | $0.02 | yes | some 20 KB |
| `anthropic/claude-haiku-5-5` | $0.01 | yes | 24 KB, the most |
| `openai/gpt-6-luna` | $0.01 | yes | 24 KB, the most |
| `google/gemini-2.5-flash` | $0.01 | yes | 24 KB, the most |
| `anthropic/claude-opus-5-5` | $0.07 | no | |
| `openai/gpt-6.2-sol` | $0.10 | no | |

Longer words need more: on the default model the very longest, 8 KB, need $0.06 and leave nothing to read. Where the cap has no room, New task
says so and what it needs, before you press. `gpt` models are weighed by all they may write without an API key, so they need a larger cap then.

### Long context

Anthropic bills input above 200,000 tokens at a higher rate, and pi's rate tables have no such tier. So the
runner's bound adds a generic tier when a model's table has none, keyed on the API, not on the model: every model
served over `anthropic-messages` or `bedrock-converse-stream` gets it. Above 200,000 input tokens that is twice the
input and cache rates and 1.5 times the output rate. The runner counts such calls in `longContext` and charges
them at that tier during the run. pi meters them at base rates, so the metered cost is too low; a run with
`longContext` above 0 therefore settles at the floor. Because the tier follows the API, a gateway model or a
non-Anthropic Bedrock model on one of those APIs can floor this way too
([DES](../specs/design.md#des-dollar-reserve-and-settle)).

### A call that reports no usage

Some answers carry no usage numbers, or only part of them. pi then records the call as zero tokens and $0, or
with the part it saw, so the meter cannot tell it from a free call. The runner's meter counts such a call in
`costUnreported`, on every run, with or without a dollar cap, and in every `pi` child process. A run with
`costUnreported` above 0 settles at the floor, and the cost views show it as `≥`, unless every such call was on a
subscription without paid extra usage ([a subscription call whose cost is unknown](#a-subscription-call-whose-cost-is-unknown)). Under a dollar cap the runner
also charges such a call its bound during the run.

The meter counts a call on a model that costs money when its answer has:

- no input at all, unless the call failed before anything came back;
- a failure after the answer had started (a stream cut after content arrived). Its usage is partial, even when
  the provider reported the input first, as Anthropic does;
- content but an output count of 0. On the Anthropic API an output count of 1 counts too: pi keeps the first
  event's count when a proxy drops the final one.

So a genuine one-token answer on the Anthropic API floors its run too, and so does a chat call there capped at
one output token (`maxTokens: 1`). Under a dollar cap such a call is also charged its bound during the run, so a
capped job of genuine one-token answers reaches its cap far sooner than its real cost would. That is the safe side:
the meter cannot tell such an answer from one whose count was dropped. A classify call has no answer content, so
this rule never applies to it.

A call that failed before anything came back is counted in `costUnanswered` instead, never in both. A model whose
rates are all zero is never counted: a free call costs nothing whatever it reports. A router or proxy provider
that passes a call on to another model is not counted for its own call: the call it passed on is metered.

**Local servers.** Many OpenAI-compatible servers send usage only when asked, and pi asks unless the model sets
`compat.supportsUsageInStreaming: false`. A model with that setting and a nonzero `cost` table reports no usage on
every call, so every job on it settles at the floor. `pi-dispatch doctor` warns about such a model in the overlay
`models.json`, including a builtin model whose provider `compat` or `modelOverrides` entry sets it. Remove the
setting if the server sends usage when asked, or set the model's `cost` to zeros if it is free to you.

**Upgrade order.** A worker that knows `costUnreported` reads it as missing on an exit line from an older image,
and settles every capped job at the floor. That overcharges and never undercharges. Upgrade the image before the
worker. An older worker with a new image drops the key, so ship them together, in the order
[upgrading.md](upgrading.md#the-order) gives.

### Prepaid plans

Prepaid coding plans that pi prices (`kimi-coding`, `zai`, `zai-coding-cn`) meter their API-equivalent price,
though the plan does not charge per token. A dollar cap or window on these providers caps that implied price,
not your bill. Declaring the plan in `subscriptions.json` changes how this page shows those runs; it does not
change what the windows are charged. These are API keys on a prepaid plan, not
[subscription connections](subscription-auth.md): only a call on a subscription connection without paid extra usage
leaves the cap ([what the cap counts](#what-the-cap-counts)), and such a call's record says so itself, so this page shows
it as notional with no declaration ([how to read the numbers](#how-to-read-the-numbers)). Declare such a plan only to
set its price for the plan cards: a declared plan covering it still reads `plan:<id>`.

You can add, change and remove a plan on Spend, Breakdown, under **Every plan**: its price, its limits, the model to compare it with, and
whether you only consider it. A plan you only consider changes nothing in what counts as paid.

### The credit that comes with a plan

A run that [the API credit of a plan](subscription-auth.md#the-credit-that-comes-with-a-plan) paid for is on no bill, and it used nothing of the
plan. So it is counted in no dollar window (day, week, month, project, repository or model), and it reserves nothing there. The slots that
count jobs do count it. This page shows its money apart: `$1.25 of included credit`, or `+ $1.25 of included credit` after a billed amount. The run
still stops at its own `run.maxCostUsd`.

Its record has `planCredit`: the login, the cycle, what was set aside and what was counted. `basis` is `metered`, `floor` where the cost was
not known and the whole limit was counted, or `refunded` where no container ran. Its `dollars` is empty.

No mean counts such a run as one of $0.00. Spend's "A paid run, on average", its job sizes, a model's middle run on Models and an
item's cost in the portfolio snapshot leave it out, and the last two say how many there are; what a merged change cost says what the credits paid
beside what was billed: `$0.50 and $1.50 of included credit each`.

What is left of each credit is on Connections, by our own count, with its next cycle and **Set the count**. Spend says it too, beside Paid and On
plans and in neither ([Spend](insights.md#paid-on-plans-and-included-credit)), as do `/api/spend` and [the metrics file](metrics.md).

### Where to look

- **The panel** (`/dispatch`) shows a DOLLAR WINDOWS section when any window is set: one row per window, the
  deployment's first, then each scoped-limits row. Each row shows `spent+held / cap`, read from the window's
  counter in Valkey. That counter is what the next job is admitted against, and it includes the holds of jobs
  still running. The row turns amber and says `full` when a job at the deployment's per-job cap would no longer
  fit. Beside it, from the run records: what settled and how many runs settled each way (`13 metered, 1 floor`).
  A `boundExceeded` count shows, amber, only when it is above zero. The SCOPED LIMITS section shows each row's
  dollar windows the same way (`week $6.340917/$45.00`), and so does Caps on the console's Spend page. A folder
  or model row says `records n/a`: a record names a folder by its basename only, and does not say which model
  windows its job reserved in. A `project:<id>` row folds the records whose `project` is that id,
  local runs included. The records side counts only the records this host can read
  (`PI_LOGS_DIR`), so on a fleet without shared logs it is this host's share. The panel reads the deployment's
  caps from the settings overlay and the deployment's `.env`, so a cap set only in the worker's service unit
  shows no deployment row.
- **`dispatch_costs`** returns the same windows under `dollars.windows`, and each run's `dollars` under
  `dollars.runs`. Amounts are integer micro-dollars (1 USD is 1000000). `dollars.windows` lists the operator's
  caps only. With no dollar cap set it is empty, even while a budget split governs the jobs. `dollars.newerSkipped`,
  present only above 0, counts the records a newer pi-dispatch wrote, which `dollars.runs` leaves out. The `project`
  filter narrows it, since a record's project is one of the fields every release reads the same way; the `flow` and
  `repo` filters do not, since such a record's flow and target are not read, so under either it counts the window's
  newer records (the project's, when one is given). It counts records up to now only. `fold.newerSkipped` is the same
  count.
- **`dispatch_limits`** gives each scoped-limits row its caps in words and, for a dollar row, each window's cap
  and counter.
- **The console's Spend page** says the list price of subscription calls apart from billed spend, and, where any is in
  view, that dollar windows hold billed spend only ([Spend views](insights.md#settled-held-and-caps)).

A non-zero `boundExceeded` anywhere means a call cost more than the bound said it could. The bound assumes one
token is at least one byte for every tokenizer pi prices; that count is the evidence that would reopen it.

### When a counter resets

The window counters live only in Valkey: `budget:usd:<day>`, `budget:usd:w:<Monday>` and `budget:usd:m:<month>` for
the deployment's windows. When Valkey is flushed, replaced or restored from an older copy, or a counter is evicted or
deleted by hand, the counter starts again from what is left. Each cap then reopens for the rest of its window: a job
it would have refused runs, and the window can spend its cap a second time.

`pi-dispatch doctor` notices this for the deployment's day, week and month dollar windows (`dollars.window-reset`,
issue #761). From 5.0.0 a run record that reserved in them says which windows hold its settled amount
(`dollars.reservedIn`: the UTC day, the week's Monday, the month, and a hash of the Valkey's host, port and database
in place of the address, never its password). Doctor reads this host's records first and adds up what they settled into each window
that is open now and has a cap in the settings, counting only records written against this deployment's Valkey. Then
it reads those windows' counters, and warns when a counter is missing or below that sum. A counter it cannot read as a
whole number is skipped. For one window the warning reads like this:

> A dollar window counter is below what this host's own runs settled into it, so its history was lost (a flushed,
> replaced or restored Valkey, an evicted key, or a hand edit) and the cap can let at least that much more be spent:
> today's (budget:usd:2026-11-03) holds $1.20 while this host's own run records settled $4.80 into it, so the $10.00
> daily cap counts at least $3.60 too little. Other hosts' runs are not counted here

and its fix:

> press Put it back on the console's Spend page, which adds up every host's runs, or put back at least this host's
> share for the rest of the window: `valkey-cli INCRBY budget:usd:2026-11-03 3600000`
> then `valkey-cli EXPIRE budget:usd:2026-11-03 172800` (on a fleet, run doctor on every host first, then `INCRBY` the
> sum, in micro-dollars, of what each says its records settled, less what the counter holds now), or lower the cap by
> what was already spent, or run `pi-dispatch pause` and resume once the window ends
> (today's at 2026-11-04 00:00 UTC). A counter lowered on purpose is named here until its window ends (docs/costs.md,
> "When a counter resets")

So there are four ways out for the rest of the window:

- **Raise the counter from the console.** Spend's Caps panel names the counter and offers **Put it back**, to an
  operator. Every machine's worker adds up its own runs in that window and what its running and waiting jobs have in
  it; the preview names each with its amount, and the Confirm raises the counter to the sum. It never lowers one.
  - It refuses, and says why, while a machine is missing: one that is off, that does not answer, that runs an earlier
    release, or that could not read some of its runs (records removed sooner than the window began, by
    `PI_LOG_RETENTION_DAYS`, among them). Start or upgrade that machine and press it again.
  - A machine that was renamed or retired in the window has runs only its old name answers for, so the button refuses
    until the window ends. Use one of the ways below.
  - A run that ends or a job that starts before the counter is written changes the sum, so nothing is written and you
    look again. That holds for the moment of the write itself: a run that settles just then, Valkey losing its keys
    again and a second console doing the same each end in no write.
  - **A deployment that always has an always-on automation with a day hold (`dayHoldUsd`) can never use this button**,
    also while it is paused: it pays from the same counters and writes no run record, so nothing says how much of
    them is its. Spend then offers no button and says which automation it is. Use one of the ways below. After its
    entry is gone the button still refuses in the windows it held money in.
  - The sum is the least that was spent. It has no run of a machine that nothing names any more (a flush takes the
    list of machines and the shared history too, so start every machine first) and nothing an always-on automation spent. A job that
    ran again counts with every try, and so does one whose worker stopped in the middle or that waits for an answer.
  - After an upgrade from a release before this one, it refuses in the windows that already had runs: those did not write down each
    try, so a crashed or retried one would be missed. The day's works the next day, the week's from Monday, the month's from the
    first. Until then use one of the ways below.
  - It also refuses for the rest of the day, week and month in which a worker was cut off at the very moment it took or settled money, or could not write down what a job took (a full disk). The next day, week or month is not held up by it.

- **Put the spend back by hand.** `INCRBY` by the shortfall in micro-dollars, then `EXPIRE` with the window's own lifetime in
  seconds (172800 for a day, 777600 for a week, 3456000 for a month), both printed with their values. The `EXPIRE` has
  no `NX`, so it works on an older Valkey too. Run them with `valkey-cli` and the deployment's password. That restores
  at least this host's share. On a fleet each host's doctor sees only its own records, so run doctor on every host
  before you put anything back, and `INCRBY` the sum of every host's settled share (what each host's warning says its
  own records settled) less what the counter holds now, never each host's shortfall in turn, which subtracts the
  counter's value once per host and so puts back too little. The warnings say dollars and `INCRBY` takes micro-dollars
  (dollars x 1,000,000): two hosts that settled $4.80 and $2.40 against a counter of $1.20 make `INCRBY` 6000000. A
  host whose own share is at or below the counter prints nothing, so on a fleet that sum can still be short by what the
  silent hosts settled: it restores at least every warning host's share.

  `valkey-cli` runs where the Valkey is. For the `pi-dispatch-valkey` container `pi-dispatch up` starts, run it inside
  the container, with `VALKEY_PASSWORD` set in this shell to the value in the deployment's `.env`:

  ```bash
  REDISCLI_AUTH="$VALKEY_PASSWORD" docker exec -e REDISCLI_AUTH pi-dispatch-valkey valkey-cli INCRBY budget:usd:2026-11-03 3600000
  REDISCLI_AUTH="$VALKEY_PASSWORD" docker exec -e REDISCLI_AUTH pi-dispatch-valkey valkey-cli EXPIRE budget:usd:2026-11-03 172800
  ```

  `-e REDISCLI_AUTH` with no value hands the container this shell's, which keeps the password off the command line.
  With a `valkey-cli` on the host, give it `VALKEY_URL`'s host and port (and `-n` with its database, when that is not
  0): `REDISCLI_AUTH="$VALKEY_PASSWORD" valkey-cli -h 127.0.0.1 -p 6379 INCRBY budget:usd:2026-11-03 3600000`.
- **Lower the cap** by what was already spent, until the window ends.
- **Pause** (`pi-dispatch pause`) and resume once the window ends; the warning prints when that is, in UTC.

What it does not check:

- **The other windows.** The job counts (`budget:<day>` and the rest), the token counter (`budget:t:`), and the
  scoped-limits dollar windows (`budget:usd:s:` for a repo, folder or project row and for an allocation envelope's
  `_other`, `budget:usd:mdl:` for a model row) reset in silence: no record says which of their windows it counted in.
- **A window only an allocation envelope caps.** Doctor reads the caps from the settings (`dailyCostUsd`,
  `weeklyCostUsd`, `monthlyCostUsd`, overlay over `.env`), so a deployment window with no cap of its own there is not
  checked.

What can hide a reset, though never invent one (each of these only lowers the sum):

- **The fleet's total.** The sum is this host's share only, so the warning says "at least". A host whose
  `PI_LOGS_DIR` holds other hosts' records counts only its own.
- **A rollback that kept enough.** A counter restored from an older copy that still holds at least this host's share
  raises no warning, though the window may have reopened by what other hosts spent. A reset that has since been spent
  back past this host's share is not seen either.
- **Runs from before 5.0.0.** Their records do not say which windows they were charged in, so they add nothing.
- **A step that stopped part-way.** When a Valkey fault stops a run's settlement or give-back between two windows,
  the run is left out of each window whose counter does not hold what its record states, so a healthy deployment does
  not warn about it.
- **Records doctor does not read.** A retried job's record shows only its last attempt, and a hold a crashed worker
  left has no record. Records older than `PI_LOG_RETENTION_DAYS` (when that is shorter than the window), records over
  256 KiB and records a newer release wrote are left out, and so is the rest when reading the records and the
  counters takes longer than 5 seconds. A read that fails says nothing.
- **Another address for the same Valkey.** The hash is of the address the worker connects to, so records written
  while `VALKEY_URL` named the same Valkey another way (`localhost` rather than `127.0.0.1`, on a host where
  pi-dispatch pins neither) do not count, and after `VALKEY_URL` moves to another Valkey the old records no longer
  count against it.

Doctor staying quiet is therefore no proof that nothing was reset. A counter you lowered on purpose keeps the warning
until its window ends. [backup.md](backup.md#what-the-valkey-volume-holds) lists every counter a reset takes.

The console's Spend page reads `reservedIn` too. Where the deployment has its own daily dollar cap, its counter was
read, and the page is not on a project's own day window, today's settled amount counts a run on the day its record
says it reserved in, so a run that crossed midnight UTC is not set against today's counter
([insights](insights.md#settled-held-and-caps)). The page hashes the console's own `VALKEY_URL` as it is written. On
Linux the worker hashes the address it pins a local Valkey to, so where `VALKEY_URL` names that Valkey by a host name
(`localhost`), or a worker names it by another host or address than the console does, the records keep the end-time
rule, and a run that crosses midnight can still show a reconciliation mismatch.

### A resident's day hold

A model-side [resident](residents.md#the-model-side-keys-and-a-day-hold) spends against its entry's `dayHoldUsd`, at
most the deployment's day cap, in segments: one container's life each, ending at 00:00:00 UTC at the latest. Each
segment reserves the day hold less what that day's segments settled or still hold, through the same windows a job's
reservation goes through (the deployment's, the folder's scoped row, the project's row and each listed model's row,
with no envelope share), and that reservation is the container's cap. The runner refuses a call before it is sent when
it would pass the cap.

A segment settles differently from a job's run, because a day-long container would otherwise pay its whole hold for one
cut stream:

- With the container's own signed exit line (one written after the worker's own stop counts), it settles at what the
  runner charged, plus each unanswered or in-flight call's own pre-call bound, and those bounds never take it past the
  reservation: `max(C, min(R, C + U + I))`, where `C` is `costChargedMicros`, `U` is `unansweredBoundMicros`, `I` is
  `inflightBoundMicros` and `R` the reservation. Its basis is `per-call`.
- A counter the runner cannot account call by call (a pi child it could not meter, a call it could not judge) settles at
  the reservation, and so does a counter the line does not carry.
- A segment the worker stopped because it lost its lease settles from its line too, once the same worker process holds
  the lease again and no other worker settled it first (#1889).
- Without a verified line (a crash, a kill, a worker that died), it settles at the reservation (`settled-crashed`), and
  the next holder of the resident's lease settles a hold still open the same way. The day's first segment reserves the
  whole day hold, so one crash can spend the rest of the day's hold and leave the resident keyless until 00:00:00 UTC.
  An operator can give it [a new limit for that day](residents.md#a-new-limit-after-a-crash) (#1906).

Each model's window is charged that model's own cost from the line's usage rows, plus the segment's `U` and `I` and
the part of `C` the rows do not carry, never more than the segment settled; without a verified line it keeps the
reservation. The day's holds live in `resident:budget:<name>:<day>` and the days still holding one in
`resident:budget-days:<name>` ([backup](backup.md#what-the-valkey-volume-holds)). When the cap has no room for a call
(its `over-cap` and `final-payload` refusals) the segment ends (`resident-hold-spent`), the day is marked spent in its
hash, and the resident runs keyless, with a cap of 0, until 00:00:00 UTC opens a new hold, whichever worker runs it.
The cap's other refusals (`unboundable`, `external`, `turn`) spend nothing: they end the segment `cost-cap`, exit 2,
which pauses the resident until a person resumes it. `pi-dispatch resident list` and doctor show each model-side
resident's day: its hold, settled and held.

### What the caps do not cover

These are known gaps. Most are named in the specs ([DES](../specs/design.md#des-dollar-reserve-and-settle)); #544
is an open issue.

- **A `pi` child process that hides from the meter** is not counted. A child that keeps the job's environment is
  metered and capped ([pi child processes](#pi-child-processes)). The gaps are listed there: for example a child
  that runs pi as a library with `NODE_OPTIONS` cleared, a client that is not pi, and a direct API call.
- **A new worker with an old image settles every capped job at the floor.** The worker reads `unmeteredChildren`
  and `costUnreported`, and an image built before issue #500 (or #571) does not write them. Upgrade the image before
  the worker ([upgrade order](#a-call-that-reports-no-usage)).
- **Usage that pi fills with plausible numbers** is not detected. The meter counts answers with no input, a cut
  stream, or content with no output count. A partial count above those marks reads as the whole cost. A call that
  passed another call on is trusted for its own usage, even when an extension's hook made that other call.
- **A Node older than 18.19 in a job does not start.** To meter `pi` child processes, the runner adds
  `--import=<child preload>` to `NODE_OPTIONS` for every process in the job (issue #500), and such a Node refuses that
  flag. The image ships Node 22. An agent that installs an older Node in a job must clear `NODE_OPTIONS` for it.
- **A forged exit line**, on an image that does not declare `exitAuth`, or a worker and image pair older than
  #545. The job's own tools can write a fake exit line, and a forgery after the real line, with the right code,
  is still read as the last one. The per-job cap bounds what such a run can have spent. With `exitAuth` on both
  sides only a line signed with the run's key is read ([job image](job-image.md)).
- **Loose files in the overlay's `extensions/` folder never load** (issue #544). An extension you expected to
  register a provider, or to guard spend, is not running, and nothing says so. Only `extensions/index.js` loads
  today.
- **Images are over-bounded.** The bound counts each image at its provider's per-image ceiling, so a run with many
  images can be refused by a cap it would have fit. An image an extension adds without pi's resize can exceed
  the ceiling.
- **A crash holds the reservation until the key expires.** A worker that dies between reserve and settle leaves
  the hold in every window it touched: 2 days for a day key, 9 for a week, 40 for a month.
- **A subscription connection without paid extra usage is bounded by its quota, not by dollars** (issue #1008):
  its calls leave the cap and every window. The account's quota, the job's turn and time limits and the trigger's
  optional list-price allowance (`run.maxSubscriptionUsd`) bound such a job; the allowance is checked between calls
  on settled cost, so it can be passed by the calls in flight; a subscription call whose cost cannot be read stops the
  run at the next one, and a model priced at zero is bounded by neither. In a job that mixes it with API-key calls, a notional call whose answer reported no usage (or no price)
  still floors the settlement, the safe side.
- **Contention near a cap.** Each job holds its whole per-job cap while it runs. A window with $1 left refuses a
  $2-capped job that would have spent $0.30. The refusal is final for that delivery.
- **Hosts may disagree on caps.** The counters are shared, but each host judges them against its own cap values.
  Each host publishes a fingerprint of its dollar caps (`fpUsd`), and `pi-dispatch doctor` names a host whose
  fingerprint differs from this one's, or that publishes none while dollar caps are in use. Nothing refuses a job
  over it, so keep the dollar settings the same on every host.
- **Uncatalogued fees** (server-side tools, Bedrock regional pricing) are outside both the bound and pi's cost.
- **A failed stream** that had started counts at its bound against the per-job cap during the run, and counts in
  `costUnreported`, so the windows settle at the floor. On Anthropic's own API it counts its reported input plus its
  most output instead of its bound, against the per-job cap only; the windows still settle at the floor. Other servers
  that speak Anthropic's API (OpenRouter, MiniMax, your own) keep the bound, since their reported input is not
  evidence. A stream that failed before it started
  settles at the floor through `costUnanswered`.
- **A provider's server-side fallback** is billed on the requested model's row.
- **The bound trusts the api id** an overlay or extension model declares. A model that names a priced api but is
  billed differently is bounded by the table it declares.
- **Extension code can go around the meter**: pi-ai's per-api stream functions imported directly, the legacy
  `generateImages`, or a raw `fetch`. The meter bounds the agent's ordinary calls, not the code it runs beside.
- **A payload hook can raise a call's cost** after the guard judged it (an `onPayload` or `before_provider_request`
  rewrite of the output cap). `boundExceeded` is the evidence.
- **The compat re-arm window**: a legacy call made while the meter's compat half was displaced is not judged. Under
  a cap the job stops, and the run counts it in `costUnjudged`, which settles at the floor.
- **Calls that cannot be bounded are refused under a cap**: an api outside the priced set, `generateImages`,
  `streamDeferred`, a priced classifier, a virtual model outside `streamSimple`, and a priced openai-completions
  model on a server that is not one of pi's own hosted providers (or `api.openai.com`) whose `compat.maxTokensField`
  is not `"max_tokens"` ([local model servers](egress.md#local-model-servers)). That includes a builtin model with
  no `baseUrl` in pi's catalog: since pi 1.0.3 every `azure` model has none, and `azure/deepseek-v4-pro` runs on
  openai-completions, so its server is whatever you configure. The way out is yours, when that server reads
  `max_tokens`: `"providers": {"azure": {"modelOverrides": {"deepseek-v4-pro": {"compat": {"maxTokensField":
  "max_tokens"}}}}}` in the overlay `models.json`. Also refused: a call on a model that is not in the price table
  the job pins when it starts (pi's catalog plus your overlay `models.json`, read once, before any extension loads),
  or one whose cost, compat or api differs from that table's entry. A price is never taken from the caller or from
  anything that changes during the run, so a model an extension registers itself cannot run under a cap. Declare such a model in the overlay
  `models.json` instead: its price is then pinned when the job starts. A pi process the job starts prices from the
  same table. The run record says which rule
  refused in its `why`: `unboundable` for these, `over-cap` when the call's bound would pass the cap, and `external`
  when the subprocesses' spend could not be read. The run detail shows it after the reason, as
  `cost-cap (unboundable: run doctor)`. A `cost-cap` stop with no `why` came from a subprocess, an
  unmetered child or a displaced compat entry, not from a refused call of the runner's own, or it ran on an older
  image or its exit line could not be verified.
- **Sampling parameters count at every thinking level.** A model in `models.json` may carry `samplingParams` and,
  since pi 1.0.2, `samplingParamsByThinkingLevel`, which pi merges per call for the thinking level it picks. Both
  reach the request after the output cap on all three apis that merge them: openai-completions, openai-responses and
  azure. The bound reads every
  level: the largest `max_tokens`, `max_completion_tokens` or `max_output_tokens` in any of them, times the largest
  `n`. Any other key there that is not a plain sampling knob (`model`, `service_tier`, `tools`) makes the call
  unboundable under a cap, at any level.
- **Your own server on another api is trusted** to honour that api's own output-cap field (`max_output_tokens`,
  `max_tokens`). One that ignores it can answer past the bound; `boundExceeded` is the evidence.
- **Old images are refused.** A job with a dollar cap on an image that does not declare `costCap` is refused before
  it spends (`job-image-cost-cap-unsupported`, [job image](job-image.md)).
- **A version 1 worker refuses a version 2 limits file**, so rolling a worker back past version 2 with dollar rows
  in place stops it at boot ([scoped limits](scoped-limits.md#dollar-windows-and-model-rows-version-2)).
- **Model refs over 64 characters cannot be named**, in `run.models`, `run.model` or a `model:` row
  ([triggers](triggers.md#choosing-the-model-and-the-turn-limit)).
- **A model only an extension defines** must also be declared in the overlay `models.json`, or the worker refuses
  it as `model-unknown` ([triggers](triggers.md#choosing-the-model-and-the-turn-limit)).
- **A floor charges every model row the job held**, whether it called that model or not: with N model rows, one
  such run charges N caps across them.
- **Clock skew at a window boundary**: each host builds its window keys from its own clock, so around midnight UTC
  two hosts can reserve into different days for one instant.
- **A counter deleted by hand** while a job holds it can let that job's settlement erase part of another job's
  hold (clamped at 0). A counter lost with its Valkey reopens its cap ([When a counter resets](#when-a-counter-resets)).
- **The runner's own `spent` is not on the exit line.** A floor charges at least the reservation and the metered
  cost; the cost guard's in-run charge, which can be higher, is not read.
- **A provider that forwards to another model is counted twice.** A passthrough proxy's own call and the call
  it forwards are both bounded and both counted, so its usage counts twice. That errs on the safe side for money,
  but such a proxy can reach a cost or token cap early.
- **A broken overlay `models.json` refuses every job.** If pi would drop the file, the worker refuses every job
  until it is fixed, rather than send a provider's models to its public endpoint. The same holds when the worker
  cannot read the file (no permission on it or its folder), and when `models.json` is a link: copy the file in
  instead. A read that fails for a moment retries the
  job once, then fails it ([global overlay](global-pi-overlay.md#custom-providers)).

`pi-dispatch doctor` checks a few things about these caps before a job finds them:

- **A cap too small for one call.** The runner refuses a call when the most it could cost would pass the cap.
  That bound includes the model's whole output limit, so a small cap can refuse a model's first call every time.
  Doctor warns when the per-job cap (the deployment's, or a trigger's smaller one) is below one full-output call of
  the job's main model or of a model on its list, and names the amount. A model on a provider this host binds to a
  subscription connection without paid extra usage is left out (issue #1008): the cap does not count its calls, as the
  console's trigger page says too. The amount is a lower bound: the model's
  output limit at its output rate, plus a minimal first request, times the service-tier multiplier the runner
  applies on the OpenAI responses apis. On the default model it is $1.00608, so a $1 cap
  runs nothing. Raise the cap above the amount named, with room for the request itself.
- **Hosts with different caps.** On a fleet, doctor names a host whose dollar caps differ from this one's
  (the bullet above, and [multi-host](multi-host.md)).

Specs: [`REQ-SPEND-CAPS-MULTI-WINDOW`](../specs/requirements.md#req-spend-caps-multi-window),
[`REQ-TOKEN-ACCOUNTING-AND-CAPS`](../specs/requirements.md#req-token-accounting-and-caps),
[`REQ-MODEL-POLICY`](../specs/requirements.md#req-model-policy),
[`REQ-ADMIN-VIA-PI-EXTENSION`](../specs/requirements.md#req-admin-via-pi-extension),
[`DES-DOLLAR-RESERVE-AND-SETTLE`](../specs/design.md#des-dollar-reserve-and-settle),
[`INT-RUN-HISTORY-FILE-CONTRACT`](../specs/interfaces.md#int-run-history-file-contract),
[`INT-SCOPED-LIMITS-FILE-CONTRACT`](../specs/interfaces.md#int-scoped-limits-file-contract),
[`INT-CONFIG-OVERLAY-CONTRACT`](../specs/interfaces.md#int-config-overlay-contract),
[`OQ-010`](../specs/open-questions.md#oq-010--does-pinned-pi-0807-emit-per-turn-token-usage-on-the-subscribe-stream),
[`OQ-011`](../specs/open-questions.md#oq-011--a-package-that-spawns-a-pi-subprocess-is-unmetered).

## pi child processes

A staged package may start `pi` as a child process: pi's own subagent example does, and so does pi-subagents in
its background mode. Each child has its own copy of pi, so the runner's meter cannot see its calls from outside.
Since issue #500 the runner meters them from inside.

**What is metered.** The runner adds a small preload to `NODE_OPTIONS` and names a private ledger folder under
`/tmp`. Every Node child inherits both. In a `pi` child the preload loads a meter first, before any other
extension. That meter counts every call the child makes, writes it to the child's ledger file before the call
goes out, and applies the job's model list and cost cap. Every second, and when the job ends, the runner adds
all the ledgers to the job's own numbers. Each atomic ledger write carries an increasing revision at the start of
its JSON. The meter checks that short prefix and the file's metadata before reusing its last read, so equal-length
writes within one filesystem clock tick cannot hide the latest spend through inode reuse. An unchanged ledger costs
only a prefix read, not a full read; older ledgers without the prefix are always read whole.
So the per-job token cap, the cost cap and the model list hold for the
job as a whole, and a stop reaches every child before its next call. The preload also turns pi's built-in MCP
support off in the child (`--no-mcp`), so a child does not connect the MCP servers named in the repo's
`.pi/mcp.json` or in its own agent folder. This covers:

- a `pi` started from PATH or by path, in any of pi's session modes;
- pi's stock subagent example. In a job it starts the runner itself; that child now runs as a metered `pi` and
  never runs the job a second time;
- pi-subagents: its foreground runs happen inside the runner's own process and land in "other sessions"; its
  background runs are separate processes and land in "subprocesses".

**Where it shows.** The run record's `tokens` gains three numbers. `childTotal` is the children's tokens, already
inside `total`. `childProcesses` is how many children reported, plus any found without a report.
`unmeteredChildren` is how many could not be counted. The run detail in `/dispatch` shows "of which other
sessions" (subagents in the same process, and compaction) and "of which subprocesses" (`childTotal`), and names
any unmetered children. Their per-model spend is in the run's model rows like the parent's.

**The floor.** On Linux the runner also looks through the running processes for a `pi` that writes no ledger,
for example one started with an empty environment. Such a child counts in `unmeteredChildren`. Then:

- under a dollar cap the job stops with `cost-cap`, under a token cap with `token_budget`, under a model list
  alone with `model-not-allowed`. The job log says `unmetered_child`;
- with no cap the job runs on, and its record is a floor;
- a dollar window settles such a job at the floor: at least its reservation;
- the cost views show its dollar with `≥`.

**What is not covered.** This is honest accounting of code that cooperates. It is not a wall: the agent holds
the provider key and runs as the same user as the runner. Named gaps:

- a `pi` child whose spawner clears its environment and also hides every sign that it is `pi` (a renamed copy, a
  changed process title) is not seen. Nor is a client that is not `pi`, or a direct call to the provider's API;
- a child that runs pi as a library inside its own Node program (pi-subagents' background mode does), when its
  spawner clears `NODE_OPTIONS`. Its command line never names pi, so clearing that one variable is enough to hide
  it;
- a child with no working meter that finishes quickly is taken for one that ended before its meter started, and
  is not counted. Quickly means under 3 seconds of CPU and under 60 seconds, and before the job ends. Such a child
  can still make calls in that time;
- a `pi` child with no ledger that the runner first saw less than 2 seconds before the job ended is not counted:
  an honest child looks the same in its first moments;
- a child that lives and spends inside one second, and whose ledger is deleted before the runner reads it;
- a forged ledger that keeps reporting less than the child spent;
- several children can each start a call against the same headroom, up to a second old, so together they can pass
  a cap. That spend is still charged in full. This is a gap between new calls only, and it includes the second in
  which a call starts waiting, before the other processes can know of it. A waiting call adds no such gap: once its
  wait is known, every call takes its turn;
- a child's call that waits for room while a busier child keeps taking each room first waits until that child's work
  ends;
- off Linux, a child that is killed during a call leaves that call counted as running, and a call waiting for it
  waits 15 minutes before it is refused;
- off Linux there is no process scan, so only the ledgers count;
- a child whose meter is still starting when the job ends, and that started in the job's last 10 seconds, is not
  counted;
- a lot of output from a background child can push the job's exit line out of the part of the log the worker
  reads. The run then settles at the floor;
- children do not see the overlay `models.json` (issue #503). So when the overlay's `modelOverrides` changes the
  cost, compat or api of a builtin model, a child builds that model from the catalog, which differs from the
  pinned table, and every capped call the child makes on it is refused as `unboundable`;
- `--no-mcp` turns off only pi's built-in MCP support. A child can still connect MCP servers when the job's code
  asks for it: `pi mcp list`, pi's MCP extension loaded by its file path or from a settings file, a program that
  calls pi's `main` itself, or a child the preload never reaches. Nothing detects this the way the process scan
  detects an unmetered child.

**pi-subagents in a job.** It needs `PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT` set to pi's package folder, or it
fails before any child runs. Its children do not see the overlay `models.json` (issue #503), so a model defined
only there is not available to them.

**Cache warming.** The runner turns pi's cache warming off for its own session. A child builds its own pi
settings, and pi's default there is on (`idle` since pi 1.5.2, which also warms between a child's runs while its
session stays open), so a child's warm re-sends are paid. pi-dispatch does not
turn it off for children it did not start: the meter counts those calls, and a cost cap bounds them. pi reads this
setting only from the global `settings.json` in the agent folder the child uses. A project's `.pi/settings.json`
does not change it, and neither does the pi-dispatch overlay, which a job mounts somewhere else. In a job that agent
folder is part of the job image (`/home/pi/.pi/agent`). So turning warming off for children takes a custom job
image with `"cacheWarming": "off"` in that file, or a spawning package that sets it for the children it starts.

## pi 1.4.0 summaries and Radius

Compaction and branch summaries now use the model's own maximum output limit. `reserveTokens` controls
when compaction starts or how much input fits; it does not reduce the summary's output bound. A main
turn may fit your dollar cap while the next summary does not. The runner refuses that summary before
calling the provider and ends the job with `cost-cap` / `over-cap` (not on a subscription without paid extra usage,
whose calls the cap does not count). Allow enough remaining budget for
the full summary bound, or select a model with a smaller output limit or lower verified rates.

**Radius is refused under a local dollar cap.** Its `pi-messages` protocol reports server-calculated cost
and can rewrite input. Sending an output limit and reading catalog prices does not establish a safe
local billing bound. The runner returns `cost-cap` / `unboundable` before provider dispatch, including
for zero-priced hosted routes, a custom gateway, and calls from pi children. This refusal happens inside
the container; it is not a worker preflight refusal. `pi-dispatch doctor` names Radius and explains the
protocol. Changing `compat.maxTokensField` cannot fix it.

There is no implicit fallback to Radius organization budgets. API-key use without a local cap retains
its existing behavior; Radius OAuth credentials are still refused. Supporting a bounded Radius call
requires verified billing, routing and input/output-limit guarantees beyond a few successful probes.

**Radius's decision models are refused for the same reason.** pi 1.6.1 reaches them through a protocol of their
own, `pi-decision`, whose server reports the cost, or the token counts the price is applied to. A watch `decide`, an
answer rule's decision model and the question grouping model always run under a cap, so none of them can use a
Radius decision model, and a codemode `models.classify()` call on one is refused when the job has a cap.

## Honest limits

- A `pi` child process that the runner could not meter makes its run a **floor**, and so does a run that
  pre-dates the meter. A child that hides from the meter entirely is not seen at all (`OQ-011`). A retried
  job's sidecar keeps only the last attempt's spend.
- Runs recorded before the per-model ledger landed cannot be re-priced; they are counted and named in
  the provenance line, never guessed at.
- A run that fans out past the meter's 8-row ledger cap folds the overflow into an `other/other` row:
  its per-model attribution is partly anonymous, the provenance line counts it ("ledgers truncated"),
  and the overflow row is never offered as a what-if target — it is an aggregation artifact, not a
  model anything can re-price.
- Rates provenance is pinned: each ledgered run remembers the pi-ai version that priced it, and a later
  pin bump shows up as "priced under older rates" — history is never silently repriced.

For a random pool, the preview checks each candidate under the effective cap. The worker reserves against only the chosen singleton after free admission; changing models never increases the cap or adds an attempt. A subscription-limit replacement keeps any usage already charged. See [random selection](triggers.md#choosing-randomly-from-a-reviewed-pool).
