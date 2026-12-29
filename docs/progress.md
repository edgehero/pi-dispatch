# What works in a project, week by week

pi-dispatch counts tasks, cost and goals. **Progress** answers another question: what can this project do now, and what stopped
working. You name the parts of the project once. From then on each part has a state, and every week keeps the states, one picture, one
sentence, where the work went and how often it asked you.

No model says how a project does, and no part ever works because an agent said so.

## Name the parts

Open a project, then **Progress**, then **Name the parts**. A part is something the project does, such as *Sign in* or *Checkout*. 5 to 10
is a good number, and 10 is the most.

| Field | What it is |
|---|---|
| Name | What you call it, at most 40 characters |
| What the test checks | One line that tells the [test of main](triggers.md#after-a-merge) what to try, such as `sign in with an existing account` |
| Label | A task with this label belongs to the part |
| Files | A task whose pull request changes one of these paths belongs to the part, written as a [merge grant's paths](merge-grant.md) are |
| Repository | Only where the project has several and the part lives in one |
| Check | Only where the repository's own checks are the test: the name of the check that says whether this part works |

A part needs a label, files or both. With both, either is enough. **With files alone a part shows Not started until a pull request changes
one of them**, since an issue does not say which files it is about.

Every change has a preview and an Undo, and is a person's alone: no agent and no tool can make one. A new name keeps the part's history. A part
that you remove keeps its past weeks.

The parts are in [`projects.json`](projects.md#the-file) as `progress`.

### Let pi propose them

Press **Let pi propose them**, or **Let pi propose parts** beside a list you have. The preview says which model, the most it can cost ($0.05 unless you
[change it](work.md#a-draft-by-pi)) and what is read. Confirm queues one small paid job.

pi reads the names of the folders, the labels and the start of the README of the project's repositories, five at most. It reads no other file, and no folder on a machine.
A label or a folder that is not there is left out of what it hands back.

The proposal fills a form, usually within a minute. Change what you like, take the tick off what you do not want, look at the preview and confirm.
**Nothing is a part before that**, and one Undo takes them out again. The proposal is kept for a day, and what you did not add
stays in it. **Propose others** asks again, as another paid job, and the new proposal takes the place of the old one.

It needs the new job image ([`partsDraft`](job-image.md)) and at least one repository on a forge. Drafts turned off (`PI_TASK_DRAFT_COST_USD=0`) turn this off too.

## When a part moves

| It becomes | When |
|---|---|
| Not started | nothing of it is planned or built |
| Planned | a task of it is on the roadmap or the board |
| Being built | a run works on it, or a pull request of it is open |
| Works | the test of main passed for it, or you marked it |
| Proven | it worked for 7 days, a test in those days passed too, and nothing of it broke |
| Broke | the test of main failed for it, or a merge of it was taken back |

- **A merge alone moves nothing to Works.** A part whose pull request was merged stays Being built until a test says that it works, or you do.
- **A part can go back.** A part that broke says since when, what failed and which pull requests were merged before it. One that works again says
  with which pull request. A week in which a part broke shows Broke, also when it was repaired in the same week.
- **A part you marked yourself never becomes Proven**, since nothing tested it. Your mark stands until a test fails or you take it back.
  Taken back, it was never there: a part that was broken is broken since the day it broke.
- **Each repository answers for itself.** What broke in one repository is put right by a test of that repository, not by another's.
  When you take that repository out of the part or the project, its break goes too.
- **A test that says nothing of a part changes nothing.** The part keeps its state, and says since when it is not tested.

pi-dispatch looks at what is planned and built every 5 minutes. What a test says is there as soon as the test ends.

## Let the test of main say it

Add an [After a merge](triggers.md#after-a-merge) automation to the repository. Then:

- **With a skill** (`"proof": "skill"`, the default) the test gets the names and lines of the parts in its repository, and says for each whether it works,
  broke or was not tried. It cannot say that main works while a part broke. The job image needs [`mainParts`](job-image.md). On an older image the test runs as before
  and says nothing of the parts, and the page says that the image needs an update.
- **With the repository's own checks** (`"proof": "checks"`) a part listens to the one check you name on it. A part without a check hears nothing.
  A check that still runs, or was skipped because another failed, is not a pass.

The test only runs after a merge that changes a path of the automation. So a part can only become Proven while work goes on, or when you press
**Test main now**.

GitHub and Forgejo have a test of main. On GitLab and Azure DevOps you mark a part yourself.

## The weeks

The page shows 10 weeks, and a year behind **A year**. A week runs from Monday to Sunday in the console's time zone, as on [Outcomes](outcomes.md#what-a-week-came-to). One worker
closes it an hour after it ended, or up to a day later, and it does not change afterwards.

Each week has:

- **One sentence**: what broke, was repaired, works, or is being built. The counts write it, never a model.
- **What it took**: the tasks that finished, what was paid, what your plans carried, and how often it asked you. That is every question, approval and To do of
  that week, without the ones a [council](council.md) settled. Counting starts when you update the workers, so the week of the update may say too few.
- **Where the work went**: new work, repair, upkeep, the pipeline itself and what no rule sorts. **Repair** is a task with a label you chose for it (**Change what
  counts as repair**), or one that a failed test of main opened. The Outcomes page counts such a task as before.

A week from before you named the parts, or that could not be read, says **not known**. It is never drawn as Not started, and never as a zero.

**What happened** beside the weeks has each part that broke, works again, works or is proven, with the pull request behind it, and each decision of a goal or a
standing answer of that week. A week or a part that you choose opens in place of what is over all weeks.

## The picture of a week

A test of main that keeps an image in `/artifacts` gives the week its picture: the file called `screen` (such as `screen.png`), or else the first
image by name. It may be 1 MB. The newest of a week stands.

For hardware, or anything without a screen, press **Add a photo**. The console makes it smaller, takes out what it says about the camera and the place, and a
worker that keeps files takes it within a minute.

A picture is on the disk of the machine that made it, in its [files store](artifacts.md#the-store), for a year. When that machine is off, the page says which one has it.
A picture shows whatever the screen showed, so let the test photograph a page without personal data.

## On the other pages

The project's Overview and each line of Projects show the same parts in short, with the same count.

## Who sees what

An operator sees everything. A viewer and an agent get how many parts are in each state for each week, and the numbers of the week. They get no name, sentence, picture or
line of a test. These are left out before the page is made, so they are not in its data either.

## Limits

- **The history starts when you name the parts.** Nothing is worked out for earlier weeks.
- **All workers need this release.** An older one that closes a week keeps it without the parts, and that week then stays not known ([upgrading](upgrading.md)).
- **Losing Valkey loses the states and the weeks.** They are kept nowhere else ([backup](backup.md)).
- Which files a pull request changes is asked of the forge for at most 10 pull requests every 5 minutes, and only in a project where a part names files.
