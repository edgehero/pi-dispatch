# Follow-ups: a red pull request goes back to its job

When a job opened a pull request and its checks fail, or it no longer merges into the default branch, pi-dispatch can
send the work back to the job that made the change: the same session, on the same branch, told what failed. It does so
a few times at most (issue #1309), and then it asks a person once [how the task should end](#how-a-task-ends) (issue #1568).

**A follow-up is a paid job that nobody asks for one by one, and follow-ups are on by default.** A label trigger
with `"resume": true` may start up to 3 of them for each task, its rounds. [Turning them off](#turning-them-off)
says how to stop that for a trigger or a project, and [where they act](#where-they-act) on which forges. A trigger without
`"resume"`, such as one that holds a secret, gets none until you [turn them on](#without-a-session).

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
rounds as checks and conflicts. `on` lists only `checks` and `conflict`: a review's rejection follows the mode, so `"on":
["conflict"]` still sends a review's findings back. To keep a review and send none of its findings back, set the mode to
`off` (which sends nothing back for checks or conflicts either) or `shadow`. The job is told how
many findings and at which commit, and each finding's key and line below that, marked as data: a second agent wrote them. Its
signature is the sha256 of the sorted keys, so the same keys at the next head stop with `follow-up-repeat` and the task asks a
person how it should end. A rejection with no finding, or one from a job image from before findings, says nothing to fix and sends nothing back.

### A test nobody ran

A review may find that a test is missing. On a job image that declares `reviewMissingTest`, it says beside that finding whose the test is
(issue #1573):

- **A test the pipeline can run** goes back to pi like every other finding, as a round. It never comes to a person by itself. The page says
  that a test is missing. The task is not in Needs you: one line there says how many tasks wait for a test, outside the count. When the rounds are used, it asks once
  [how it should end](console.md#how-a-task-ends).
- **A test only a person can do**, such as printing a label on a real printer, becomes a [To do](questions.md#a-to-do) on the task, once nothing
  else of the review is left for pi. One To do holds all of them, one step a test, in the review's words. It names the commit to try. Your report starts the automation's next run, which reads
  what you saw, and the next review reads it too.

**While such a test is open, no [merge grant](merge-grant.md) merges the change**, whatever a later review says and however the task goes on: a last round, a finish line of your
own, the label put on again. It is open until you report it as done. "It can't be done" leaves it open, and so the merge is yours.

**Done is not always enough.** Where the review rejected the change for your test alone, that commit stays rejected and its merge is yours, also once the test is done. Where a review approved
it, a merge grant may merge it after your report. The To do says which of the two it is.

**You are asked once for a change.** What you reported is not asked again for the same change, also where a commit only brought the default branch in. Where the change is another by
then, a review may ask for it again, and it is told what you said before. A review that began before your report did not read it, so it asks again. After 3 reports on one task pi-dispatch asks no more: the test stays open and the merge is yours.

**The task and the run say who asks and when**, or that nobody will: with a To do, once the rest is done where a round is on its way, or not at all, for
instance where follow-ups are off or the rounds are used. Then do it before you merge.

**Where pi-dispatch lost track, the merge is yours.** A list that could not be written or read, or a commit that no review saw, counts as not known: the grant's part of the run's page then says
"Not known: not every test of this task is on record for this commit". It stays so for later commits of the task. Test the change yourself, then merge it.

**When a pull request merged**, what was open on it is over. What an earlier pull request of the same task left open holds only that one.

**Where nothing goes back**, the pull request waits for a person, and the task says why: its follow-ups are off, they are in shadow, or they are not sent on
that forge yet. A run of a schedule has no issue to leave a To do on, so its page says that a test is left for a person.

An older image names no such test, and its reviews are what they were.

## Writing one

```json
{ "on": { "type": "label", "any": ["pi:fix"] },
  "run": { "kind": "github", "flow": "fix", "resume": true, "maxCostUsd": "2.00",
           "followUp": { "mode": "on", "on": ["checks", "conflict"], "maxTries": 3, "maxCostUsd": "1.00", "maxItemUsd": "6.00" } } }
```

Every field may be left out, and so may `followUp` itself.

| Field | Meaning | When absent |
|---|---|---|
| `mode` | `on`: send them. `shadow`: record what would be sent, and start and post nothing. `off` | `on` with `"resume": true`. Without it the mode is required |
| `on` | `checks`, `conflict`, or both | both |
| `maxTries` | the rounds of one task, 1 to 5: failed checks, conflicts and a review's findings together ([what counts](#what-counts-as-a-round)). 4 and 5 need triggers file version 24 | 3 |
| `maxCostUsd` | the cap of each follow-up job, at most the trigger's own `maxCostUsd` | the trigger's ([and where it has none](#what-caps-one)). Required where the trigger's is `"none"` |
| `maxItemUsd` | no follow-up starts once what the item cost so far and the next job's whole cap would pass this | no limit |

It is accepted on label triggers alone, with `"resume": true` or [with its mode written](#without-a-session), and is refused beside `command` and `replicas`. An issue
trigger fires when an issue closes, and a closed issue gets no follow-up, so the field could never act there: the file is
refused with that sentence rather than loaded with a field that does nothing. `maxItemUsd` needs a cap to add, the follow-up's or the trigger's. A near miss of the name (`followup`) refuses the file: follow-ups are
on when the field is absent, so a dropped typo would go on paying. Only a person writes it, in the file or on the trigger's
[page](console.md#an-automations-follow-ups); no `dispatch_*` tool can.

### Without a session

An automation that holds a secret cannot have `"resume": true` ([why](secrets.md)), so there is no conversation to go on with. Its
follow-ups are new runs on the same branch (issue #1569). They are **off until you write the mode**:

```json
{ "on": { "type": "label", "any": ["pi:fix"] },
  "run": { "kind": "github", "flow": "fix", "secrets": { "NPM_TOKEN": "op://ci/npm/token" }, "maxCostUsd": "2.00",
           "followUp": { "mode": "on" } } }
```

The same holds for any label trigger without `"resume"`, such as one in a project with a [secret bundle](secrets.md). Such a run knows:

- the pull request, its branch and the task's issue, and that an earlier run opened it;
- what failed: the checks, the conflict or the review's findings, as any follow-up does;
- the task's [Done means](work.md#when-a-task-is-done) and its settled answers;
- where to read the rest: the pull request's comments, the branch's commits, and any notes that the runs of your repository keep on that branch.

It does not know what the earlier run thought or tried, so it reads more before it starts and may cost more than a run that goes on.
A skill that writes a short progress file on its branch helps it. Its rounds, caps and stops are those of every follow-up, and its secrets are the
automation's. The run's record says `fresh` beside its round. The file needs [version 25](triggers.md#the-files-version).

### What caps one

A follow-up runs under the smallest of `followUp.maxCostUsd`, the trigger's `maxCostUsd` and the deployment's
`PI_MAX_COST_USD`, as far as they are set. **With none of the three, no dollar amount bounds it.** The day, week and month
dollar budgets are not in force either, since they need `PI_MAX_COST_USD`. What is left of the budgets is how many jobs may
start (the day, week and month counts, the repository's and the project's) and the daily token cap, and each of those only
says whether the next job starts: none of them ends one that runs. That is left to its turn limit and its
[time limits](job-limits.md). So set a cap before you leave follow-ups on.

**A follow-up never runs without a limit because its trigger does** ([no limit](triggers.md#no-limit)). Where the trigger says
`"maxCostUsd": "none"`, the file loads only with a `followUp.maxCostUsd` of its own, or with follow-ups `off` or in `shadow`. [Antigravity](agents.md#run-jobs-with-antigravity) can't keep a dollar limit, so for its models leave `maxCostUsd` out.
Where it says `"maxTurns": "none"`, a follow-up takes the deployment's turns, or 30 where `PI_MAX_TURNS` is `none` too.

`maxItemUsd` is judged with the trigger's cap and, once a job waits in line, with the cap that job was queued with where
that is the larger: lowering a trigger's cap lets no queued job past the limit. On an automation with a review, the review of
the head the follow-up pushes is added at the review's cap, the deployment's per-job cap where neither the review nor the
automation names one, and with no cap anywhere no follow-up starts. It bounds what follow-ups add and not what
people ask for. **A person's own job that is picked up at the same moment as a follow-up can run beside it**, since the
question whether another job of the item runs was asked just before, and the item can pass its limit by what that run
costs.

### What counts as a round

A round is one follow-up sent for the task, whatever it was for, and one run of a [review trigger](triggers.md) on its pull request.
There is one count for the task:

- An answer, a comment or a review's words from a person give no new rounds. They go on with the work there is.
- A pull request the job opens in place of the last one gets no new rounds either.
- Only a new start does, the label put on again or the [roadmap](roadmaps.md)'s, once the earlier pull request ended.
- A follow-up refused when it was picked up, before its container started, [uses none](#refused-when-it-is-picked-up).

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
| GitLab | sent |
| Azure DevOps | recorded, not sent (#1660) |

Azure DevOps starts to send them once its answers are measured; that work is #1660.

**On GitHub the App needs Checks and Commit statuses, read-only**: which checks failed is read with them. An App made before
the merge gate does not ask for either ([GitHub](github.md#app-permissions)); until its installation accepts them every
pull request's checks read `unreadable`, and no failed check is ever sent back. Who pushed, and whether the author may
write, need nothing more than the App has.

**On Forgejo the worker has to be able to ask whether the issue's author may write**, and Forgejo answers that only to an
account that administers the repository: the merge identity (`FORGEJO_MERGE_TOKEN`,
[merge grants](merge-grant.md#on-forgejo)), or the jobs' own account where it is one, which
[costs more than it gives](forgejo.md). Without either nothing is sent, and the record says `unable`, `author-unread`.
`FORGEJO_PERMISSION_TOKEN` is the receiver's alone: the worker never uses it for this.

**On GitLab the jobs' own token reads all of it**, at the Developer role it has. What counts as a check there:

- **Each job of the head's pipelines, by its stage and name** (`test / unit`), and each status another service put on the
  commit. A pipeline that ran again takes the place of the one before it. One of another kind on the same branch, such as a
  person's **Run pipeline** after a push, does so job by job: a job it did not run keeps its result. The same job that fails again in the next pipeline is the same failure, whatever its pipeline's number.
- **Sent back:** a job whose own script failed or ran out of time, a job that starts another pipeline which
  failed, and a `.gitlab-ci.yml` GitLab cannot read, with GitLab's own words on it.
- **For a person:** a job someone canceled, one the runner could not run, and a pipeline that failed without saying where.
- **Not a failure:** a job that may fail (`allow_failure`). A manual job that blocks the pipeline is still to run.
- **Not told apart:** a job that could not fetch the repository. GitLab calls that a failed script too, so it goes back
  like one, within [the same limits](#what-caps-one).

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
that was turned off, or that one of the stops below met meanwhile, ends with that reason. **It costs nothing, uses no round
and leaves its failure unsent**: when the pull request is red again in the same way, the next look may send another. So does
one whose issue closed while it waited (`item-closed`), once the issue is open again.

That cannot go on for ever. An item gets 20 follow-ups in all, the refused ones and every pull request of it counted, so
checks that are green at each pickup and red again after it end at the twentieth. A follow-up that any other limit refused,
a full budget say, or because its login was not signed in to in time, keeps its round: the item goes to a person, who may ask for a last one, rather than to another refusal
every five minutes.

When the first attempt of a follow-up dies, its second attempt asks again. Where no container had started, everything above.
Where one had, its own push may have moved the branch, so it asks that the pull request is open and the job's own, that its
head was pushed by the worker's account, that something is still left to fix, and the rest of the list as it stands.

Only an item the looks follow gets one. An item past [their bounds](work.md#the-pull-request-look), or whose pull request nothing
moved for 7 days, is looked at again after its next run.

## When a person takes over

The first three ask [how the task should end](#how-a-task-ends). The fourth asks nothing: a person has the work already.

| Reason | What happened |
|---|---|
| [`follow-up-cap`](reasons.md#follow-up-cap) | **After 3 rounds** of one task: checks, conflicts and a review's findings together. As many as `maxTries` says. [What counts as one](#what-counts-as-a-round) |
| [`follow-up-repeat`](reasons.md#follow-up-repeat) | **The same checks fail again.** The same failures are never sent twice. That holds at whatever commit they come back, and for a conflict too: a branch that still does not merge into the same commit. It is also the reason where a follow-up was given up because [its machine did not come back](triggers.md#which-machine-runs-it): the card then names the machine |
| [`follow-up-item-spend`](reasons.md#follow-up-item-spend) | **The task's limit.** The next round would pass what one task may cost. That is the trigger's `maxItemUsd` |
| [`follow-up-head-taken`](reasons.md#follow-up-head-taken) | **Someone else pushed** to its branch: a person took over. |

It stays that way until a run someone asked for, with a comment, a review or the label, or one that the
[roadmap](roadmaps.md) started, ended on the item; one that a limit refused does not count, and neither does the run after an approval
that its deadline declined, since nobody answered that. Then its push is followed again, with the rounds the task has left.

**Stop following** ends follow-ups for the item until it is taken back. **Follow it again** takes it back, at a cost it names: what
stands at that moment, as far as the last look could tell, and what each follow-up may cost from then on. Where
`maxItemUsd` is exactly what one round may cost, none starts once the task cost anything: raise it above the first run and a round.

A follow-up never merges anything and is never permitted to, not even where its trigger has `mayMerge`. A
[merge grant](merge-grant.md) judges its run as it judges any run of the trigger.

**A conflict is also said on the pull request**, in one comment for each conflict, in mode `on` only, and also while a question
holds the follow-up. While the default branch moves on under the same conflict nothing more is said: one comment for a
conflict, not one for each commit.

## How a task ends

Where the rounds of a task are used, a round found nothing new, or the next would pass what the task may cost, pi-dispatch asks one
question on [the task's page](console.md#how-a-task-ends): **How should this task end?** It is asked once. After the answer the task
merges or it closes, and nothing goes back to pi by itself any more, whatever fails after that.

| Choice | What happens |
|---|---|
| One last round | One paid follow-up for what is left and for nothing else. Where that is a review's findings, the review after it judges [those alone](#the-last-review) |
| Make it smaller | One paid follow-up that takes what is left out of the change, so that the rest can merge. pi shows first what stays and what goes: it asks you where the automation lets it [ask](questions.md), and else writes it as a comment on the pull request |
| Something else | Your lines become what the task [is done by](work.md#when-a-task-is-done), and one paid follow-up works to them |
| Merge it now | No run. Each thing the last review found becomes an issue of its own, or a comment where [the same one is open](work.md#one-that-is-there-already), and so does each test only a person can do that nobody did yet, and the task is ready for you to merge on the forge. A finding about security becomes none: anyone who reads the repository could read it, so it stays on the task's page |
| Close this task | No run. At the next look pi-dispatch closes the pull request and its issue, without merging, with one comment that says so. The branch stays |

- **One is suggested, by a plain rule:** a smaller change where the last round found the same again, else one last round. At the task's
  limit nothing is, since no round is offered there: raise `maxItemUsd` under Follow-ups on the automation and the task goes on with the
  rounds it has left. A task that had its 20 follow-ups gets no round either. A pull request that conflicts cannot be merged as it is.
- **Merging stays yours.** Merge it now merges nothing and turns no [merge grant](merge-grant.md) on. pi-dispatch advises against
  it where checks fail or a finding is about security or safety, and leaves the choice to you.
- **A round goes past the count and past a failure sent before, and past nothing else.** Every other check [above](#before-each-one)
  still stands. The next look sends it. It is dropped when anyone pushes first, when it cannot go, or after an hour, and one that ends at
  its pickup without a run ended nothing either: the question then stands again.
- **What the last round leaves is yours**: merge it, or press Close this task. Nobody asks again.
- **A close is asked of the forge again** at each look for an hour where it did not answer. Where it says no, the task says so with
  the forge's own status, and you close it there or ask once more. It waits while a run of the task goes.
- Someone who puts the label on again, once the pull request ended, starts the task anew with new rounds and a question of its own.

### The last review

The review after One last round gets one line for each finding that round was sent for ("Fixed: ..."), in place of what the task is done by,
and nothing else holds the change back. Anything more it finds becomes an issue of its own, or a comment where [the same one is open](work.md#one-that-is-there-already). A [test only a person can do](#a-test-nobody-ran) that is still open stays open. What the task is done by keeps the marks
its last whole review left. A run someone asks for after that is reviewed as every run is.

### The same change is reviewed once

A round that only brought the default branch in, by a merge or a rebase with no conflict, leaves a new commit with the same change. It
gets no new review: the worker lets git merge the reviewed commit with the new base by itself, and where that is the new commit to the
byte, the verdict it has stands for it ([`merge-review-same-change`](reasons.md#merge-review-same-change)), with what it found. That
needs git 2.38 on the worker's host. With an older one, such as the 2.34 of Ubuntu 22.04, every new commit is reviewed and paid for:
`pi-dispatch doctor` warns of it, and the worker's log says it once (`merge_review_git_old`). A conflict someone resolved, one file more, another model or skill of the review, lines that changed since,
or a verdict from before this release is reviewed as ever.

## Seeing it

The item's [work record](work.md#what-the-record-holds) has `followUps`: what the last look decided and why, what was sent and what
shadow would have sent. `pi-dispatch status --target owner/repo#12` prints it on the worker's host ([its words](#what-the-words-mean)), and
`dispatch_work` gives an agent its words and counts. A follow-up's run is listed on the item with the cause `follow-up`, and its run record says which
round it was: `followUp: { try, of, cause }`. While one waits the item is in the [lane](work.md#lanes) In line; what nothing will be
sent for is in Needs you. The console's [Tasks board](console.md#tasks) says it on the task's card, to every role and with no
check's name: "Fixing 2 failed checks on PR #167" with its round while one runs, what it goes back for and what it waits for
while one waits, and why none goes once a person has it. A stopped one counts in [Needs you](console.md#needs-you), and
[its task](console.md#how-a-task-ends) has what a person can do about it.

### What the words mean

`followUps.state` has a `word` and a `why`. It is null where nothing is wrong with the pull request.

`held`: one is due or on its way, and waits. The looks go on every 5 minutes.

| `held` | What it waits for |
|---|---|
| `in-flight` | the follow-up that was sent waits in line or runs |
| `machine-away` | the follow-up was placed on [a machine of its own](triggers.md#which-machine-runs-it) that is not running. It goes once that machine is back, and never to another one, which could run it twice. With no job in that machine's queue it is given up after an hour, and the task asks a person |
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

`stopped`: a person has it, with one of the [four reasons](#when-a-person-takes-over), `ended` once a person said [how the task ends](#how-a-task-ends), or `person` after
Stop following.
`would` and `would-stop` are what `held` and `stopped` are in shadow, `forge-not-measured` where the forge is why it is shadow.

Once the looks at an item end, a `held` one goes nowhere: the item is on [no lane](work.md#lanes) until its next run.
