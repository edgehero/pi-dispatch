# Follow-ups: a red pull request goes back to its job

When a job opened a pull request and its checks fail, or it no longer merges into the default branch, pi-dispatch can
send the work back to the job that made the change: the same session, on the same branch, told what failed. It does so
a few times at most, and then a person takes over (issue #1309).

**A follow-up is a paid job that nobody asks for one by one, and follow-ups are on by default.** A label trigger
with `"resume": true` may start up to 3 of them for each pull request its jobs open. [Turning them off](#turning-them-off)
says how to stop that for a trigger or a project, and [where they act](#where-they-act) on which forges.

## What it does

1. A job's run ends. The worker notes which commit it left on its branch.
2. The [pull request look](work.md#the-pull-request-look) reads the pull request every 5 to 30 minutes. Its checks failed,
   it no longer merges, or a second agent's [review](triggers.md#a-review-after-the-checks) rejected its head with findings.
3. The worker reads everything a follow-up stands on again, [below](#before-each-one), writes on the item's
   [work record](work.md) that it sends one, and queues the job.
4. The job waits its turn like any other. When a worker picks it up, all of it is read once more, before anything is spent.
5. The job continues its session, finds out why the check fails by running it itself, and pushes to the same branch.

The job is told the pull request's number and each failed check's name, its conclusion, its details link and the check's own
note where it has one (a GitHub Actions job has none), at most 20 checks and 2 KiB a note, all of it marked as data:
whoever wrote the workflow chose those words. It never gets CI logs. For a
conflict it is told the two commits. It is told never to make a check pass by weakening, skipping or removing it.

**A review's findings** (issue #1310). On an automation with a review, its own `run.review` or its merge grant's, a rejection
that names at least one finding goes back as a follow-up of the cause `review` whenever the mode is `on`, counting toward the same
tries as checks and conflicts. `on` lists only `checks` and `conflict`: a review's rejection follows the mode, so `"on":
["conflict"]` still sends a review's findings back. To keep a review and send none of its findings back, set the mode to
`off` (which sends nothing back for checks or conflicts either) or `shadow`. The job is told how
many findings and at which commit, and each finding's key and line below that, marked as data: a second agent wrote them. Its
signature is the sha256 of the sorted keys, so the same keys at the next head stop with `follow-up-repeat` and the task comes to a
person. A rejection with no finding, or one from a job image from before findings, says nothing to fix and sends nothing back.

## Writing one

```json
{ "on": { "type": "label", "any": ["pi:fix"] },
  "run": { "kind": "github", "flow": "fix", "resume": true, "maxCostUsd": "2.00",
           "followUp": { "mode": "on", "on": ["checks", "conflict"], "maxTries": 3, "maxCostUsd": "1.00", "maxItemUsd": "6.00" } } }
```

Every field may be left out, and so may `followUp` itself.

| Field | Meaning | When absent |
|---|---|---|
| `mode` | `on`: send them. `shadow`: record what would be sent, and start and post nothing. `off` | `on` |
| `on` | `checks`, `conflict`, or both | both |
| `maxTries` | 1 to 3 for one pull request, both causes together | 3 |
| `maxCostUsd` | the cap of each follow-up job, at most the trigger's own `maxCostUsd` | the trigger's ([and where it has none](#what-caps-one)). Required where the trigger's is `"none"` |
| `maxItemUsd` | no follow-up starts once what the item cost so far and the next job's whole cap would pass this | no limit |

It is accepted on label triggers alone, needs `"resume": true`, and is refused beside `command` and `replicas`. An issue
trigger fires when an issue closes, and a closed issue gets no follow-up, so the field could never act there: the file is
refused with that sentence rather than loaded with a field that does nothing. `maxItemUsd` needs a cap to add, the follow-up's or the trigger's. A near miss of the name (`followup`) refuses the file: follow-ups are
on when the field is absent, so a dropped typo would go on paying. Only a person writes it, in the file or on the trigger's
[page](console.md#an-automations-follow-ups); no `dispatch_*` tool can.

### What caps one

A follow-up runs under the smallest of `followUp.maxCostUsd`, the trigger's `maxCostUsd` and the deployment's
`PI_MAX_COST_USD`, as far as they are set. **With none of the three, no dollar amount bounds it.** The day, week and month
dollar budgets are not in force either, since they need `PI_MAX_COST_USD`. What is left of the budgets is how many jobs may
start (the day, week and month counts, the repository's and the project's) and the daily token cap, and each of those only
says whether the next job starts: none of them ends one that runs. That is left to its turn limit and its
[time limits](job-limits.md). So set a cap before you leave follow-ups on.

**A follow-up never runs without a limit because its trigger does** ([no limit](triggers.md#no-limit)). Where the trigger says
`"maxCostUsd": "none"`, the file loads only with a `followUp.maxCostUsd` of its own, or with follow-ups `off` or in `shadow`.
Where it says `"maxTurns": "none"`, a follow-up takes the deployment's turns, or 30 where `PI_MAX_TURNS` is `none` too.

`maxItemUsd` is judged with the trigger's cap and, once a job waits in line, with the cap that job was queued with where
that is the larger: lowering a trigger's cap lets no queued job past the limit. On an automation with a review, the review of
the head the follow-up pushes is added at the review's cap, the deployment's per-job cap where neither the review nor the
automation names one, and with no cap anywhere no follow-up starts. It bounds what follow-ups add and not what
people ask for. **A person's own job that is picked up at the same moment as a follow-up can run beside it**, since the
question whether another job of the item runs was asked just before, and the item can pass its limit by what that run
costs.

## Turning them off

- **For one trigger:** Turn off, or Put in shadow to see first what they would do, under Follow-ups on its page. In the file:
  `"followUp": { "mode": "off" }`, or `"shadow"`.
- **For a project:** the Follow-ups switch in its [Settings](console.md#one-project). In the file: `"followUps": false` on the project in
  [projects.json](projects.md#the-file), on every host. It wins over whatever a trigger says.
  It ends for a repository that leaves the project, and for all of them when the project is deleted. The console says so
  first, with what each follow-up may cost, and lets only a person do it.

Both are read again before each start and at each pickup, so a follow-up still in line ends
[`follow-up-off`](reasons.md#follow-up-off), free.

## Where they act

A forge acts once its answers were measured in a lab, every field a start stands on. On the others a follow-up is recorded
as in shadow, whatever the mode says, with `forge-not-measured` as the why.

| Forge | Follow-ups |
|---|---|
| GitHub | sent |
| Forgejo | sent |
| GitLab | recorded, not sent (#1250) |
| Azure DevOps | recorded, not sent (#1253) |

GitLab and Azure DevOps start to send them once their answers are measured; that work is #1443.

**On GitHub the App needs Checks and Commit statuses, read-only**: which checks failed is read with them. An App made before
the merge gate does not ask for either ([GitHub](github.md#app-permissions)); until its installation accepts them every
pull request's checks read `unreadable`, and no failed check is ever sent back. Who pushed, and whether the author may
write, need nothing more than the App has.

**On Forgejo the worker has to be able to ask whether the issue's author may write**, and Forgejo answers that only to an
account that administers the repository: the merge identity (`FORGEJO_MERGE_TOKEN`,
[merge grants](merge-grant.md#on-forgejo)), or the jobs' own account where it is one, which
[costs more than it gives](forgejo.md). Without either nothing is sent, and the record says `unable`, `author-unread`.
`FORGEJO_PERMISSION_TOKEN` is the receiver's alone: the worker never uses it for this.

## Before each one

All of these are read again before a follow-up is claimed, and again when it is picked up. One that does not hold, or
cannot be read, starts nothing.

- The trigger is still in the file and still sends follow-ups, and the project did not opt out.
- The pull request is the job's own: opened by this worker's account from `pi/issue-<n>` on the repository itself to the
  default branch. A person's or a fork's never gets one.
- It is open and not a draft, and the issue is open.
- Nobody else pushed. The branch is where the last run left it, and the forge says the worker's account pushed that commit.
- It still fails in the same way, or still meets the same commit it does not merge into.
- The issue's author may write to the repository. Who put the label on does not count: an issue by someone who may not
  write gets no follow-up, even where a maintainer labelled it, and neither does one that pi-dispatch's own account opened,
  with one exception: an issue that a signed-in operator made through [New task](work.md#a-task-made-in-the-console), as its
  work record says (`openedFor`) and the forge's author confirms. One with options of its own gets none.
- The issue still fits the trigger's rule: every `on.all` label is on it and no `on.none` one. The label that started the
  run may be gone.
- No question or approval waits on the issue or the pull request. Such a one holds the follow-up until it is answered.
- No other job of the item waits or runs, and dispatch is not paused. The follow-up waits for those too, also when it was
  picked up already: it then goes back in line for a minute, with its wait saying so, and nothing is spent. A request with a
  date counts as a job that waits, so a follow-up goes after it.

Then it passes every gate and limit a label's job does: pause windows, locks, the per-job cap, the repository's and the
project's limits, and the day, week and month budgets, reserved before the first token.

**What counts as failed.** A set of checks is judged once all of it ended, or after 2 hours. A set of only cancelled checks,
checks that wait for someone's approval, replaced ones or warnings starts nothing: nothing says the change is broken.
Beside a check that did fail they are told to the job, and they do not make the failure another one: a matrix that stops
at its first failure cancels a few others each time.

### Refused when it is picked up

Only the last follow-up sent for an item goes: one from the failed list that a person retries after the next was sent ends
`follow-up-stale` too, and the later one goes on.

A follow-up that finds at pickup that nothing is left for it ends [`follow-up-stale`](reasons.md#follow-up-stale), and one
that was turned off, or that one of the stops below met meanwhile, ends with that reason. **It costs nothing, uses no try
and leaves its failure unsent**: when the pull request is red again in the same way, the next look may send another. So does
one whose issue closed while it waited (`item-closed`), once the issue is open again.

That cannot go on for ever. An item gets 20 follow-ups in all, the refused ones and every pull request of it counted, so
checks that are green at each pickup and red again after it end at the twentieth. A follow-up that any other limit refused,
a full budget say, keeps its try: the item goes to a person, who may ask for one more, rather than to another refusal
every five minutes.

When the first attempt of a follow-up dies, its second attempt asks again. Where no container had started, everything above.
Where one had, its own push may have moved the branch, so it asks that the pull request is open and the job's own, that its
head was pushed by the worker's account, that something is still left to fix, and the rest of the list as it stands.

Only an item the looks follow gets one. An item past [their bounds](work.md#the-pull-request-look), or whose pull request nothing
moved for 7 days, is looked at again after its next run.

## When a person takes over

| Reason | What happened |
|---|---|
| [`follow-up-cap`](reasons.md#follow-up-cap) | **After 3 tries** on one pull request, checks and conflicts together. Fewer where `maxTries` says so. The follow-ups sent for it count, and so do the runs of a [review trigger](triggers.md) on it. A pull request the job opens in place of the last one gets no new tries by itself |
| [`follow-up-repeat`](reasons.md#follow-up-repeat) | **The same checks fail again.** The same failures are never sent twice. That holds at whatever commit they come back, and for a conflict too: a branch that still does not merge into the same commit |
| [`follow-up-item-spend`](reasons.md#follow-up-item-spend) | **The task's limit.** The next try would pass what one task may cost. That is the trigger's `maxItemUsd` |
| [`follow-up-head-taken`](reasons.md#follow-up-head-taken) | **Someone else pushed** to its branch: a person took over. |

It stays that way until a run someone asked for, with a comment, a review or the label, or one that the
[roadmap](roadmaps.md) started, ended on the item; one that a limit refused does not count, and neither does the run after an approval
that its deadline declined, since nobody answered that. Then its push is followed again, within the same pull request's tries.

A person may ask for one more past the tries or past a repeated failure (**Try once more**): one paid job, at the commit the
person saw, with every other check above still standing. It is not offered after someone else's push, where a comment or the
label hands the branch back, nor past `maxItemUsd`, nor once the item had its 20. **Stop following** ends follow-ups for the item until it is taken back.
**Follow it again** takes it back, at a cost it names: what stands at that moment, as far as the last look could tell, and what each
follow-up may cost from then on.
All three are on the task in the console ([a task whose follow-ups stopped](console.md#a-task-whose-follow-ups-stopped)). Where
`maxItemUsd` is exactly what one try may cost, none starts once the task cost anything: raise it above the first run and a try.

A follow-up never merges anything and is never permitted to, not even where its trigger has `mayMerge`. A
[merge grant](merge-grant.md) judges its run as it judges any run of the trigger.

**A conflict is also said on the pull request**, in one comment for each conflict, in mode `on` only, and also while a question
holds the follow-up. While the default branch moves on under the same conflict nothing more is said: one comment for a
conflict, not one for each commit.

## Seeing it

The item's [work record](work.md#what-the-record-holds) has `followUps`: what the last look decided and why, what was sent and what
shadow would have sent. `pi-dispatch status --target owner/repo#12` prints it on the worker's host ([its words](#what-the-words-mean)), and
`dispatch_work` gives an agent its words and counts. A follow-up's run is listed on the item with the cause `follow-up`, and its run record says which
try it was: `followUp: { try, of, cause }`. While one waits the item is in the [lane](work.md#lanes) In line; what nothing will be
sent for is in Needs you. The console's [Tasks board](console.md#tasks) says it on the task's card, to every role and with no
check's name: "Fixing 2 failed checks on PR #167" with its try while one runs, what it goes back for and what it waits for
while one waits, and why none goes once a person has it. A stopped one counts in [Needs you](console.md#needs-you), and
[its task](console.md#a-task-whose-follow-ups-stopped) has what a person can do about it.

### What the words mean

`followUps.state` has a `word` and a `why`. It is null where nothing is wrong with the pull request.

`held`: one is due or on its way, and waits. The looks go on every 5 minutes.

| `held` | What it waits for |
|---|---|
| `in-flight` | the follow-up that was sent waits in line or runs |
| `checks-pending` | a check beside the failed one still runs |
| `asked` | a question or an approval on the issue or the pull request is not answered yet |
| `on-hold` | a [To do](questions.md#a-to-do) on the issue or the pull request is not reported yet, held until a day or not |
| `busy` | another job of the issue or the pull request waits or runs |
| `paused` | dispatch is paused |
| `unread` | something could not be read, or the forge does not show the last push yet |
| `moved` | what failed changed while it was being sent; the next look judges it anew |
| `pull-request-changed` | the pull request closed, became a draft or is not the job's own any more |
| `item-closed` | the issue closed |

`unable`: nothing can be sent as it stands, and a person has it.

| `unable` | Why |
|---|---|
| `draft` | the pull request is a draft |
| `push-unread` | which commit the last run left, or who pushed it, is not known, 15 minutes after it |
| `author-not-writer` | the issue's author may not write to the repository |
| `author-unread` | whether they may could not be read; [on Forgejo](#where-they-act) that takes an account that administers the repository |
| `labels-changed` | the issue's labels no longer fit the trigger's `on.all` and `on.none` |
| `too-many-checks` | the head has more than 100 check runs, or more than 100 commit statuses, which is all one read holds, so nobody knows whether one failed |

`stopped`: a person has it, with one of the [four reasons](#when-a-person-takes-over), or `person` after Stop following.
`would` and `would-stop` are what `held` and `stopped` are in shadow, `forge-not-measured` where the forge is why it is shadow.

Once the looks at an item end, a `held` one goes nowhere: the item is on [no lane](work.md#lanes) until its next run.
