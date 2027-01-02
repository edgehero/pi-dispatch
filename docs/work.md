# Work items

One piece of work is many runs: the run a label started, the run an answer resumed, a comment's run, a merge review.
pi-dispatch keeps one **work record** per issue or pull request, so every run on it, its cause and what the item cost
so far are in one place (issue #1309).

## What the record holds

The record is kept by the worker in Valkey, one per item, under `work:i:<item>`. The item is written forge first and
in lower case, as the roadmap writes its references: `github:acme/web#12`, `gitlab:acme/web!7`. Every forge here reads
a repository's path without case, so `Acme/Web` and `acme/web` are one item. A [task with no forge](#a-task-with-no-forge) is
`local:<project>#<number>`, and the pages write it `ops-15`: its record holds its runs, their causes and their cost, and no pull
request, no checks and no look.

| Field | What it holds |
|---|---|
| `runs` | The newest 50 runs on the item, newest first: the run id, its flow, the trigger row that started it, its outcome and reason words, whether its container ran, what it cost and why it started (below) |
| `spentMicros` | What every run on the item cost, in millionths of a dollar: the amount the dollar windows settled, or the metered cost where no window applied. Runs past the newest 50 still count |
| `pr` | The item's pull request: its number, `open`, `merged` or `closed`, whether it is a draft, its head commit, a hash of its base branch (never the name), whether it is the job's own (`ours`), when it ended and when it last moved (found, or a new head). Earlier pull requests of the item are listed by number in `prs` |
| `checks` | The head's checks: `passed`, `pending`, `failed`, `none` or `unreadable`, how many passed, failed and are pending, and in what (`check`, or `policy` on Azure DevOps). The names, at most 20 of at most 100 characters, are for operators only |
| `review` | `approved`, `changes-requested`, `none` or `unknown` |
| `mergeable` | `clean`, `conflict` or `unknown`, said of an open pull request only. `baseTip` beside it is the commit it does not merge into |
| `gate` | The merge gate's latest decision on the item: its word (`waiting`, `would-merge`, `left`, `merged`), its reason, its mode and when |
| `followUps` | Where the item's [follow-ups](follow-ups.md) stand: what the last look decided (`state`: `held`, `would`, `stopped` or `unable`, and why), what was sent and what shadow would have sent, and the commit the last run left on the branch. The failed checks beside it (`checks.failing`) are for operators only, as the names are. Since issue #1568 each one sent says how many checks or findings it went back for (`n`), and `end` is how a person said [the task ends](follow-ups.md#how-a-task-ends): the choice, when, at which commit, and what came of it |
| `itemState`, `closedAt` | Whether the issue is open or closed, and when it closed |
| `look` | `capped` when the item is past the looks' bounds, `stopped` when the looks ended (below) |
| `unreadable`, `measured` | Whether the last look's read of the pull request was refused (403 or 404), and whether the forge's review and mergeability reads were measured (`false` on Azure DevOps for now) |
| `openedFor` | On an issue made through [New task](#a-task-made-in-the-console) alone: who confirmed it, when, the forge account that opened it, the labels that start its automation and the run it was started with. Only the worker that opened the issue writes it |
| `since`, `updatedAt`, `lookedAt` | When the record began, its last write and the last look |

A run's cause is one of `start` (the trigger that started the work, or a person's Create task), `answer` (a question or approval answered, or a
reply to a parked run), `expiry` (an approval that its deadline declined, which nobody answered), `comment`, `review` (a merge review of the pull request), `drive` (the roadmap's drive) and
`follow-up` (the worker sent the work back to its own red pull request). It is read from the job itself, never from what anyone wrote.

The record holds no title, no comment text and no branch name: references, run ids, numbers, closed words and times.
The flow is the operator's own name for it.

**The title**, and who opened the item, are kept beside the record, in a key of their own (`work:t:<item>`), for the Tasks
board and a task's page alone. The worker
writes it when a run starts on the item and when a look reads the item in full (not Azure DevOps' for now), and lets it go
35 days after the last write, as the record. A job that waited brings the title of the day it was queued, so a newer one
stays. It is text a stranger may have written, so it is cut at 200 characters,
control and invisible characters go out of it, and the worker's configured secrets are replaced, before it is stored. Who
opened the item is the login its forge gave when a look read it in full: letters, digits, `.`, `_` and `-`, at most 64 of
them. A name of any other shape, as Azure DevOps' mail addresses are, is not kept.
**An operator signed in to the console reads titles and openers, and nobody else**: not a viewer, not `/api/state`, not an agent
token or `dispatch_work`, not the Assistant, and not a log line. An item without one is shown by its reference.

**Who opened it and who replied** (issue #1792) stand in another key (`work:sd:<item>`). It holds when the item was opened, the first sentence of its text, and the newest five
replies, each with who wrote it and its first sentence. A task's own page begins its story with them. An operator reads them and nobody else, by the
rule of the title, and the worker's secrets are taken out before anything is cut.

A look reads the comments once for each change of the item, on GitHub, Forgejo and GitLab. An edited comment leaves no trace on a Forgejo issue, so there they are read again after six hours. pi-dispatch's own comments are left out. Where the forge
kept the list back, the page says that pi could not see the replies. On Azure DevOps nothing is read yet, so the page says nothing of replies.

**What is settled on it** (issue #1568), the answers people gave to the questions its runs asked, is kept beside the record too, in a
key of its own (`work:s:<item>`): each question's first line, the answer, when it was given, and whether it came from the console or the
terminal, from the pi panel or from the forge. It names no person. The worker writes it as it prepares the run that takes an answer,
at most 25 a task and 48 KB in all, and lets it go 35 days after the last run that read it. The item's own runs and reviews get
it ([questions](questions.md#what-is-settled)). An operator signed in to the console reads the words on the task's page, a viewer reads how
many, and `/api/state`, an agent token, `dispatch_work`, the Assistant and a log line hold none of it. What was settled on a job's own pull request
moves to its issue once the look has joined the two.

**Which runs are listed.** Every run on an issue or a pull request, a refusal before it started included, since a
refusal is an answer to someone's request on that item. A merge review is listed on the item whose change it reviewed.
Runs on no item are not listed: a cron run on a repository (until the look finds its pull request), a roadmap's own
jobs, runs in a folder itself, and pi-dispatch's internal runs (grouping questions, drafting answers, a dispatcher's decision, a
model check). An attempt the queue retries, or a run that continues as a recovery, adds what it cost and stays open
until its last record ends it. A record written twice adds nothing twice.

A run on a job's own pull request (a review trigger, a comment on it) is listed with its issue's runs once the look
has joined the pull request to its issue: the runs the pull request's own record held move to the issue, and its later
runs go there. Any other pull request has a record of its own.

## The pull request look

When a run on an item ends, the worker puts the item on its forge's list of items to look at. Every minute each worker
takes a few of those whose time has come and reads, with the jobs' own credentials and only reads:

- the item's pull request: the newest one on the branch the worker named for the issue (`pi/issue-<n>`), open, merged
  or closed, on the issue's own repository. It is the job's own (`ours`) when this worker's identity opened it to the
  default branch, the merge gate's own test; only then is it joined to the issue;
- its state, draft, head and whether it merges cleanly (only an open one says; the base branch is kept as a hash);
- its head's checks, each by its worst result;
- its reviews: each reviewer counts by their latest approval or request for changes, a comment decides nothing, and a
  request for changes from anyone outweighs an approval. The jobs' own identity's reviews are left out;
- whether the issue is open or closed.

Then it writes what it read to the record and sets the next look:

| When | Next look |
|---|---|
| a check is still running, the forge is still working out whether it merges, or the merge gate or a follow-up waits on it | 5 minutes |
| otherwise, while the pull request is open | 30 minutes |
| after an answer the forge would not give (403 or 404) | 1 hour |
| 7 days after the item last moved: its last run ended, its pull request was found or its head changed, its pull request or issue ended | no more looks: `look: "stopped"`; a new run follows it again |

What a look read is then handed to the [follow-ups](follow-ups.md), which may send the work back to its job.

A review or a check is not the item moving: a pull request that waits 7 days for its review with no run and no new
push stops being looked at, and an approval after that is read only once a new run follows it again.

**What a field the forge did not answer reads as.** `unknown` or `unreadable`, never passed. GitHub's reads were
measured against github.com on 12 December 2026 (`worker/test/fixtures/work-lab/github.json`), Forgejo's against Forgejo
14.0.5 on 13 December (`forgejo.json` beside it), and GitLab's against GitLab CE 19.6.2 on 27 December (`gitlab.json`). On
Azure DevOps the look reads the pull request and its checks with the merge gate's reads, and `review` and `mergeable` are
`unknown` until its lab.

**A conflict on Forgejo is said on the second look.** Forgejo answers the same "does not merge" for a conflict and for the
second or so in which it checks the branch again after a push, so the first such answer reads `unknown`, the next look
comes in 5 minutes, and the same answer at the same two commits is a conflict. A draft there always reads `unknown`.

**The bounds.** At most 500 items are followed across every forge, and at most 200 of one project; an item past them
is not looked at and its record says `look: "capped"`. The whole fleet takes at most 10 looks a minute on each forge,
and no look starts while GitHub's hourly budget, shared with the jobs, is under 1,000 calls; when GitHub says the hour
is spent, the looks wait for it. Every read but the find of a pull request and the read of the default branch is sent
with the ETag of the last answer, and GitHub's answer that nothing changed (304) cost nothing of that budget when
measured with one token (whether it holds across the fresh token each minute's looks use was not measured). A look that
keeps failing waits an hour each time. A backlog shows as an old `lookedAt`, never as fresh data.

**The merge gate.** Its decisions also go to the item's record as `gate`. The gate reads the pull request on its own
schedule and the look on its own: the gate's checks count only the checks its branch requires, and in a way that keeps
passing twice, which is not what the record's checks say.

**GitHub's permissions.** The checks are read with Checks and Commit statuses read-only. A GitHub App made before the
merge gate does not ask for them; the worker says so once at boot (`github_app_check_reads_missing`), and until its
installation accepts them every pull request's checks read `unreadable`. See [GitHub](github.md#app-permissions).

## Lanes

Every item the looks follow, and every item a job runs on now, is in one of six lanes, worked out on every read from
the item's facts and what the fleet says runs and waits on it (`laneOf` in `worker/src/work-lanes.mjs`, the one rule):

| Lane | An item is here when |
|---|---|
| Needs you (`you`) | a question or approval waits on it and nobody's answer is being worked on, an [always-on automation's question](residents.md#its-questions) that names it among them; or, with nothing running or waiting on it, its last run could not start for the setup (below), or its open pull request was left for a person by a merge grant in merge mode, or its checks failed or it does not merge cleanly and no [follow-up](follow-ups.md) goes back to its job for that. A task whose rounds ended is here, and asks once [how it should end](follow-ups.md#how-a-task-ends); so is one whose last round left something, or that its forge refused to close |
| Working (`work`) | a job of it runs |
| In line (`line`) | a job of it is queued, delayed, dated or held, and none runs; or its checks failed or it does not merge cleanly, and a follow-up waits to go back to its job; or a person closed the task on its page and pi-dispatch has not yet; or somebody holds the [To do](questions.md#a-to-do) it asked for until a day, whatever its pull request needs |
| Ready to merge (`merge`) | its open pull request is not a draft, and either its checks passed and it is approved, or the merge gate would merge it or waits to. Or a person chose to [merge it as it is](follow-ups.md#how-a-task-ends), and it still merges. A draft is never here, whatever its checks, its review or the merge gate say: no forge merges a draft, and a job may keep its pull request a draft until its work is done |
| In review (`review`) | its pull request is open (a draft too) and nothing above holds |
| Done (`done`) | its pull request merged or closed, or its issue closed with none open, in the last 24 hours |

The rows above are checked in that order, a question first, then a job running or waiting. A To do that is held asks nobody
until its day: its card names the day, and on it the task is in Needs you again. A run, a question or a
waiting job on a job's own pull request counts for its issue, so the two are one card. How long an item has been in
its lane counts from when it was asked (a question from when it opened, however often it was asked again since), its job started or was queued, the merge gate decided, its pull request was
found or last pushed, or it ended; the longest waiting comes first. The Tasks board has two exceptions: Needs you puts
Blocking and High first, as every Needs you list does, and Done has what ended last first. A merge review is not a lane of its own: its item
stays where its pull request puts it. An item in none of them (no pull request, nothing running or waiting, nothing
asked) still shows on its run's page.
The worker writes each item's lane facts with its record (`work:f:<item>`, a few hundred bytes), so the console reads
every followed item in one go. `/api/state` gives each lane's count ([the state API](console.md#the-state-api)), and
`dispatch_work` with no reference gives the lanes with their oldest references and the items waiting for you or being
worked. Home's strip draws them ([Home](console.md#home)), and the Tasks board draws each item as a card
([Tasks](console.md#tasks)); a project's views (#1328) will.

**A question keeps its task here.** An item a question or an approval waits on is in Needs you for as long as it waits,
also once the looks have stopped following it. So is an issue or a pull request that an always-on automation's open question
names in its `item`, also when pi-dispatch keeps no record of it (nothing ran on it since 5.6.3, or ever): its card is then
drawn from the question alone, with its reference, the project its repository is in and since when it waits. Several
questions on one item are one task.

**A run that could not start for the setup.** When an item's last run was refused for a reason a person mends on a
host or in settings (a missing job image, a stopped egress proxy, a secret that does not resolve, a model nobody
configured), or because the trigger changed while the job waited, nothing runs on it until a person acts, so the item
is in Needs you from when it was refused. That holds until a run starts, its pull request merges or closes, the item
closes, or the looks stop, 7 days after it last moved. An open pull request says more than the refusal does, unless it
is red: then a [follow-up](follow-ups.md) refused for the setup is why it stays red, so the setup comes first, before
what its follow-ups wait for or stopped on. The reasons are a closed list (`worker/src/setup-reasons.mjs`): never a
budget or a cap, a pause, a wait that ended, or [`item-closed`](reasons.md#item-closed). Four of them end `failed`,
once the job was tried again or held for a while: a secrets manager that cannot be reached, the two of Podman's network keeper, and a
Podman service nobody restarted. [Run reasons](reasons.md) says what each one means and what to do.

**A first run that still waits is In line.** Its item has no record yet, so it is found by its job: queued, delayed,
dated or held on a lock or a check, when the job names an issue or a pull request. The console reads the waiting jobs
it lists on the System page, so on a queue longer than that list the lanes say they were read in part. A job on no
item (a local or a scheduled one) is on no lane.

**What is on no lane.** An item past the looks' bounds, and one whose looks stopped (nothing moved on it for 7 days)
and that nothing waits, runs or asks on: also one whose pull request is red. Each comes back with its next run.

## When a task is done

A review used to look at the whole change again each time and find something new, so the bar moved while the work went on. Since issue
#1568 a task has a **finish line**, called **Done means**: a few lines that are true once it is done. Its runs work to them, a
[review](triggers.md#a-review-after-the-checks) judges the change by them alone, and what a review finds beside them becomes an issue
of its own, or a comment where [the same one is open](#one-that-is-there-already).

**Who writes it.** The first of these that there is:

| Who | How |
|---|---|
| A person | On the task's page, [Change these lines](console.md#when-a-task-is-done). No run and no edit of the issue changes a person's lines. Emptying the box hands the task back to the two below |
| The issue | A list under a line that reads `Done when`, `Done means`, `Definition of done` or `Acceptance criteria`, as a heading or by itself. New task writes its Done when there. The worker reads the list again at each run on the issue, so an edit of it counts. What stands in a comment or a code block is no list: an issue can quote a template or a log. A task that took such a list before #1837 keeps it until the issue's own list is edited |
| pi | At most 8 lines, on the first run on the issue that finds none, before it changes anything. They count once that run completes, and no run changes them after that |

A list holds at most 20 lines of at most 300 characters. An issue's longer list is not taken, since a line that fell off could hold nothing
back; pi then writes a shorter one from the whole issue. A list mark and a check box before a line are left out.

An issue's list is its author's words, like the rest of the issue. A merge grant never merges for an author who may not write to the repository,
whatever the list says ([what the gate checks](merge-grant.md#what-the-gate-checks)). Read the lines on the task's page before you merge such a change yourself.

**What a run gets.** `doneMeans` in `/job/event.json`, a list of lines, and the same fenced in its prompt as data:

```json
"doneMeans": ["A key gets 60 exports a minute", "At the limit the answer says when to try again"]
```

A run on the task's own pull request gets the issue's. Where there is none, both files are what they always were.

**What a review does with it.** Each thing it finds says what it holds the change back for:

| It finds | What happens |
|---|---|
| A line that is not true, or that it could not check | The change is rejected, and the page marks that line `not true yet` |
| Something that works today and breaks, or that affects security or safety | The change is rejected, though no line asks for it. The review says which of the three it is, and the run's page and the board show that under the finding |
| Anything else | An issue of its own in the same repository, linked under Done means, or a comment where [the same issue is open already](#one-that-is-there-already). The change is not held back for it |

A verdict that does not follow from its findings is refused, and the review has to give another. So an approval holds nothing back, and a
rejection always says for what.

**What proves each line** (issue #1699). For every line that is true the review says what proves it: a test, a check, or where it read it. A line it cannot prove is
not true yet. A review names at most ten things, so on a longer list it may leave a line out, which then counts as not true. The page shows it under the line: "limits.test.ts, 4 tests, at 3fa91c2". The commit is the one the review read. It is the reviewer's
word, for you to look up, and nothing acts on it. This needs a job image with [`reviewProof`](job-image.md); on an older one a line is true without a proof.

**The issue it opens** has the finding's line as its title, and says in its text which review found it, on which change and which task. It is
opened once, with the account that opens a [new task](#a-task-made-in-the-console), and has no label, so it starts nothing by itself: a receiver that signs in as the same account drops pi-dispatch's own events. Where your receiver signs in
as another account that may write to the repository, an automation on opened issues does start on it. A task
keeps at most 20 of them, and the next reviews are told which there are. Where the forge refuses one, or gives no answer, the page
says so and nobody asks again: open it yourself, or look whether it is there. The review is told never to report anything about security this way, since an issue
may be read by people who cannot read the code.

### One that is there already

Before that issue opens, pi-dispatch looks whether the same one is there: in the titles it keeps, then on the forge, by a few loose words. No model reads anything, and it costs nothing.

| It finds | What happens |
|---|---|
| An open issue with the same title, or one that differs in small words alone, by somebody who may write there | No second issue. The finding goes on that one as a comment, and the task's page says `added to api#166, which was open already` |
| One that a pull request fixed | The issue opens and says what was tried, with a test in its Done when |
| Open ones that only look the same | The issue opens and asks: is this the same as #8 and #9? Keep one and close the other |
| Nothing, because the forge did not answer | The issue opens and says that nobody could look. On Azure DevOps this is always so, and one whose title pi-dispatch keeps is named |

A title is the same when every word, number and sign of it is: "Limit > 60" and "Limit < 60" are two, and so are "is not printed" and "notes are printed". Only small words such as "the" and the s of more than one may differ, in a word without a capital. A title that was cut at 120 characters is never the
same as another.

**It is only named, and the new issue opens**, where a comment could do harm or would be lost:

- its words hold the phrase of an [automation on comments](triggers.md), any of them, so they may start it;
- the issue waits for an answer, or pi works on it, so the next comment there may be taken for an answer;
- somebody opened it who may not write to the repository, who can choose any title and close it again;
- the forge refuses the comment.

The same words go on one issue once in 35 days, whichever review finds them. Where the forge gives no answer to the comment, the page says to look there first.

pi-dispatch opens issues by itself in three places: what a review finds, the task that repairs [a broken main](triggers.md#after-a-merge), and a [watch rule](watch.md). The repair says what its earlier ones tried. A watch rule already keeps one issue for each fault. What an
always-on automation proposes, what a goal still needs and a next step in Needs you open nothing until you say so.

**How long.** 35 days after the last run or review that read it, beside the work record. An operator signed in to the console reads the
lines, a viewer reads how many there are and how many were true at the last review, and `/api/state`, an agent token, `dispatch_work`, the Assistant and a log line hold none of them.

**What it does not do.** A list that changes after a review approved a head does not have that head reviewed again. A task that nobody
reviews has its list for its runs and for you, and nothing checks it. A task on a folder has none, and pi writes none on a pull request, for a command, or where one
label starts several runs side by side. A job image from before this release gets the lines and never writes them, and its reviews judge as they did.

## About when a task is done

A task's page says about when it is done (issue #1699): "Done in about 2 hours, today around 17:40". On the board a card at work says "done in 2h",
and the page of a run at work says it of that run.

**Where it comes from.** It is measured, and no model guesses it. A worker looks once a minute at every task and keeps how long it is worked on and when it came to
each step. When the task is done, that goes to the list of its automation, which holds the last 20. A task then has the middle of what those still took from the step
it is at. **Most took** beside it is what half of them fell between, and the **?** names them.

- **With fewer than 5 finished tasks** in that list there is no time, and nothing is late. So a new automation says nothing at first.
- **What does not count** is time that something else holds up: your answer or your merge, quiet hours, a pause, a day it waits for, a plan that is used up, a
  sign-in, a fault. The line in front of a run and the time until a test of main counts, since they go on by themselves. A machine that is away counts too: nobody
  planned that, and the message below is how you hear of it.
- **When it waits for you** the page says "About 3 hours after your answer". When only your merge is left it says "Ready now".
- **A task that was there before you upgraded** shows a time, but its beginning was not seen: it is never late and is in no list.
- **A task that you closed without a change**, or whose runs were all refused before they began, is in no list either, since it says nothing of how long the work takes.
- **When no worker looks any more**, for 5 minutes, the page names no time until one does.
- **On the roadmap** a task keeps the forecast its plan has. The page shows both where they differ by more than a day.

**Later than usual** means longer than the longest of the last 20. The page then says "9 hours, and most take 2 to 5" and names no hour any more. One message goes out,
through [your own script](notifications.md#pi_on_needs_person-when-something-waits-for-you), once for each task whatever happens to it later. You can
[switch it off](notifications.md#the-switches). A task that waits for you does not become late, however long you take.

A run at work compares itself with the last 20 completed runs of its automation, without the time they waited paused for a person. It sends no message of its own.

The list of an automation goes 180 days after its last finished task. Another name, event or skill of an automation begins a new
list; another limit does not. A viewer reads the same times. An agent, `dispatch_work` and the Assistant get none of them.

## A task that is done

The page of a task that is done leads with when that was: "Done on Wed 9 Dec, at 18:52" (issue #1699). Under it:

- **How it got there.** "3 hours after your answer. Merged by ops in #534." The time counts from your last answer, or else from when the task was opened. An answer given on the forge
  is "the last answer".
- **Each line of Done means**, with what proved it, or a cross where the last review found it was not true. A line that no review looked at has an empty circle, and the page says
  so. It is never shown as true.
- **What it took**: its rounds, what all its runs cost together at list price, and each issue its reviews opened for something else they found.

**When it is done.** When its pull request is merged. Where [main is tested after a merge](triggers.md#after-a-merge), it is done once main works with it, and until then the page says "Merged, and not
done yet". Where pi-dispatch does not know what main said of it, the task keeps its steps too. So does one whose issue is still open, or was opened again, and the page says that: close the issue where the task is done. An issue without a pull request is done when it is closed as completed. GitLab and Forgejo keep no reason for that, and the page says so. A task that was dropped keeps its steps, with
where it stopped. A task on a folder is done when you apply its change.

**Who merged it** is read from the forge at the look that finds it merged, and kept as long as the task's record. A merge by its [merge grant](merge-grant.md) says so, where the grant merged that very pull request. Azure DevOps is not asked, so there it says "Merged" alone.

A viewer reads when it was done, how many lines were true and what it cost, and neither the lines, their proof nor who merged. An agent, `dispatch_work` and the Assistant get none of this.

## A task made in the console

**New task** in the console ([how it looks](console.md#new-task)) opens an issue and starts one of your automations on it
(issue #1358). It needs a project in `projects.json` with a repository on a forge, and to start anything a label trigger
for that repository. A roadmap is not needed.

The console reaches no forge. When you press the preview's button it keeps what you asked for in Valkey for 5 minutes, and a worker that holds the
project and the forge's credential takes it. When no worker takes it in time, nothing is made and the page says so. The
worker then, in this order:

1. opens the issue with pi-dispatch's own account, with your title, your text and your Done when lines, as you wrote them
   (a character nobody sees in one is refused with its name, since pi would read more than you did);
2. writes on the issue's work record who it was opened for (`openedFor`);
3. puts the automation's job in line, as its label would;
4. puts the automation's label on the issue.

The job is the automation's own: its skill, model, limits, project, locks, pause windows and budgets apply as they do to a
labelled issue, and it is read again when it is picked up. What you changed for this one task (model, turns at most, skill,
image) changes nothing in the triggers file. Such a run is not the one the file describes, so it leaves its pull request to
you: pi merges nothing itself, no [merge grant](merge-grant.md) covers it or a later run on the same issue, and it gets no
[follow-ups](follow-ups.md). Running it again from its run page runs the automation as it is then, without your changes.
A later start of the automation itself on the same issue is its own run: where it has `run.mayMerge`, that one may merge.
With nothing changed, who merges is what the automation says: the page and the preview name it.

**Only open the issue**, or Create task with **Let pi start right away** off, stops after the first step: no label, no job.

New task does not offer an automation that is switched off, that starts several runs at once (`replicas`), that runs a command of pi's, that
starts on a date, or whose label another automation above it in the file takes first. The page names each with why.

### A task that looks like one you have

While you write a new task, New task looks for tasks of the same project that say the same (issue #1698). Half a second after you stop typing it shows at
most 3 of them under your words, open and closed. With none, nothing is there. You can always go on: it stops nothing, costs nothing and no model reads it.

- **What each says**: what became of it, and why it is there. "Fixed 18 days ago in pull request #503. Both say export, button and files." One that was closed as not
  planned says who decided that, when, and why, which GitHub alone keeps.
- **Where it looks**: the titles pi-dispatch keeps, for 35 days after the task last moved, and the issues of up to 5 of the project's repositories on GitHub, GitLab and Forgejo, the one you
  picked first. A worker with that forge's credential asks. When one does not answer within 4 seconds, or takes few more questions this hour, the page says so and shows what it knows itself. It
  also says how many repositories were not asked. Azure DevOps is not asked yet.
- **What leaves pi-dispatch**: a few loose words and names of files, to the forge that has the project already. Never a sentence, and it is in no log.
- **Not the same** takes them away, for as long as this form stands in your tab.

**Add this to it**, on an open one, puts your words on that issue in place of making a second task. The preview shows the whole comment as it will be written, by pi-dispatch's own
account, whom an `@name` in it tells, and what starts. That is the [automation that listens to comments](triggers.md) on that forge, with its own model, limits and budgets, as if somebody had
written its phrase there. Your words need no phrase.

**From a To do**: [Make a task of it](questions.md#make-a-task-of-it) on a To do opens New task with its words, and the To do names the task you make or add to.

The task keeps its own **Done when**. pi reads the lines you add with it, and no review goes by them: change the list [on the task's page](#when-a-task-is-done) where they should count.
On GitLab a line that begins with a command, such as `/close` or `/assign`, is refused, because GitLab would carry it out. A path such as `/api/health` is none.

Only the comment is added, and nothing starts, when:

- no automation listens to comments there, or it is off, runs a command of pi's or starts several runs at once;
- pi works on the issue or its pull request, or a run of it is in line;
- a run on it began less than 10 minutes ago, as with any comment there;
- somebody is asked something on it. Your words are no answer to that: answer it on its task.

The next run on that issue reads the comment. Your pictures go with it, after those the task has, 4 in all.

**It came back**, on one that was fixed or applied to its folder, shows what was tried and what pi gets with the new task. **Use this** takes that along, and **Make it without** takes it off again:

- The new task's text gets a part **It came back**: a link to each old task and its pull request, with the day it closed. No title goes in it, since anybody may have written one.
- **Done when** gets one line more: "A test fails without the fix and passes with it." You can change it.
- pi reads first what was changed then. From the second time on it is told to look for the cause first, and to say why the earlier changes did not hold.
- **The third time** the preview asks you: let pi look for the cause, or only open the issue. [A task on a folder](#a-task-with-no-forge) has no issue to open alone, so there the preview says that it is the third time, and Cancel makes nothing.

pi-dispatch counts this for a year. The next time it comes back, all of what was tried is there: "Came back twice since 3 Oct".

**On [a goal](console.md#a-goal-as-several-tasks)** each of its tasks is looked at by itself. An open issue of the same repository can take the place of a task: **Use** puts that task's words on it as a comment, and no issue opens for
it. It gets the task's place on the roadmap, and other tasks can wait for it. Nothing starts from that comment. **It came back** works as above, but for the third time: a goal places its tasks and starts none
itself. Where drive's real starts are on, the preview says that drive starts that one too.

Where your text has a **Done when** of its own, the line goes at the end of that list. On a goal each line there gets a list mark, since pi reads only a list.

### Pictures with a task

A new task takes up to 4 pictures (issue #1697), of a fault, a sketch or a page as it should be. Paste them, drop them on the form, or press **Add a
picture**, which on a phone can take one. Under each you can say what it shows, in up to 200 characters. [A task on a folder](#a-task-with-no-forge) takes them
too, and so does each task of [a goal](console.md#a-goal-as-several-tasks).

- **Who sees them**: pi, in every run of the task and of its pull request, and operators, on the task's page. A viewer and an agent's token read how many
  there are. The forge gets none: its issue says how many came with the task and that they stay in pi-dispatch, with a link to the task where
  [`PI_CONSOLE_PUBLIC_URL`](artifacts.md) is set. Who follows that link signs in first.
- **What pi gets**: each as a file, `/job/task-picture-1.png` and so on, named in its prompt with your words under it. What is written in a picture is data
  to pi and no instruction. Any job image will do. A model that cannot look at images is told so, and has to say so in what it reports.
- **What one may be**: JPEG, PNG or WebP, at most 2 MB. The browser first makes one of more than 2000 pixels on a side smaller. The place, the
  device, the time and every other hidden field are taken out. What the picture shows stays: look for a name or a key in one before you add it.
- **How long they are kept**: an hour while no task has them, a day once pi drafted from them, and then 35 days after the task's last run, in Valkey. They and the
  [photos of a To do](questions.md#a-photo-in-the-report) take at most 100 MB together. A full store refuses the new one and drops none.
- **One that is gone** is named by the preview, and nothing is made without it. A run whose pictures cannot be read waits and is tried again, and one whose
  pictures are gone runs and is told which.
- **The same words with other pictures** are another task, and another draft.

**A draft of a task with pictures** may cost up to $0.15 in place of $0.05, which the button says as soon as there is one. If you set
`PI_TASK_DRAFT_COST_USD`, that stays the limit for both. pi sees as many as fit, the first ones first, and the draft says how many it saw and why no more: the limit, a model that
cannot look at images, or a job image without [`taskDraftPictures`](job-image.md). The run gets them all.

### Give a task something

A supplier answers your mail, or somebody sends a price list for a task that runs already. Put it on the task (issue #1895): open the task, then **What it was
given** under The rest of it, or drop the file anywhere on that page. Paste the mail, add files, and say under **From** who wrote it. Then choose:

- **Add it, pi goes on** starts the automation that listens to comments in that repository, as a comment there would. The preview names it and the most it may
  cost. Nothing is written on the issue.
- **Only keep it** starts nothing. The next run of the task reads it.

Where pi works on the task already, where it waits for an answer, and where no automation starts on a comment, nothing starts from it: the preview says which, and the
thing is kept. A task on a folder and a pull request only keep it. A task that is done takes nothing, and neither does an issue that pi never worked on.

- **What it takes**: a text of up to 20,000 characters, and up to 10 files of any kind, each at most 10 MB and 25 MB together. A longer text becomes a file by itself, cleaned the same way. All that one
  task was given is at most 50 MB and 40 things.
- **What is left out of a pasted text**: the lines on top of the mail, the mail it answers, mail addresses and phone numbers. The preview says what went, and whose words they are: the sender's name, or the site their mail comes from. **Leave nothing out of the
  text** keeps it whole. A text or a text file with a password or a key in it is refused: add that as a [secret](secrets.md), so that pi can use it without reading it.
- **What pi gets**: the text in its prompt, between marks that say whose words they are, and each file in `/job/given/`, which it can read and not change. Words of somebody else are data
  to pi and give a run no right: a new site, a permission or a payment in them still takes your yes. What stands in a file is data too, also when you wrote it: write with it what pi should do. Every later run of the task gets it too, and a run of its pull request.
  A run of a pull request from a fork gets none of it, and is told so. An automation that runs a command of its own finds it in `event.json`.
- **Who sees it**: operators and pi. A viewer and an agent's token read how many things there are. **Also put the text on the issue** writes the text there as a comment, without addresses and
  without files, for everybody who can read the issue.
- **Where the files are**: on the disk of one machine, under `.given/` in its [files store](artifacts.md), and never in Valkey or on the forge. A machine without that store takes words alone. If that
  machine is off when a run needs the file, or its disk is not mounted, the run waits and the task's page says for which machine. Start it, or take the file away. Do that too where the machine was
  built anew and the file will not come back.
- **How long**: as long as the record of the task. **Take it away** deletes it at once; what earlier runs made of it stays. A run that was asked for with it and that no machine took yet does not start.
  A file you sent and gave to no task goes within the hour.
- **A picture** (PNG, JPEG, WebP) is written anew without its hidden fields, such as the place. **Any other file is kept as it is**, a GIF too, also with the name of its author in it. pi-dispatch opens none: the page offers
  it as a download only. It does not look for viruses either.

If its run did not start, the task's page says why, with **Try again**. Nothing is given twice.

### A draft by pi

You can let pi write the task from your words: **Draft it** in New task. It is a small paid job with a cap of its own, $0.05, and
it starts nothing. With [pictures](#pictures-with-a-task) the cap is $0.15. What it hands back fills the form: a title, a text, Done when, and one of the repository's automations. You
change what you like and press Create task yourself. What you set meanwhile stays set: the start, the options, the automation and the repository.
Where pi finds no automation that fits, none is picked, and nothing starts before you pick one. Options you had set wait for the one
you pick. Where pi suggests another automation than the one you set options for, yours stays, and the page says so.

**What pi gets.** Your words, the pictures you added, the list of files and the README of the one repository you picked, at its newest commit, and up to three files at a time
that it asks for by name. Not the other issues, not the history, and no token of the forge. It has no tool at all: the runner reads the files for it. What a file
says is data to it. An `AGENTS.md`, a `.pi/SYSTEM.md`, a skill or a package of the repository is no instruction there and nothing of it runs. Nor is your own [overlay](global-pi-overlay.md) in it: its house style holds in the run, not in the draft.

**Keys in the repository stay out of it.** A file that holds secrets by its name is never read or named to pi: `.env` and its kind (not
`.env.example`), `.envrc`, `*.pem`, `*.key`, `*.p8`, `id_rsa` and its kind (not `.pub`), `.npmrc`, `.netrc`, `credentials`, `credentials.json`, `*.tfvars`, `*.tfstate` and a few more; source such as
`credentials.ts` or `id_map.ts` is read. In everything else pi
gets, the file list and the README too, what has the shape of a key or a token is taken out first. The draft then says that
something was kept from pi, not what. A key in a shape nobody knows, in an ordinary file, is not found: take it out of the repository.

**Where your words go.** To the deployment's model, which the page and the preview name before you press. Words that hold a key
of this deployment, or something shaped like a token, are refused and sent nowhere. So are words with a character nobody sees, which the refusal names: the
preview shows you all that is sent.

**What it costs.** The whole cap is held in your [dollar windows](costs.md) before the first call and given back down to what it
used. `PI_TASK_DRAFT_COST_USD` changes the cap, up to $1.00, and 0 turns drafts off, with [new steps for a request](questions.md#ask-pi-for-the-steps). Set it for the worker and the console: the
console says it, and where they differ the lower one holds. It counts on the project and on the repository it reads, as a run of theirs does:
on their dollars, and as one of their runs a day and of the deployment's. Their [pause windows](pause-windows.md) hold it too. How many run at once there does
not, since you are waiting for it.

**Which model.** The deployment's default one. Not every model can write a draft for $0.05: with `claude-opus-5-5` one can cost $0.07. The page
then says what it needs instead of the button, and nothing is started or spent. [Which models fit](costs.md#a-draft-of-a-task).

**Bought once.** The same words with the same pictures for the same repository are one draft for an hour: press twice, reload, or ask in another tab and
you get the one there is. You can ask for another once you see how that one ended. Nothing asks again by itself. When its
machine stops halfway, the page says that nobody knows how it ended, and its whole cap counts as spent. At most 4 drafts wait or
run at once, and 50 a day (UTC), over the whole deployment.

**What pi wrote is text to read.** It is refused whole when it is not in shape. Where it names an account, or says something that
would close an issue, the page says so beside it, and the preview of Create task says it again. A pull request that repeats
"Closes #12" closes that issue when it is merged.

**How it ends**, besides a draft: stopped by you, at its cap, no room in a limit, no machine within 10 minutes, the model, the job
image or the repository not usable, or no draft at all. Each says what it cost and leaves your words where they were. Its run is
in System, Runs as any other, without your words and without the draft.

The draft and your words are kept for a day, in Valkey, and any operator who has the address can read them. Its pictures come with it, for as long as
[they are kept](#pictures-with-a-task). A worker needs a job
image that declares [`taskDraft`](job-image.md).

**On a folder** it is the same job for [a task with no forge](#a-task-with-no-forge). pi gets your words and the files of the folder's last
commit. What you have not committed is not read, so none of it is in a draft. In place of an automation it picks one of the folder's skills that
may be started from here. Only the machine that has the folder takes it, where a run may start in that folder too
(`PI_DISPATCH_RUN_ROOTS`), and within 10 minutes, or nothing is spent. pi is told the folder's name, never where it is.

### Let pi draft a goal's tasks

**Draft its tasks** on New task's second tab lets pi write the tasks that lead to a goal (issue #1707). It is a small paid job like
[a draft of one task](#a-draft-by-pi), and only a person's press starts it. It opens no issue and starts nothing: its tasks fill the form, you change what you
like, and **Create 4 issues**, or as many as there are, is yours.

**What pi gets.** The goal in your words, its day, today, and of the first 5 of the project's repositories the names of the folders and the start of the README, at the newest commit.
No other file, no issue, no history and no token of a forge. It has no tool. What a README says is data to it. What has the shape of a key is taken out first, and a goal that
holds one is refused and sent nowhere.

**What comes back**: up to 8 tasks, each with a title, one of those repositories, what it needs first, a text with Done when, and how many days pi thinks it takes. They are held to what
the form is held to: a list that does not read whole is no draft. The days are a guess, for the drawing alone.

**What it costs.** Up to the cap of a draft (`PI_TASK_DRAFT_COST_USD`, $0.05 where it is not set, 0 turns both off), which the button names. The whole cap is held first and given
back down to what it used. It counts on the project, as a run on its first repository does.

**Bought once.** The same goal with the same day and repositories is one draft for a day, whoever asks, until you ask for another. At most 4 wait or run at once, and 20 a day (UTC), over the whole
deployment. **Stop the draft** ends one, and what you had written stays. The goal and the tasks are kept for a day, for any operator who has the address.

A worker needs a job image that declares [`planDraft`](job-image.md). An older image or worker spends nothing, and the page says so.

### One press, one run

- **The forge is asked once.** When its answer is lost, or the worker stops while it waits, the page says that it is not
  known whether the issue was made, and nothing asks again by itself. Look on the forge first. A refusal of the forge says
  its HTTP status and that nothing was made.
- **The job is added under an id that follows from what you confirmed**, so adding it twice adds one. When the worker stops
  between the issue and the job, another one finishes it, within 10 minutes. After that the page says that the issue is
  there and its run was not started: put the label on to start it. Any worker says so, also one that does not hold the
  project or the credential.
- **The issue's work record decides whether the run starts.** Before a worker says that the run was not started, it takes the run
  off that record, and no worker that comes back late puts it there again. The task's job asks the record when it is picked
  up. One whose run was given up ends [`task-not-started`](reasons.md#task-not-started), before any credential, and costs
  nothing; one that began first is never called not started. A record that cannot be read holds the job back instead.
- **The label you put on then always counts,** and starts the automation as it is at that moment. Where the given-up job still
  waits in line, your label may join it, as any second request for the same work does. That job never starts, since it was
  made before the automation changed and holds the choices you gave up with it; when its turn comes the worker puts a job of
  your label's own in line in its place, unless the issue closed after you put it on.
- **The label goes on last and starts nothing.** A receiver that signs in as the same account drops pi-dispatch's own events.
  One that signs in as another account sees the label, finds the run already there, and adds none; an event that comes later
  still ends [`task-already-started`](reasons.md#task-already-started), and costs nothing.
- **A person who puts the label on first** keeps their run: the task then has that one, and the page says so.
- **The same words for the same repository are one task for 30 minutes**, whoever confirms them: a second tab and a second
  press find the first one, and the page links it. How a run is started makes no difference: the same words with other
  options, or with only the issue opened, are the same task.
- **Every age is read from Valkey's clock**, never a worker's or the console's own, so a host whose clock is off ends nothing
  early.

### Who may

A signed-in operator, after a preview, on a console that takes changes. No viewer, no agent token, no tool of the Assistant
and no kept page can make a task this way ([why](../specs/constitution.md)). Each confirm is in the
[audit log](console.md#the-audit-log) as `task-create`, with the repository and never your words.

**On Azure DevOps** the work item is a `Task`, made and tagged from the documented API, which nothing here has tried on a
real organisation yet (#1253). The preview says so. An answer that does not name the work item starts nothing. A title
holds 255 characters there. A label the project does not have yet is made as a new tag, which needs the project's **Create
tag definition** permission (Contributors have it unless someone took it away); without it the run is in line all the same
and the page says that the label was not taken. An event of Azure DevOps names an account by its address alone, so the
worker keeps a digest of its own account's address beside the work item, never the address, and tells its own label from
someone else's by that.

## Start an issue that is there

An open issue of a project's repository that its roadmap or a goal holds, and that nothing has started, says on its page, under **Before it starts**, what starts it, what it waits
for and where it stands on the roadmap. **Start it** starts an automation on it from there, so you need not put the label on at the forge. Where several
automations can take it, you pick one. The run is the automation's own: its skill, model, limits and permissions, with
nothing to choose. For a run with choices of its own, use [New task](#a-task-made-in-the-console).

1. The preview says which automation, on which models, the most it may cost, the label the issue gets and who may merge. It also says what the
   issue still waits for, and that Now is full where it is. Neither holds it back.
2. After Confirm a machine that holds the project reads the issue as it is then, puts the run in line and puts the label on last. It has 5 minutes to
   take it, and after that nothing starts.
3. The page follows it. It says why nothing started: the issue is closed, a run worked on it before, a label on it keeps the automation away or starts
   another one first, something works on it already, the automation changed or is off, or the forge did not answer. When a run of the same automation ended there a moment ago, it says from when you can press again.

When a machine stops just as it adds the run, the page says that it is not known whether it is in line. Look at the task before you press again. If only the
label could not be put on, the run goes on all the same.

Whoever wrote the issue, you are the one who starts it. Its author gets no rights by it, so follow-ups still ask whether that person may write to the repository. Who may press is
the same as for [a new task](#who-may), and the audit log has it as `task-start`.

The same button is on the item's own page on the [Roadmap](roadmaps.md#the-roadmap-tab), and on a plan beside each of its tasks that nothing started. Where a
plan's task can be started in several ways, the plan leads to its page. A plan has no such button while drive starts the project's tasks.

## What comes next

After you answered, a task's page names the next request that waits for you, by the order of Home, so you need not go back to a list. It says
how many wait after that one. A task that is done names the goal it was for, and what is left of that goal.

## A task with no forge

A project whose members are folders has no issue to keep a task in, so pi-dispatch keeps it (issue #1358). An operator makes one in
**New task**: a title, what should happen, what is then true, and which of the folder's skills pi works with, or lets
[pi draft it](#a-draft-by-pi). The task gets the
project's next number, `ops-15`. A number is never given twice, also when two people press at once or a task was dropped.

**The run never changes your folder.** The machine that has the folder makes a copy of its last commit, and pi works there. Tick
**Copy its uncommitted work in too** and the copy holds that work as well, at most 5,000 files and 512 MB. The form and the preview name
the files that go along and the ones that stay, up to 50 of each, and count the rest. Exactly what the preview named goes along: where one
of those files changes before the copy is made, another comes or goes, or the folder gets another commit, nothing is copied, nothing is
spent, and the task says so. Run it
again shows what is there now. Where no machine can say what would go along, nothing can. What stays out:

- what git ignores, by the folder's `.gitignore` files, its repository's `info/exclude` and your own list (`core.excludesFile`, or
  `~/.config/git/ignore`);
- a file that holds secrets by its name, ignored or not: `.env` and its kind, `.envrc`, keys and certificates, `credentials*`, `.npmrc`, `.netrc`,
  `*.tfvars` and `*.tfstate`. A key in a file with an ordinary name is not seen, so read the names;
- a file you told git not to look at (`git update-index --skip-worktree` or `--assume-unchanged`), as many keep a local password in one;
- a symbolic link, and a repository of its own inside the folder.

Where one of these is in the last commit too, what you changed in it stays out and the copy has the committed version, as in every run. The
form and the preview say which.

The copy has no remote, no history and no way back to the folder.

**What it needs.** A git folder with a commit, the top one of its repository or a worktree of it, in a project of `projects.json`, on a
machine whose worker lists it there too. The run is held to what `dispatch_run` and a local trigger's Fire now are held to, by that
machine and at that moment:

- the folder is under `PI_DISPATCH_RUN_ROOTS`, which is empty unless you set it, so no run starts until you do;
- the skill is in the last commit and says `ai-trigger: allow`;
- the hour has a start left (`PI_DISPATCH_RUN_PER_HOUR`, 3 unless you set it).

New task asks the folder's machine for all of this as you open it, and says what is in the way. A machine that does not answer is
waited for: 5 minutes after your Confirm the task says that none took it, and nothing was spent. The folder's and the project's
[limits](scoped-limits.md) and [pause windows](pause-windows.md) count the run as any run there. It waits for no job that works in
the folder itself, and keeps none out of it.

**What pi changed waits for you**, in In review on the board. The task's page has what pi says of it, how many files it changed,
and **See the change**: every file and its lines, read from the folder's machine as you open it. Then:

- **Apply to the folder** writes it there, after a preview. It is all of it or nothing. Each file must still hold exactly what pi
  started from; where one does not, nothing is written, the page names it, and the change stays kept. The preview belongs to what
  it showed: a folder someone saved in before your Confirm asks for a new one. Nothing is committed: `git status` shows it, and
  committing is yours.
- **Run it again** gives pi your words, up to 4 KiB, and starts a paid run: from what the last one changed, on the machine that keeps that change, or from the folder's last
  commit, and with the folder's uncommitted work if you tick that. Where a change does not fit because of work you have not committed, tick that and take **Go on
  from what the last run changed** off: pi then starts from the folder as it is. A run from the last commit would meet the same file.
- **Drop it** throws the change away and ends the task. Nothing brings it back. What an Apply copied of your own files is no part of
  that: the preview says what stays, where and until when.

**pi may ask you something first** ([questions on a folder's task](questions.md#on-a-task-on-a-folder)). The question stands on the task, and nothing is posted anywhere. **Hours its sandbox waits for your answer**,
in New task and in Run it again, says how long pi's sandbox stays as it is: 24 at most, and 0 closes it at once. New task starts at 1 hour, and Run it again at what the task has. It holds no job slot meanwhile, but it does keep its memory. An answer after
that starts one more paid run, with what pi changed so far.

A run that stopped halfway leaves what it had changed by then, said as that. Files that git ignores are left out of the change.

**Your own work is never lost to an Apply.** Before it writes, it keeps every file it replaces, deletes or changes the run bit of that is
not in the last commit as it stands: byte for byte, with its mode and its time. Where that cannot be done, for want of room on the disk or
over 512 MB, nothing is written and the page says so. The preview names these files, the first 12 and then a count, and so does the task once
it is applied, with the size of the copies where that is over 100 MB. They are kept for 7 days, with **Put them
back**: a preview and a Confirm of its own, after which the folder is what it was before the Apply. Your files are back, what was
committed is as it was, and the new files the Apply added are gone. A new file you went on in since is yours: it stays, and is named. It is
all of it or nothing here too, and once: where one of the other files changed since the Apply, nothing is written over it, and the page
names it and the place your files are in. A file that is as your last commit has it, because you took it back with `git checkout .` or committed what you wrote since, is no such change: it
is written over, the preview names it first and says so, and git has it. Once they are back, the task's card, its page and its story say so. What you save in the folder while an Apply writes is
yours as well: it stays, the Apply is taken back, and what the file held before is kept and named. So is what a
program that had a file open still writes in it until the Apply is done: the folder has the new file, and what the program wrote is kept and named.

**Close what keeps a file open first**, a server with its log or a program with its SQLite file. Such a program writes on in the file it opened,
under whatever name, and what it writes while the Apply is at that file can be lost. The preview says so where a `*.sqlite`, `*.db` or
`*.log` is among the files that change.

The copies are on the folder's machine, in `.folder-changes/.kept/` under the [artifacts folder](artifacts.md), for its worker's account
alone, never in the folder and never in Valkey. `kept.json` says which file each number is. **Only the 7 days take them**: not a Drop, not a
project that goes, not a task that Valkey lost, and not an Apply that was taken back, whose copies stay as long though the folder holds
your files again. Where those are over 100 MB the task's page says how many, how large, where and until when. The 7 days begin when the page tells you of them, so a machine that was off in between takes nothing early. After that the
task's page says that they were kept until then.

**What Apply never does.** It runs nothing: no hook, no filter, no merge driver and no command of the folder's git config, and it does
not use `git apply`. It writes no symbolic link and follows none, writes nothing below `.git` or in a repository inside the folder,
and nothing outside the folder. A change with such a file in it is shown and can never be applied: run the task again and say so.
When a write fails halfway, or the machine stops in it, everything is put back as it was, at once or when its worker starts again,
and the page says so. That machine goes by what is on its own disk, whatever Valkey still knows of it. While it writes there is a folder
`.pi-dispatch-<number>` at the top of yours, which is gone again when it is done. While a job works in the folder itself Apply says that
and writes nothing.

**Pressed twice** it is one task, one run and one Apply, from two tabs, two people or two consoles: each press is one step on the
task, and the second finds it moved on.

**Who sees what.** An operator signed in to the console reads the task. A viewer, an agent token, `dispatch_work` and `/api/state` get
its number, its lane, its runs and their times, and how many files of yours were kept: no title, no words, no path of the folder and no
file names. No job data and no log line holds your words, and pi's own secrets and this worker's are taken out of what pi writes to you.

**Where it is kept.** The task is in Valkey (`tasks:folder`), while it is open and then 35 days, as its work record. What pi changed is
on the folder's machine, in `.folder-changes` under the [artifacts folder](artifacts.md), for its worker's account alone, and goes when
the task is applied or dropped; what an Apply kept of yours stays 7 days. At most 200 tasks are open at once, 50 in one project.

Follow-ups, merge grants and the roadmap's drive are about pull requests, and a folder has none.

## Closed items stop costing

A job can wait a long time: in the queue, for its date, for a pause window to end or for a lock. When its issue or pull
request closes meanwhile, the work is usually done, so the worker drops the job when it picks it up: it ends
[`item-closed`](reasons.md#item-closed) before anything is checked, minted, cloned or spent. A merged pull request counts
as closed, and so does an item that was deleted. Nothing is posted on the item; the run is in the runs list and on this
record with its reason, and the item leaves In line at once. A job that already runs is left alone.

Only an item that closed **after** the job was last asked for drops it: a comment, a review or a label on an item that is
already closed starts its job as always. Such a request often makes no job of its own, because an older job for the same
work still waits; the worker then remembers when it was asked on that older job, which starts. [Closed
items](triggers.md#when-the-item-closed-first) lists every job that is never dropped.

The worker reads the item once to decide, and never drops a job on an older answer. A look that saw the item open in the
last 5 minutes saves the read, and so does the worker's own read for the same job. When the forge does not answer, or does not say, the job starts as before and the worker
log says why (`item_state_unknown`): `read-failed`, `no-state`, `close-time` (the forge gave no time for the close) or
`ask-time` (Valkey did not say when the job was last asked for). A 404 is a `read-failed` too, unless a look read the item
before: a forge gives the same answer for an item the worker's credential may not see. Azure DevOps work items always
answer `no-state`, since their closed states are named by each project's process, so a job on a closed work item still
starts.

A job on an issue that is still open starts, also when that issue's own pull request merged or closed: an open issue
usually has work left.

## How long it is kept

35 days after its last write. Every run and every look writes it again, so an item still being worked on keeps its
record; one that closed, or that nothing touched for 35 days, lets it go. The value is `WORK_KEPT_MS` in
`worker/src/retention.mjs`.

## Reading it

**On a run's page**, the [This work](console.md#this-work) panel shows the record of the run's item, for an operator and
a viewer alike, with no check name.

**From an agent or the Assistant**, `dispatch_work` reads it by its reference (`github:owner/repo#12`,
`gitlab:group/project!7`, `local:ops#15`): the record without check names, and beside it the panel's own sentences for the same facts.

On the worker's host:

```sh
pi-dispatch status --target owner/repo#12
```

The one JSON line gains `work`: the item's record on each forge that holds one (normally one; a repository of the same
path may exist on two forges). `work` is `[]` when nothing was recorded. When the store did not answer in time, or a
record was written by a newer release, the line says `workUnavailable` with a code instead, never an empty list that
reads as no work.

## Upgrading

The record is new state in Valkey: see [upgrading](upgrading.md#work-records-1309). Workers of an earlier
release write no record and look at nothing, so in a mixed fleet an item lists the runs that ended on upgraded workers
only, and only upgraded workers look at pull requests. Workers up to 5.6.3 also start a waiting job whose item closed
([upgrading](upgrading.md#a-waiting-job-whose-item-closed-is-dropped-1309)).
