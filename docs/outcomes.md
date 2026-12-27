# What became of a run's work

A run that ends well says that the agent finished. It does not say that the work was any good: whether its pull request passed
its checks, was merged, was merged as the agent left it, or was taken back a day later. pi-dispatch follows each run on GitHub
and Forgejo for up to two weeks and writes that down.

It only reads. It asks no model, starts no container and changes nothing on your forge. It is on from the upgrade, for runs that
end from then on: there is nothing to set up, and nothing is read back for runs from before.

## What is kept of a run

One small record a run, in Valkey, as long as the run history is kept (`PI_LOG_RETENTION_DAYS`) and at most 92 days:

| Field | What it says |
|---|---|
| `change` | `pushed`, `none` (the run left its branch as it was, or made none) or `unknown` |
| `before`, `head` | the branch's last commit as the run started and as it ended |
| `pullRequest`, `openedAt` | the pull request the run's branch has, opened by the jobs' own account to the default branch |
| `checks` | how the checks at `head` ended, as counts: `passed`, `failed`, `pending`, `none` or `unreadable` |
| `checksEditable` | whether the change touched CI or review rules, so its checks are not independent of it |
| `review` | the merge grant's review: `approve`, `reject`, `missing` or `none` |
| `delivery` | `open`, `merged`, `closed`, `moved` (merged after somebody pushed more), `none` or `unknown` |
| `mergedAt`, `mergeCommit`, `mergedBy` | when, which commit, and `grant` for pi-dispatch's own merge or `other` |
| `firstPass` | whether it was merged exactly as this run left it |
| `after`, `afterChecks`, `revertedAt` | what followed the merge: `watching`, `stable`, `reverted`, `checks-failed` or `unknown` |
| `looks` | each read: which, when, and whether it got an answer |

No branch name, check name, commit message or title is kept. An empty field was not read yet; `unknown` and `unreadable` mean
that it was asked for and not told. Neither is ever counted as a success, or as nothing.

`GET /api/run?id=<run id>` carries the record as `outcome`, the same for an operator, a viewer and an agent
([the console](console.md)).

## Where to read it

System > Runs > [Outcomes](console.md#outcomes) counts the runs of 7, 30 or 90 days, by project, repository, automation, skill,
model or forge, with the runs behind each number. A run's page says what it delivered; an automation's page, Runs, Home, Spend,
Models, Projects and a project's Overview and [views](project-views.md) each show their part. All count with one reader, so a number is the same on each. `/api/outcomes` gives Outcomes'
numbers as JSON, without a repository or a run ([the console](console.md#spend-zero-touch-and-outcomes-as-json)).

An operator and a viewer read the same numbers and rows. An agent token reads the numbers and the runs, and no repository or
task on Outcomes or in a project's view of it, nor a number narrowed to a repository.

A run's project, automation, skill, model and cost are on the run's own record, which can be gone while what it delivered is kept.
Such a run is "not recorded" in a split by one of those, and a number narrowed to one says that it is at least what it shows.

A run that stopped to ask a person counts as neither completed nor completed with no change: it is not done yet. What it had
changed stands on its page, after what it asks.

## When it looks

| Look | When |
|---|---|
| The pull request and what it changed | as the run ends, or two minutes later for a run on an issue or a pull request |
| Its checks | 15 minutes, 1 hour and 2 hours after the run, until they are done |
| Whether it was merged or closed | 1 and 7 days after the run |
| What followed the merge | 1 and 7 days after the merge was seen |

At most 8 looks and 24 requests to the forge a run. What pi-dispatch already read is not asked for again: the look that keeps
[the task's page](work.md) current, and a [merge grant](merge-grant.md)'s own checks and review. A look waits while the queue is
paused. A run is followed however it ended, also one that failed or was stopped, once its container started. A pull request still
open after 7 days stays `open`.

## What "stable" and "reverted" mean

`stable` is 7 days after the merge with no revert seen and no failed check on the merge commit. A revert is a later commit on the
default branch that names the merge commit in full. GitHub's Revert button names no commit when it takes a merge commit back, so
there the merged pull request's own timeline is read as well: a pull request from a `revert-<number>-...` branch of the same
repository, merged into the default branch afterwards, is that revert. How a forge writes a revert depends on how you merge, so
each way was measured before `stable` is said of it:

| Merged with | GitHub | Forgejo |
|---|---|---|
| Squash | `stable` | `unknown`: a revert merged by squash too loses the commit's name |
| Rebase | `stable` | `unknown`: it does not look different from a squash |
| Fast-forward | not offered | `stable` |
| Merge commit | `stable` | `stable` |

Where it reads `unknown`, a revert that does name the commit is still found, and failed checks are still said. GitLab and Azure
DevOps runs are not followed yet.

A repository on GitHub that writes the pull request's own text into a squash can lose the commit's name in the same way: a revert
made by hand and merged like that is not seen.

## What a week came to

**Outcomes** shows one project's week: how many product tasks finished, what each one cost, and what to change. A project's Overview says it in
one sentence. Nothing is asked of a model, and no title is read: you say once what counts, and the rest is counting.

**What a task was for** is a list of rules in the project's Settings, **What tasks were for**
([`taskKinds`](projects.md#the-file)). A rule names a label, or the automation that did the first run on the task, and one of three kinds:

| Kind | Meant for |
|---|---|
| product | what your users get |
| upkeep | dependencies, security updates, tidying |
| the pipeline itself | tasks that exist because something the agents made had to be repaired |

**New work and repair** stand apart on a project's [Progress](progress.md#the-weeks) page. That changes no count here.

The first rule that fits decides. A task without one is **not sorted**, and never counted as product.

**What counts as a task** is an issue or pull request that a job of the project worked on (an issue and its pull request are one task), or a task
pi-dispatch keeps itself. It finished when its pull request was merged, when it was closed as done, or when you applied its change. One closed
as not planned did not finish. It counts once, in the week it first finished.

**A week** starts on Monday at 00:00 in the time zone of the machine the console runs on, so all your machines close the same week. With a panel
only, each worker uses its own zone. When you change that zone, a few hours at the change count in no week, or in two.

**The cost** is every job of the project that ended in that week, the pipeline's own too, divided by the product tasks. What you paid
and what your plans carried at list price stand beside each other and are never one sum ([costs](costs.md)). A week without a product task shows
its two totals.

**What to change** has at most two lines, each from a count: the automation that most of the pipeline's own tasks came from (two or more, and
more than half), and the open decision that holds up the most tasks of the project's roadmap.

**Who counts it.** An hour after a week is over, or up to a day later while a task was not looked at since (a machine that was off gets an hour after it is back), one worker counts it for every project and keeps a small record for a year. The first time, it does
so for the last four weeks, from the runs that are still kept. A kept week does not change afterwards: a new rule counts from the next week on.

**"At least"** stands before a number that may be too low, with the reason: runs that are no longer kept (`PI_LOG_RETENTION_DAYS`), a run that
could not say what it cost, a task nobody could look at, or labels nobody read. What each task cost says "about" where a task may be missing. Some of this is always so:

- **On GitLab and Azure DevOps labels are not read**, so there a rule on a label sorts nothing. Use a rule on an automation.
- **On GitLab and Azure DevOps an issue closed without a merge request is not seen**, unless the project's roadmap lists it.
- **The runs of the three weeks before it are read** for the tasks of a week. A task whose last run is older is not counted. So keep runs for
  30 days or more: with `PI_LOG_RETENTION_DAYS` under 29, every week says "at least".
- **pi-dispatch stops looking at a task a week after it last moved.** One that is finished later than that is not counted.
- **The worker that counts reads its own `PI_SUBSCRIPTIONS_FILE`** (`subscriptions.json` in its folder where it is unset). Give every worker the same
  file as the console. Without the file a plan's use counts as paid. With one that cannot be read, what was paid is "not known".

## What it learned

When two or more pull requests of one automation in the same folder were reverted or left main red, counting runs that ended in the last 30 days, **Outcomes** says so
under **What it learned**, with the pull requests. It then proposes that a person merges every change in that folder.

- **Preview the change** adds the folder to `person` in that automation's [merge grant](merge-grant.md#low-normal-and-person), and to no other. You
  see the change of the file and confirm it. As after every change of a grant, its record starts again, so it merges nothing by itself until you
  agreed with it often enough ([the bar](merge-grant.md#the-bar)).
- **Not now** hides it for 30 days.
- **An automation without a merge grant** shows the pattern with no button: a person merges its work already.
- It proposes nothing for a folder that a person merges already (by `person`, by the floor, or since the grant does not cover it), and never by itself takes a folder off.

Folder names come from your repositories, so they are kept apart from the rest: for 30 days, for an operator only, never in a log, a run record or
what an agent reads. At most 40 folders of a pull request are kept.

## Limits

- **Somebody has to be able to read it.** The follower reads with the jobs' own credential. Where that may not read checks or
  commits, the field says so.
- **A retried run has no known cost.** The history keeps one record a run, and a run that was tried again, or picked up after its
  worker stalled, has the last attempt's cost on it alone. Its pull request is left out of the cost per merged pull request, and
  the numbers say that a cost is not known.
- **Another host's short history.** The runs of your other hosts are read from Valkey, which may reach back less far than the files
  here. Where it begins after what you are shown, the numbers say that the run history is partial.
- **Losing Valkey loses it.** The records of runs and weeks are kept nowhere else. What is lost is said as a gap, never as fewer runs.

## Turning it off

`PI_OUTCOMES=0` on a worker stops it for that worker's runs. The week is still counted, since it needs only the tasks and what the runs cost; What it learned needs the outcomes. Looks already asked for are still taken.
Each machine has its own setting, so what the others followed, and what was followed before, still shows. Where nothing is kept and the
console's own machine is off, Outcomes and Models say so. Wherever that machine is off, both offer an operator each machine's own setting to turn it on again.
