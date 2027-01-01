# Questions a skill can ask

A skill can stop and ask a person a question from inside a job, and the job continues once the question is answered.
The question shows in the console, purple, with fixed words ("Awaiting owner decision"), until someone answers it,
the flow withdraws it, the item closes or merges, it expires after 30 days, or the trigger that asked changes. What only a
person can do outside pi-dispatch, such as buying a part, is asked as a [To do](#a-to-do), which is reported instead.

This page is the whole feature: the two modes, how to arm them, what the agent calls, how a person answers on each
forge and in the console, and two worked examples: a review skill that asks the owner, and a choice between three paths.

## Two modes

A trigger arms questions with `run.awaitInput: true`. What happens after the question depends on `run.resume`:

| | Resume mode | Fresh mode |
|---|---|---|
| Armed by | `run.awaitInput: true` and `run.resume: true` | `run.awaitInput: true` without `run.resume` |
| The run that asked | ends `completed` / `awaiting-input`, its conversation saved | ends `completed` with no reason: a green run |
| The answer | resumes the saved conversation ([sessions.md](sessions.md)) | starts a new job of the same trigger, with the question and the answer as its input |
| Beside a secret | refused, as `run.resume` is ([secrets.md](secrets.md)) | allowed: `run.secrets`, `run.secretFiles` and a project bundle |
| Refused | where `run.resume` is | on cron, beside `run.command` and beside `run.replicas` |
| Job image needs | `awaitInput` | `awaitInput`, `questions` and `exitAuth` ([job-image.md](job-image.md)) |

Fresh mode exists for flows that hold a credential. A saved conversation holds whatever a command printed, so
`run.resume` is refused beside a secret; fresh mode keeps no conversation, so the new job starts from the beginning and
knows only what the question says.

A file with a fresh-mode trigger is written as triggers file version 13. Older workers wait for an upgrade rather than
run it ([upgrading.md](upgrading.md)).

In both modes the run ends at its question. With `run.pauseHours` it [waits in its sandbox](#a-sandbox-that-waits) first.

**An approval on the same task comes first.** A task has one run at a time. While an approval, or a [change to a protected file](merge-grant.md#changes-to-protected-files), waits there or
the run that goes on after it is not over, an answer that needs a new run cannot start one. The question then has no answer box and says what comes first. A sandbox that
waits takes its answer at once.

## A sandbox that waits

`run.pauseHours`, a whole number from 1 to 24 beside `run.awaitInput: true`, keeps the sandbox of a run that asked for that many
hours. It is off where the field is absent. The answer then goes to the same run, in the same conversation, with its files as they
were: no new clone, nothing read twice. This holds beside a secret too, since nothing is saved to resume from.

```json
{
  "on": { "type": "label", "any": ["pi:deploy-check"] },
  "run": { "kind": "github", "flow": "deploy-check", "awaitInput": true, "pauseHours": 4,
    "locks": ["staging-stack", { "name": "billing-turns", "whilePaused": "give-back" }] }
}
```

**While it waits** the container is frozen, so nothing in it runs. The job gives back its job slot, its project's, its models' and the
part of its reservation it did not spend. Its idle and time limits stand still. It keeps its memory, its files **and its keys** for as long as it waits
([secrets.md](secrets.md#a-sandbox-that-waits-keeps-its-keys)). Its GitHub App token is revoked, and it gets a new one before it goes on; a forge token of your own
stays in it.

**A comment on its issue or pull request is the answer**, also where this job or another one running there takes messages
([steering.md](steering.md)).

**The line under the question** on [its task's page](console.md#a-tasks-page) says which step it is in:

| Line | What it means | What a person can do |
|---|---|---|
| Paused | It waits, for the time the line says | Answer, **Keep a day longer** or **Free it now** |
| Gave its turn | It is answered, and another job has the lock, the slot or the room it needs | **Keep a day longer** or **Free it now**. It goes on when it is its turn |
| In line | It is answered, and pi-dispatch is paused (`pi-dispatch pause`) or its worker is about to restart | The same. It goes on once pi-dispatch is resumed. A restart closes it, and the answer starts a new run |
| Holds a lock | It keeps something shared, for at most 15 minutes over all the questions of one run | Answer, or **Free it now** |
| Asleep | Another job needed the memory, so its container is gone. Its files and its conversation are on that machine's disk | Answer, **Keep a day longer** or **Free it now** |
| Time is over | The sandbox is closed, and the line says why. The question stays open | Answer: it starts a new run |
| Working | It took the answer and goes on | Nothing |

**Keep a day longer** adds 24 hours. A sandbox closes 48 hours after its run first waited, whatever is pressed: over all its questions and what it worked
between them, and asleep too. Once nothing can be added the button is gone and the line says so. An answer after that starts a new run. **Free it now** closes the sandbox and gives back its lock and its memory; the question stays open. Both are free, an
operator's, and never an agent's. The line stands under the question on its task's page and on its run's page, and **Runs > Sandboxes**
lists every sandbox that waits. Cancel, on the run's page, ends the run itself and closes its sandbox; the question stays open.

**When you answer**, the worker checks everything first and only then lets the sandbox go on: the automation is still there, on and
not changed; the locks, the slot and the room are free again; the money it may still spend is reserved; a fresh forge token is in
place. The agent is told how long it waited, how many commits the default branch got meanwhile, and which
commits pi-dispatch put on its own branch for you ([changes to protected files](merge-grant.md#changes-to-protected-files)). One run is one job in the day's
count, however often it waited, and its caps count over the whole of it. Where something it needs is taken, it waits its turn. Where
something refuses it, the sandbox is closed and the answer starts a new run, as without the field. If its worker dies in the moment it goes
on, nobody can say whether it read your answer: the question opens again, and its item says so.

**A project's [council](council.md)** may answer a sandbox that waits, as you may, where the run has a dollar cap. A set wakes it only
when the council settles every question of it; else it waits on for you. Say no afterwards and the run that went on stops, or, where it
had not gone on yet, the answer is taken back. A follow-up's sandbox is closed instead, and a new run goes on with the answer.

**A question back to pi** (This is a question for pi) goes to the same sandbox: pi answers in the same conversation and asks again what
is still open. It costs a model call, and one run takes 5 of them. After the fifth, an answer starts a new run.

**A lock on something shared** (`run.locks`), such as a test stack, is kept, because a half finished change may stand there. After 15
minutes, counted over all the questions of one run, the sandbox is closed, not put to sleep, and the lock is free. A lock that only makes jobs take turns is given back at once and
taken again before the run goes on: `"whilePaused": "give-back"` on an entry of `run.locks`, and every `run.repositoryLock`
([locks.md](locks.md#while-a-question-waits)).

**Memory.** A sandbox that waits still counts in the machine's memory. When a job does not fit the machine or its project's
share of it, the one that has waited longest is put to sleep, for a share one of that project. An answer starts a new container on the same files and the same conversation. While a machine starts no job because one of its
disks is nearly full ([sizing.md](sizing.md#a-machine-keeps-its-own-disk-free)), every waiting sandbox on it is closed, asleep or not. With `PI_DISK_CRITICAL_PERCENT=0` none is.

**A worker that stops, restarts, is upgraded or crashes closes every sandbox that waits on it**, and never waits for one: nor does
`pi-dispatch service restart --drain`, which waits for a run that went on and says how many it closes. `backup --drain` and
`restore --drain` do the same. So does a reboot. The questions stay open. `pi-dispatch status` counts such a sandbox as an active job
and says how many there are: `pausedSandboxes`.

**A task on a folder** has no automation, so the person who adds it picks the hours: 1 in the form, 0 to 24, and again with Run it again
([on a folder's task](#on-a-task-on-a-folder)).

**It ends the run at its question, as without the field**, and the line says so, where the job image is older than this feature, on the
`openshell` venue, on Podman with cgroup v1, on a worker with no host memory budget, for a [To do](#a-to-do), and where the agent asked beside another
tool call or while a model call was still open.

## What the agent calls

The agent first posts its question on the issue or pull request with the forge CLI it already uses, so the person sees
it. Then it calls `await_human_input` on its own, as the only tool call in its message:

| Argument | What it is |
|---|---|
| `key` | The question's name: lower case letters, digits and dashes, 48 at most, `default` when left out. Asking again under the same key updates the open question rather than adding another. |
| `cue` | The words the console shows: `input` (Awaiting input), `decision` (Awaiting decision), `owner-decision` (Awaiting owner decision), `information` (Awaiting information), or `action` (To do), which comes with `options: "todo"` and only with it. |
| `options` | `free-text`; `approve-decline` when only `/approve` or `/decline [reason]` answers it; `choice` when one of the named choices in `choices` answers it; or `todo` for [a To do](#a-to-do). |
| `choices` | With `options: "choice"` only: 2 to 4 choices, each `{ key, label }`. A key is lower case letters, digits and dashes, 24 at most, and no two are the same; a label is one line of at most 40 characters, the words a console button shows. A worker of this release offers the option; on an older worker's job the agent is not offered it. |
| `question` | A private copy of the question, at most 4,000 characters. Required in fresh mode, where the next run knows only what it says, and for a To do. |
| `questions` | Everything the run needs to know, as [a set](#a-set-of-questions) of 1 to 5 questions a person answers together. With `options: "free-text"` only, and then `question` is left out: it is written from the set. |
| `questionCommentId` | The posted comment's id, when the forge returned one (see below). |

The console never shows model text to a viewer: it shows the cue's fixed words. The private copy is kept in the
worker's store, cleaned of the job's secrets, and shown escaped to an operator on [its task's
page](console.md#a-tasks-page) and the run page of the run that asked. A
choice's label is model text too: kept and cleaned the same way, and shown escaped to an operator only, on those pages
and the buttons of the question's open task.

`withdraw_question({ key })` says the item no longer needs a question this flow asked in an earlier run, for example
because the change it asked about was fixed. It does not end the run, and it counts only when the run ends normally: a
run stopped by a limit or a failure withdraws nothing.

`questionCommentId` names an issue or merge request COMMENT, the id `gh issue comment`, `gh pr comment`, `glab`, `tea`
or `az` return for one. A pull request review is not a comment: a skill that asked in a review leaves
`questionCommentId` out. In fresh mode nothing reads it; in resume mode an answer rule reads the comment it names
([answer-rules.md](answer-rules.md)), and a park without one is passed to it as source unavailable.

## A request that explains itself

Since issue #1238 `await_human_input` also takes six optional fields, the same `request_approval` takes
([approval gates](approval-gates.md#a-request-that-explains-itself)). The question itself (`question`) should explain the
request on its own; the fields say how urgent it is, what it blocks, what each choice does and which answer the agent
recommends:

| Field | What the agent writes | Bounds |
|---|---|---|
| `priority` | How urgent it is | `blocking`, `high`, `normal` or `low`; `normal` when left out |
| `blocks` | What the request holds up, each with one line why | up to 4; `ref` an issue, a pull or merge request, or a CI run on this forge (`#123`, `owner/repo#123`, `!12` on GitLab and Azure, or its address on the forge), at most 300 characters; `why` one line, at most 140 |
| `choices` | Each choice's `effect`: what happens if it is chosen | `effect` one line, at most 140 (and on an approval, up to 2 named choices of their own, below) |
| `recommendation` | The answer it would take: `choice`, how `sure` it is, `why`, and what would `change` its mind | `choice` one of the request's answers; `sure` is `sure`, `likely` or `unsure`; `why` at most 280; `change` at most 200 |
| `details` | Longer explanations, each a `title` and a plain text `body` or a `table`, and up to 2 `images` | up to 6; title one line, at most 60; body at most 2,000, line breaks allowed |
| `details[].table` | Things a person has to compare: `columns` and `rows` ([a table in a request](#a-table-in-a-request)) | in place of the `body`; 1 to 6 columns, 1 to 20 rows; up to 4 a request |
| `details[].images` | A screenshot, a test report: each a `file`, the name of a file the job saved in `/artifacts`, and a `caption` saying what it shows | up to 2 a detail, 4 a request; png, jpeg, gif or webp; `file` a name, never a path or an address; `caption` one line, at most 140 |
| `links` | Sources, each a `label` and a `url` | up to 8; label at most 60; https, or http only on a self hosted forge's own address, with no user or password in it |

A question's `recommendation` names one of its choices (`options: "choice"`), `approve` or `decline`
(`options: "approve-decline"`); a free-text question has no choice to name. A call that breaks any bound is refused
whole, with one sentence per broken bound, for example `blocks[1].ref is not an item on this forge.` and `links[0] is
not https.`, and nothing waits: the run can call again. A wrong JSON type is refused first, as for every tool of the
job.

The fields are offered only where the worker writes `PI_REQUEST_FIELDS`, the job's forge, which a worker of this release
does for every job that can ask; a job of an older worker, or on an older image, is offered the tool as it was and
parks as before. The worker judges the fields again against the job's forge, cleans every text of the job's secrets as
it cleans the question, holds back a link or a ref the cleaning changed, and keeps them in the question's record
beside the private copy of the question. The run record gains only the priority and how many blocks, choices, details
and links the request kept. [Needs you](console.md#the-needs-you-item), the [task's page](console.md#a-tasks-page) and the run
page draw them for an operator, with what each field holds and who reads it (#1239).

Since issue #1356 the tool also takes `summary`: what the agent asks, in a few sentences of plain text (16,384
characters at most, line breaks allowed), which a person reads first, In short, before the question. It is offered only
where the worker also writes `PI_REQUEST_SUMMARY`, which a worker of this release does wherever it writes
`PI_REQUEST_FIELDS`; it is judged, cleaned and kept as the other fields are, and an operator alone reads it. An
approval's summary is `request_approval`'s own argument, as before. And since issue #1568 it takes `changed`, on a question a person
[settled](#what-is-settled) before.

### Each part of a request

This says who writes each part. Only pi-dispatch's own are facts.

| Part | Who writes it | What it holds | Who reads it |
|---|---|---|---|
| **Priority** | the agent | blocking, high, normal or low | everyone |
| **The ask** | the agent | the question, or the gate and what it asks for | operators |
| **In short** | the agent | the request in one paragraph | operators |
| **Why you** | the council, or pi-dispatch | why a person decides, naming who disagreed and why | operators; a viewer reads the outcome |
| **pi suggests** | the agent | one of its choices, how sure, why, and what would change its mind | operators |
| **Blocks** | the agent | up to 4 items on this forge, each with one line why | operators; a viewer reads how many |
| **Choices** | the agent | each with what happens if you choose it; Approve and Decline are the gate's own | operators; a viewer reads how many |
| **A set of questions** | the agent | up to 5 questions in one ask, each with its own choices and what they mean | operators; a viewer reads how many |
| **What changed** | the agent | why it asks again what a person settled: the fact that changed, or what the answer left open | operators |
| **Details and images** | the agent | up to 6 sections of plain text; an image is a file the run kept | operators; a viewer reads how many |
| **Links** | the agent | up to 8, its host always shown, never fetched | operators; a viewer reads how many |
| **Council** | the council | each vote, how sure, and its reason | operators; a viewer reads the outcome |
| **Checked by pi-dispatch** | pi-dispatch | when it was asked, what waits behind it, what answering holds, what was held back | operators; a viewer reads the wait |
| **A draft** | the answer rule's job | an answer with the sources it cites | operators; a viewer reads that there is one |
| **A To do** | the agent; a person ticks its steps | what only a person can do: steps, the day it is needed by, what it costs outside, what to report and for whom | operators; a viewer reads how many steps are done and its day |
| **A report** | the person who did it | done, or what stops them, with the number, the day, the photo and a note pi asked to have back | operators, and pi |

A choice beside Approve and Decline carries no authority: the run goes on with it, and nothing is approved. A
[change to a protected file](console.md#a-change-to-a-protected-file-on-its-task) has these parts too, and no choice of pi's own, council, draft or
set of questions:

| Part | Who writes it | What it holds | Who reads it |
|---|---|---|---|
| **The change** | the agent; pi-dispatch reads it off the branch | every line, of up to 5 protected files and 400 lines | operators; a viewer reads that one waits |
| **What it can reach** | pi-dispatch | what is new in those lines: rights, secrets, actions, images | operators |

### What pi may send

`await_human_input` and `request_approval` take the same fields, each optional. A call that breaks a bound is refused
whole, and pi reads why.

| Field | Its bounds | What pi reads when it is wrong |
|---|---|---|
| `priority` | blocking, high, normal or low; normal when left out | priority is one of blocking, high, normal, low. |
| `blocks` | up to 4; an issue, pull request or run on this forge; why, up to 140 | blocks[1].ref is not an item on this forge. |
| `choices` | a question: 2 to 4; an approval: up to 2 beside Approve and Decline; a label of 40, an effect of 140 | choices[0].key is taken: approve and decline are the gate's own. |
| `questions` | a question alone, in words: 1 to 5, each with a name of 20, the question in 200, a text of 600, up to 2 details and up to 4 choices with note, why, effect and undo | questions[0].suggested names no choice of this question. |
| `changed` | a question a person settled on this task: one line, up to 280; without it that question is refused, with its answer | changed is longer than 280 characters. |
| `recommendation` | one of the choices; sure, likely or unsure; why, up to 280; change, up to 200 | recommendation.choice names no choice. |
| `details` | up to 6; a title of 60, plain text of 2,000; up to 2 images each, 4 a request, a caption of 140 | details[3].body is longer than 2,000 characters. |
| `summary` | In short: plain text, up to 16,384 characters; an approval's is its ask | summary is longer than 16,384 characters. |
| `links` | up to 8; https, or http on a self hosted forge's own host; a label of 60 | links[0] is not https. |
| `todo` | a question alone, with cue action: up to 8 steps of 200, neededBy, outsideCost, report, for and effects, each optional | todo.steps holds at most 8. |
| `patch` | with a change to a protected file alone, and then required: a file made with git diff; up to 5 files, 400 lines and 64 KB, text only | The patch is larger than 64 KB. Propose less at a time. |

### Where each part goes

| Part | Operators | Viewers | Agents and the state API | The forge |
|---|---|---|---|---|
| **Priority** | yes | yes | yes | no |
| **Blocks, choices, details, images, links** | yes | how many | how many | no |
| **The suggestion** | yes | that there is one | the choice's key | no |
| **The questions of a set** | yes | how many | how many | no |
| **What changed** | yes | no | no | no |
| **Council votes and reasons** | yes | the outcome and counts | the outcome and counts | one fixed line when it settles |
| **In short** | yes | no | no | pi posts it itself, as today |
| **A To do's steps, day and cost** | yes | how many steps are done, and its day | how many steps are done, and its day | no |
| **A report of a To do** | yes | done, that it cannot be done, or that another way was chosen | the same | who reported it and which of the three |
| **What pi tried, and the sites that were closed to it** | yes | no | no | no |
| **The change and what it can reach** | yes | that one waits, and for how long | that one waits, and for how long | the commit, once a person approved it |

### How an answer travels

| Step | What happens | Who moves it on |
|---|---|---|
| **pi asks** | Its run ends, and holds no slot while it waits. | pi-dispatch |
| **Others look first** | A project's council votes on named choices. The answer rule drafts an answer in words. | pi-dispatch |
| **It reaches you** | On Home, the board and Needs you, the most urgent first. | You open it |
| **You answer** | A choice, your own words, or the draft. | You preview it |
| **It is sent** | Your Confirm puts the run back in line; once it passes its checks, your answer is posted on the issue. | You confirm it |
| **pi goes on** | In the same session, from where it stopped. Zero touch counts that it asked. | pi-dispatch |

These are the steps of a question whose run kept its conversation. Others differ in some of them:

| What is asked | Step | What happens instead |
|---|---|---|
| An approval | **Others look first** | A project's council votes on it. No rule drafts a decision. |
| An approval | **You decide** | Approve, decline, one of pi's choices, or a question back. |
| An approval | **It is sent** | Your Confirm puts the run back in line. A worker applies your decision when it picks the run up, and not before. |
| An approval | **pi goes on** | In a new container, in the same session, with your decision. Zero touch counts that it asked. |
| A question without a conversation | **pi asks** | Its run ends and keeps no conversation. The question waits on its own record. |
| A question without a conversation | **Others look first** | A project's council votes on named choices. No rule drafts an answer to this kind. |
| A question without a conversation | **You answer** | One of its choices, approve or decline, or your own words, as it asks. |
| A question without a conversation | **It is sent** | Your Confirm puts the answer in line. A worker takes it before it spends anything, and posts it on the item. |
| A question without a conversation | **A new run starts** | Of the flow that asked, with the question and your answer. Zero touch counts that it asked. |
| A question whose sandbox waits paused | **pi asks** | Its sandbox pauses. It holds no slot and runs nothing while it waits. |
| A question whose sandbox waits paused | **pi goes on** | In the same sandbox, from where it stopped. If that closes first, a new run of its flow starts. |
| A set of questions | **Others look first** | A project's council votes on each question with named choices, and settles all of them or none. No rule drafts an answer. |
| A set of questions | **You answer** | Each question with a choice or your own words, all in one go, or a question back. |
| A question of a task on a folder | **No one looks first** | No council votes on it and no rule drafts an answer: a task on a folder asks a person. |
| A question of a task on a folder | **It is sent** | Your Confirm writes the answer down. It is posted nowhere: the machine that has the folder takes it. |
| A question of a task on a folder | **A new run starts** | On a new copy of the folder, with the question and your answer, from where you said it starts. |

A change to a protected file goes its own way:

| Step | What happens | Who moves it on |
|---|---|---|
| **pi proposes** | The lines, and why. The rest of its work is on the branch, and its run has ended. | pi |
| **It is checked** | It fits the branch, touches protected files alone, and holds no secret of the run. | pi-dispatch |
| **You see it** | The difference as it stands on the branch now. Decline it or ask for something else, and pi goes on with your words in a new run. | You |
| **It is applied** | After your Confirm: one commit with exactly those lines, before any run starts. | pi-dispatch |
| **Its checks run, then pi goes on** | pi waits for the checks of that commit, two hours at most. Then it goes on in a new run and is told how they ended. Zero touch counts that it asked. | pi-dispatch |
| **The merge** | As without it: a person's, or a merge grant's. These lines count there as seen by a person. | You |

### Images in a request

Since issue #1405 a detail of either tool's request may show images. The agent saves the picture in `/artifacts`
([artifacts](artifacts.md)) and names the file; nothing it writes is ever fetched. Once the run has ended, the worker
keeps the files as for any run, and an operator sees an image only where that run kept a file of that name whose bytes
are a png, jpeg, gif or webp. Any other is held back: its caption and name stay, with why, the closed detail says how
many, and **Checked by pi-dispatch** counts them by reason. A tall picture shows only its top in the request: open it
before you decide on it.

| Held back because | What to do |
|---|---|
| Files not kept | The worker keeps no files: set `PI_ARTIFACTS_MAX_FILES` above 0 |
| The run did not keep this file | The agent named a file it never saved, or wrote its name in another case, or it was over a limit: the run page says what was kept, and what was not and why. OpenShell's copy mode has no `/artifacts`, so there every image is held back for this ([where it works](artifacts.md#where-it-works)) |
| An SVG, or not an image | Save a png, jpeg, gif or webp: the type is read from the bytes, never from the name |
| Its name held one of the job's secrets | Only the count says so: the name itself is never shown |

A picture of an [always-on automation](residents.md#a-picture-or-a-table-with-a-question) can also be held back because it is too large, because its questions keep as much as they may in all, or because the file holds
one of its secrets.

**An image is an operator's.** The worker cleans the job's secrets out of text, a caption among it, and cannot read
pixels, so nothing has checked what a screenshot shows. A file a request names is therefore shown and served to operators
alone, on every page and at its own address; viewers, `/api/state` and agents, an operator's Assistant among them, read
how many images there are. It goes with
the run's other kept files, after `PI_ARTIFACTS_RETENTION_DAYS`; its caption and name stay. The fields are offered only
where the worker also writes `PI_REQUEST_IMAGES`, which a worker of this release does wherever it writes
`PI_REQUEST_FIELDS`.

### A table in a request

Since issue #1704 a detail of either tool's request may hold a table in place of its text, for what a person has to compare.

```json
{ "title": "What waits for a label", "table": {
  "columns": ["Issue", "Label", "Waits since"],
  "rows": [[{ "item": "github:acme/web#87" }, "bug", { "time": "2026-12-30T08:10:00Z" }],
           [{ "item": "github:acme/web#91" }, "feature", { "time": "2026-12-30T09:42:00Z" }]] } }
```

| Part | Rule |
|---|---|
| `columns` | 1 to 6 names, each one line of at most 40 characters |
| `rows` | 1 to 20, each with as many cells as there are columns |
| A cell | A text of at most 80 characters, which may be empty; a whole number; `{ "item": "github:owner/name#12" }`; `{ "job": "<run id>" }`; `{ "time": "2026-12-30T08:10:00Z" }`; or `{ "status": "ok", "text": "passed" }`, the status one of `ok`, `attention`, `failed` or `idle`, drawn as a mark with the text and without a colour |
| All together | 4 tables a request, with 6,000 characters in them |

Every cell is text: nothing in it is run or fetched. An item is a link where the request is about its repository or one of your projects has it. A run is a link where this console knows it. A table wider
than its place scrolls sideways by itself, on a phone too. The worker takes the job's secrets out of every cell, and keeps the same table as plain lines, which a [council](council.md), a draft of steps and an earlier
console read.

It needs a worker of this release, which writes `PI_REQUEST_TABLES`, and a job image of this release. With an older image pi writes text, as before.

## A set of questions

A run that needs three decisions used to ask one, wait, run again and ask the next. Since issue #1566 it asks them all in one
call, with `options: "free-text"` and `questions`, in either mode. A person answers them together and one next run starts. The
tool tells the agent to look for everything a person must decide before it asks, and to keep nothing for later.

| Field of a question | What the agent writes | Bounds |
|---|---|---|
| `key` | The question's own name, which the answer carries back | lower case letters, digits and dashes, starting with a letter, 24 at most; no two the same |
| `name` | What its tab says | one line, at most 20 characters |
| `question` | The question itself | one line, at most 200 |
| `text` | What a person needs to know before they choose | at most 600, line breaks allowed |
| `details` | Longer explanations, as [a request's own](#a-request-that-explains-itself), with [images](#images-in-a-request) | up to 2; body at most 1,500 |
| `choices` | What a person can pick: `key`, `label`, `note` (what tells it from the others), `why` (why a person would take it), `effect` (what pi does next) and `undo` (what to do if it turns out wrong) | up to 4, or none; `label` at most 40, `note` at most 60, `why` at most 280, `effect` at most 140, `undo` at most 140. All but `key` and `label` may be left out |
| `suggested` | The key of the choice the agent would take. Left out, the question says that it is yours to decide | one of this question's choices |
| `changed` | For a question a person [settled](#what-is-settled) before: what changed since | one line, at most 280 |

A set holds at most 4 images in all. `priority`, `blocks`, `links` and `summary` stand beside it as they do beside one
question; `details` stand with the question each of them explains, never beside the set.

**A suggestion is not an answer.** Every question takes one of its choices or a person's own words, and a question nobody
answered is refused by name, whatever the agent suggested. Nothing is sent before every question has its answer.

**The answer is one text**, the same from the console, the terminal and a comment, so it goes wherever an answer in words
goes. The next run reads each question by number and name, and each choice by its label and key:

```text
My answers to all 3 questions:

1. Limit: Per API key (per-key)
2. At the limit: Refuse and say when (refuse)
3. Start, in my own words: On 1 February, so billing can tell the customers first.
```

**A question back.** A person who needs to know something first asks it in place of an answer. That is sent with what is
decided already and which questions are still open. The run answers it and asks those again under the same key, so what was
decided stands. It costs one more run, which the preview says.

**On the forge** the fixed comment says how one reply answers them all: each by its number, with one of its choices or in the
person's own words. Such a reply is read by the agent, as any answer in words is; only the console and the terminal check that
every question has an answer.

**What a set does not do.** An [answer rule](answer-rules.md) drafts no answer to one and says `choice-question`, as for a
choice question. The
[Assistant](fleet-chat.md#answering-for-you) drafts all its answers as one card, which you confirm. An
[always-on automation](#questions-a-resident-asks) asks one question at a time.

**A council votes on each question** that has at least two choices, where the project has [one](council.md#a-set-of-questions). You read its votes beside each question, and they
count as no answer. One that you let decide settles a whole set or none of it. The answer the run then reads has the same lines, under one that says whose it is:
`The council of project billing settled these 3 questions, and no person did:`.

A set needs a worker of this release, which writes `PI_REQUEST_QUESTIONS` wherever it writes `PI_REQUEST_FIELDS`, and a job
image of this release, which offers it only then. The run record says how many questions a set held, and none of their words.

## What is settled

An answer used to reach the one run it started. The next run on the same issue, and the review of its change, knew nothing of it
and asked the same thing again. Since issue #1568 an answer stands for the whole task: every later run on that issue or pull
request gets what was asked and answered, and **pi cannot ask it again**.

**What a run gets.** The list is in `/job/event.json`, and the prompt quotes the newest of it as data:

```json
"settled": [
  { "key": "limit", "question": "What does the export limit count?", "answer": "Per API key (per-key)", "answered": "2026-12-22" }
]
```

A `key` is there for a question of the run's own flow alone, since another flow's `limit` is another question. A
[merge review](merge-grant.md) of the change gets the same list, so it does not ask for the other answer.

**What is refused.** `await_human_input` refuses a question on something settled before anything waits and before anybody sees it.
The refusal gives the agent the answer that stands. A question is the same when it has the same key in the same flow, or when its first
line reads the same in any flow. In a set each question is judged by itself, and the refusal names every settled one. If any is
settled, nothing of the set is asked: the agent calls again with the questions that are open.

**When it may ask again.** The call says in `changed`, one line of at most 280 characters, which fact behind the answer changed
since, or what the answer left open. A person reads that first in the request, as **What changed**. The new answer takes the old one's
place. pi-dispatch does not check whether the line is true: it is there so that you can.

| Settles its question | Does not |
|---|---|
| A choice, and an answer in words | A question back: a reply in words that ends in a question mark, or **This is a question for pi** in a set |
| An approve or a decline on an issue | An approve or a decline on a pull request. It is about the change as it stood, and the next push may bring something new |
| Each question of a set, when it is answered in the console or the terminal | A [To do](#a-to-do) that is reported as done |
| A To do you [don't agree with](#when-you-dont-agree), or can't do. It counts for To dos alone | A rule of the project: it is read, and refuses nothing |
| A comment that answers a set, as one answer to all its questions | An [approval](approval-gates.md) of a gate, which is for one action of one run |

**To let pi ask again**, press that on [the task's page](console.md#what-is-settled-on-a-task). An answer is kept for 35 days after
the last run that read it, at most 25 a task and 48 KB in all, the oldest out first. Operators and the task's own runs and
reviews read the words, and nobody else.

### An answer for the whole project

An answer about how a project works, such as which word its pages use for a customer, holds for more than one task. In the console, tick
**Use it for other web tasks too** beside your answer (under **Check and send**, for a set). It is off each time it is drawn, and
the preview says what is kept, and for which project. From then on every later run of the project's automations, their
follow-ups and their reviews get it, on any issue, on none (a schedule's run) and on the project's folders, and pi cannot ask it again
there either. In the list such an answer has `"for": "project"`:

```json
{ "question": "Which word do our pages use for a customer: account or client?", "answer": "Account, everywhere", "answered": "2026-12-22", "for": "project" }
```

- **You can make a standing answer of it.** On the project's Knowledge page, **Adopt it** writes it into the triggers file, with the files it rests
  on and the run that asked ([What a project knows](knowledge.md)). The preview of your answer has the link.
- **Only a person keeps one**, on the console's own page. A comment on a forge, a [council](council.md), a tool, the Assistant and a page a job
  wrote cannot. A question you ask back keeps nothing, and an approval, an approve or a decline has no box: each is about one thing.
- **What a task was told itself goes first.** Where a task has an answer of its own to the same question, its runs get that one.
- **It never takes another answer's place without telling you.** In a project's list a question is known by its first line, since two tasks may call two questions by
  one key. Where the project has another answer to the same question, in capitals or not, or its list is full, the preview names the answer that goes.
- **What you decide of a [goal's decision](roadmaps.md#what-a-goal-waits-for)** is kept in the same list. **Let pi ask again** takes it from what the runs are told, and the Roadmap tab keeps it and says that runs no longer get it. Undo there takes back both.
- **To take one off**, press **Let pi ask again** in the [project's Settings](console.md#what-is-settled-for-a-project). The task it was
  given on keeps it. Taking the answer back before its run started takes it off the project too.
- **It is kept under the project's id**, on the same terms as a task's: 25 answers, 48 KB, 35 days after the last run that read it. A
  new display name changes nothing. A project with a new id starts without them, and those of a deleted one are read by nothing and expire. A repository
  you move to another project gets that project's answers. A task in no project has no box.
- **These get none**: an [always-on automation](residents.md), a council's members, and the draft an [answer rule](answer-rules.md) makes.

**Where it does not reach.** Another task does not get what a person settled on this one alone, and neither does a schedule's run on a folder. A task on a folder has a list of its own, as an issue has. A
[council](council.md) does not vote on a question that says what changed: what a person settled, a person changes. The refusal needs a
job image of this release and a worker that writes `PI_REQUEST_SETTLED`, which it does wherever it writes `PI_REQUEST_FIELDS`. On an
older image the list is still in the event file and the prompt, and nothing stops the question.

## What it read

A question can say what it rests on: `read`, up to eight files, each a `path` (200 characters at most) and what pi found there in
`found`, a few words on one line (80 at most). The task's page shows them under **What pi read**, before the other files its run
opened, which the page takes from the [live transcript](console.md#the-live-transcript) for as long as that is kept: a day after the run.

An operator alone reads them, on the pages: the Assistant and the fleet chat are given neither. Both are a model's words, cleaned of the job's secrets as every text of a request is, and a path that
held a secret is left out with its line. Neither is in the run record or in a log. The runner offers `read` where its worker writes
`PI_REQUEST_READ`; with an older image or worker there are only the paths.

## Hosts it asks to reach

A job that the [egress proxy](egress.md) refused a host it cannot go on without may ask for it: a question with
`options: "free-text"` takes `egressHosts`, one to four host names (or `.example.com` for a domain and all under it). No address, port, path or `*`.

- **Asking opens nothing.** The request lists the names, and nothing else changes.
- **A project that reaches [any site](egress.md#any-site-for-one-project) asks for none**: its jobs are not offered it, and its To dos name no closed site but one you block.
- **A person opens them with one press.** **Allow and answer** previews who it reaches, then puts the hosts on the list of the
  automation whose job goes on and answers the question. The machine takes the list within 30 seconds.
- **The host stays open after that job**, for every job of that automation, until you take it off on Fleet's
  [Network](console.md#network).
- **No other answer opens one**: not your own words, not a comment on the forge, not an [answer rule](answer-rules.md). A
  [council](council.md) does not vote on such a question, and an agent's token cannot press it.
- **A question on an issue goes on under your comment automation**, so the list is that one's, and the preview says so.
- **It is refused where it would not hold**: a host on everyone's or the project's blocklist, an automation that changed since it asked, or
  a question asked again, withdrawn or answered since the page was drawn. The Confirm looks at all of that once more: where something changed,
  it opens no host, sends no answer and says why.
- **If the answer is refused right after the list was written**, because somebody answered or withdrew the question in that moment, the host
  goes off the list again and the message says so. If it is not known whether the answer went, or somebody else changed the automation in
  between, the host stays open and the message says that, with where to take it off.
- **A host with a part that may be a secret is left out.** The request says how many, never which.
- **The answer names no host**, since it is quoted on the issue. Only an operator reads the names.
- **A sandbox that waits** gets the hosts by the same 30 second reload as any running job.
- **A To do can name one too**, and there you can say for whom it opens ([when you don't agree](#when-you-dont-agree)). That is also how one opens for an
  always-on automation: it cannot ask in a question, and neither can an approval or a task on a folder, which has no automation whose list it could be.

It needs a job image, a worker and a console of 5.9.0 or later ([upgrading](upgrading.md#590)).

## A To do

Some next steps only a person can do, outside pi-dispatch: buy two batteries, let the engineer in, sign a paper. Since issue
#1470 an agent asks for one with `cue: "action"` and `options: "todo"`, the two always together, in either mode. The
question says what is needed, and that is all a To do must have. The rest goes in `todo`:

| Field | What the agent writes | Bounds |
|---|---|---|
| `steps` | What to do, in order | 1 to 8 steps, each a line of at most 200 characters or [a step with the thing itself in it](#a-step-holds-the-thing-itself) |
| `neededBy` | The day it is needed by, and why | `date` written `YYYY-MM-DD`; `why` one line, at most 140 |
| `outsideCost` | What it costs outside pi-dispatch, as the agent's estimate | `amount` digits with at most two decimals, such as `38` or `12.50`; `currency` a three letter code; `note` what the amount is, such as `a month, from batteries.example`, at most 60 |
| `report` | What pi wants back once it is done | any of `reference`, `date`, `photo` and `note`, each `true`. For `reference`, `date` and `photo` it may be the name of the thing instead, such as `the order number`, at most 40 |
| `for` | The one person it is for | one line, at most 60; left out when anyone on the project can do it |
| `effects` | What pi does next | `done`, once it is reported done, and `cannot`, once it is reported as something that cannot be done, each one line, at most 140 |
| `tried` | What the agent did itself before it asked, and how that ended ([below](#what-pi-tried-first)) | 1 to 3, each with `did` and `ended`, one line of at most 140 |

Where to buy or book goes in the request's `links`, and the request fields above go with a To do as with any question. A
call that breaks a bound is refused whole, with one sentence per broken bound. A To do takes `egressHosts` too, the sites that were
closed to it, and `changed` where a person said no to the same thing before.

### A step holds the thing itself

A person does a To do from where they read it (issue #1743). So a step holds the command, the page, the message or the work by
hand, and never only the name of a file or "as the issue says". It is an object then, of which `do` and `where` are always needed:

| Field | What the agent writes | Bounds |
|---|---|---|
| `do` | What to do, starting with a verb | one line, at most 200 |
| `where` | Where it is done: `kind` is `computer`, `page`, `message` or `place`, and `name` says which, such as `Terminal`, `github.com` or `the UPS` | `name` at most 60 |
| `command` | With `computer`: the whole command | at most 30 lines and 4,000 characters |
| `open` | With `page`, and with `place` where it helps: `url` the exact page, `label` the words on its button | an `https` address without a user or a password; `label` at most 60 |
| `message` | With `message`: `to`, `subject`, `text` and `files`, names of files in `/artifacts` | `text` at most 6,000; at most 4 files. An always-on automation keeps no files, so it names none |
| `parts` | With `place`: the small steps of the work | 1 to 8 lines, each at most 140 |
| `value` | One thing the person finds here that a later command needs: `name` and `label`. The later command says `{name}`, outside any quotes | `name` lower case, at most 24; `label` at most 40 |
| `over` | The words of the button that says it is over already here, such as `It works again` | at most 40 |
| `deletes`, `changes` | What it takes away or changes that cannot be undone | one line each, at most 140 |
| `then` | How the person sees that it worked | one line, at most 200 |

All steps together hold at most 12,000 characters. A step may still be a line of text, for something that needs no more.

**A step that only points is given back.** Where a line names a file, an address or another text and holds nothing to do, the
agent gets the call back and is told which step it is and what to put in it. The same goes for a To do that asks for work in a field that holds words alone. Its next call has the command or the page.

**What pi-dispatch says of a command itself.** `The same as deploy/secrets.sh, lines 3 to 9` stands there, with a link to those lines, only where the worker found
them in that file, at the commit the run began with. It is never the agent's word. A command that no file has says so: read it before you run it.
A command, a page or a message that held a key says that too, and has no Copy, since it would not work. A command with a character nobody sees is refused.

**On the page** each step says where it is done and has its own button: Copy, the page, or Open in your mail with **Copy the text** beside it, since
some mail programs cut a long message. A message's files are there to download; pi-dispatch sends nothing. A value you fill in goes into each later command, quoted
for the shell, and Copy waits for it. It never leaves the page: it is not sent, kept or logged. **It is over already** at a step ends the steps after it, which pi reads as not needed.
When every step is ticked, **Done, tell pi** right under them is the filled button, and the page says that pi doesn't know it yet. A tick alone tells pi nothing.

**On a phone** a step for a computer says so, folds its command, and offers a time of today to be reminded. The steps for a page work there.

It needs a worker of this release, which writes `PI_REQUEST_STEPS`, and a job image and a console of this release. Without one of them an agent writes lines, as before.

### Ask pi for the steps

A step of an older request may still only name a file or its issue, and a command may have held a key. The step says so. Where it names a file of the
repository, a button opens that file. **Ask pi for the steps** has pi write what is missing, for all such steps at once. It is a paid press, so a preview goes first with the most it may cost.

- **What pi reads**: the request, up to 3 files the steps name, at the newest commit, of at most 64 KB each, and the issue or pull request where a step points at it. A name that two files have is not guessed: neither is read.
- **What it may do**: answer once, and once more where its answer could not be used. It has no tool and no session, and changes nothing in the repository.
- **What changes**: only the steps that held nothing. The request stays open with its day and its cost, and your ticks stay with their steps. Read a command pi wrote before you run it: the page says whether a file on main has it.
- **What it costs**: at most $0.20, or `PI_TASK_DRAFT_COST_USD` where you set that ([costs](costs.md)), which also turns this off with 0. The whole cap is held in your dollar windows first and given back down to what it used.
- **How often**: one at a time for a request, at most 4 at once and 20 a day for the deployment. Where it ended with nothing, the page says why and offers to ask again.
- **Not for** a request that stands in no repository, such as a task on a folder.

It needs a worker and a [job image](job-image.md) of this release (`stepsDraft`).

### What pi tried first

The tool tells the agent an order (issue #1745): do it yourself, then ask for a site or a right, and only then for a person's work. So a To do
says above its steps what pi tried, at most 3 lines.

- **What pi-dispatch counted stands there too**, also where the agent leaves it out: the sites the [egress proxy](egress.md) refused to this
  task's runs in the last 7 days, how often and in how many runs. "It could not open parcels.example" is never the agent's word alone.
- **It is noted when pi asks.** A site that somebody opened since says so: it is open now, and on which list.
- **Rights are not counted.** Where a rule keeps pi from reading a secret or deleting something, you read of it only where pi says so.

### When you don't agree

Often a To do is no work for a person at all: pi can look it up, or there is another way. **I don't agree** says so. It asks what pi should do, and
each answer ends the To do and starts one run, which reads it:

| You pick | What pi is told |
|---|---|
| **Look it up itself** | Look on the sites you tick, which open for it. Where they do not have it, say what it read there before it asks again |
| **Do it itself** | Do it with what it has. If it lacks something, ask for that, and not for your work |
| **Do it another way** | Your words, which this one needs |
| **Leave it out** | Go on without it, and say so where it reports its work |
| **I can't do it** | What Can't do this said before: plan again from what stops you |

**The site comes first.** Where a site was closed to pi, its line under What pi tried first has the button **Let pi read it**, with **no work for you**. It and Look it up
itself open the same preview: where pi has the site from, for whom it opens (the project, which is picked, the automation that works on this, everyone, or [any site](egress.md#any-site-for-one-project) for the project), that what
those jobs hold can then be sent there, what the run may cost, and that the To do ends. **Allow it, and let pi go on** opens the site and sends the answer. One
to four sites go in one press, and you can type one pi did not name.

- **Nothing opens by itself**, and no other answer opens a site: no comment, [council](council.md), [answer rule](answer-rules.md), tool or agent's token. The Assistant can write one of the
  other answers on a card, and never a site.
- **A site a stranger may have named is never first.** Anybody can write a name in an issue and so have pi try it. A site stands first only where its name is in a file of the default branch, in the
  comment that started the run, in what you sent with an answer to an earlier To do, or in an issue opened by a person who may write to the repository. Any other has the button **Check this site**, and its preview says first who wrote the name, or that it is not known. Where pi works with your own account, your issues and pi's look the same, and pi may copy a name from anybody: a site that only
  your issue names then has Check this site. A comment of yours counts, and with an account of its own for pi your issues do too. Words you quote from somebody, or that GitHub copied from a discussion, count as theirs. A name such as `.example.com` opens every site
  under it, so a file has to name it with its dot.
- **A blocked site opens nowhere here.** The line says for whom you block it, and **Open that list** leads there.
- **Where pi could not search**, the button is **Let pi search**. pi-dispatch knows the site behind the web search of `pi-web-access`, and says so only where your jobs load that package.
- **A site that is open by now** says since when and by whom, where that is known, with **Let pi look again**. Where more To dos met it, one press is for all of them.
- **Where the answer is refused after the site was opened**, the site goes off the list again, as with [Allow and answer](#hosts-it-asks-to-reach), and the message says what stands.
- **It stays open** after the run, until a person takes it off on [Network](console.md#network). Until the run starts, the task has **Close the site again** beside Withdraw. Withdraw takes the answer back and not the site: the To do that asks again says it is open now, and **What was closed to pi** under it has Close the site again.
- **The comment on the issue** says that you chose another way, and not which one, and names no site.

**The same To do does not come back.** An answer other than Done is kept with what is [settled](#what-is-settled) on the task: the tool gives pi the call back unless it says in `changed`
what is different now. That counts for To dos alone, so pi can still ask you a question about it.

**Do this every time** keeps your answer as a rule of the project, in words you can change first. It is never ticked for you. Every later run of the project reads it. It stands on the
project's [Knowledge page](knowledge.md) and under [Answers](console.md#what-is-settled-for-a-project) in its Settings, where you change it or take it back. Taking the answer back leaves the rule.

**For an [always-on automation](residents.md#its-questions)** the site opens for the automation that works on the issue, and the preview names that one. Where that is not known, it opens for the project
or for everyone. You answer it in Needs you, on the page of the task it is about, or on the automation's own page (issue #1872). Nothing stops such an automation from asking for the same again.

**On a task on a folder** there is no automation whose list a site could go on, so no site can be opened from there. The other answers work.

It needs a worker of this release, which writes `PI_REQUEST_TRIED`, and a job image and a console of this release. With an older image the pages still have every answer and what pi-dispatch counted.

### What pi never asks, and what a reply does

**pi never buys or books anything, and never asks how to pay.** The tool says so to the model, and there is no field for a
card, an account or a password. pi-dispatch cannot check that a thing was done: it takes the person's word.

**The cost is shown, and never added up.** It is pi's estimate, in its own currency, of money pi-dispatch does not spend.
No cap, budget, total or report of pi-dispatch counts it.

**A reply on the forge does not report a To do, in either mode.** The worker's comment under the agent's says that when the
To do opens. A comment with the trigger's phrase starts an ordinary run and leaves the To do open, also when that run goes
on in the saved conversation. While the comment trigger is [switched off](triggers.md#a-name-and-switching-one-off) it starts
none, and the reply says so and that the To do is still open. An operator reports one in the console, on [its task's
page](console.md#a-to-do-on-its-task), beside the board or on the page of the run that asked. [`pi-dispatch chat`](chat.md#a-to-do)
with the address of its issue or pull request, or the id of the run that asked, does the same in a terminal, and the
[Assistant](fleet-chat.md#answering-for-you) may write a report or a day down on a card that the operator confirms:

| An operator | What happens |
|---|---|
| ticks steps, or takes a tick back | Each step keeps who ticked it and when, and pi reads which were ticked. The To do stays open |
| says it is ordered, until a day, or asks to be reminded on a day | The To do is held: see below |
| reports it done | With the reference, the date, [a photo](#a-photo-in-the-report) and a note, as far as they have them. A new run goes on with the report |
| reports that it cannot be done | With why. A new run goes on with their words and plans again |
| says it is no work for a person | pi looks it up, does it itself, does it another way or leaves it out: [when you don't agree](#when-you-dont-agree). A new run goes on with that |

What a person writes may hold nothing they cannot see, such as a zero width space: it is refused with the name of the field.

**A hold waits for a day and costs nothing.** It starts no job and holds no slot. The task is In line with its day,
Needs you no longer counts it, and its [follow-ups](follow-ups.md#what-the-words-mean) wait. A day is that day's start
in UTC, at most 60 days ahead. In resume mode it is also no later than the last day the saved conversation can be
resumed, the sooner of [`PI_SESSIONS_TTL_DAYS`](sessions.md) (14 unless you set it) and `PI_SESSION_MAX_AGE_DAYS`, and a
later day is refused with that reason. On its day the To do is in Needs you again, and an ordered one asks "Did it
arrive?"; nothing is queued for that. Another day for one that is held keeps who ordered it, when and the note, unless the
person writes another note, and keeps who moved it beside them. It then expires 30 days after that day, as a question does after it was asked. A
held To do is never the one a cap replaces, and a trigger that changes withdraws it only once its day has come. Merging
or closing the issue or pull request ends it, held or not. A run that asks for the same thing again, the same steps, day
and links in whatever words, keeps the ticks, the hold and a report in line. A To do with no steps is the same where its
words are. One that asks for something else under the same key starts with none of them.

**What the report starts.** One run of the trigger that asked, with the question, its steps, which were ticked, the order
and the report as its input. It runs under the trigger as the triggers file has it then: its model, its cap and turns, its
secrets and its image, and the preview names its model, its cap and its turns, or that it has [no limit](triggers.md#no-limit). In resume mode the run goes on in the saved conversation, on a pull
request too. Where the conversation is gone by then, the run starts without it and reads the same input. Where a run of the
same flow was just queued on the issue or pull request, or one works in that conversation, the report waits a minute and
asks again, so two runs never share a conversation.

**A report whose run does not start comes back.** A cap that is reached, an approval that still waits or a gate that changed
stops that run before its container. The To do then asks again, with its ticks and the report kept: a comment says so on its
issue or pull request, and its page says why. Once that is settled, **Send it again** on that page, or `/again` in
`pi-dispatch chat`, sends the same report once more. While a report waits in line the console takes no second one and no other
day: it says who sent it, and that report can be withdrawn until a worker takes it. A [question](#asking-again-and-the-caps) that takes an answer gets it back the same way.

**Who reads what.** The steps, the person's name, the cost, the links, the reference and every note are for operators. pi
reads the report, which steps were ticked, and for a To do that was ordered its day and its note. It never reads the note of
a reminder. A viewer and an agent's token read how many steps there are and how many are ticked, the day it is needed by,
whether it is held and until when, and whether it was reported as done. The comment on the issue or pull request says who
reported it and whether it was done, without the reference and the note: those go to pi, and stay in the question's record
for operators.

### Make a task of it

Some To dos are work for pi after all, or for a colleague who works from the issues. **Make a task of it**, the last line of an open To do, opens [New task](work.md#a-task-made-in-the-console) with its words filled in: a title, the text, and the steps that are not done yet.
For a folder's To do it is that folder's form, and where pi did not say which folder you pick it.
You change what you like, and make the task or add it to one that is there, as always. Nothing is made before you confirm.

- **The To do stays open.** It waits for your report as before. Report it, or take it away, once the task has done its work.
- **It names the task** from then on, with a link: "Made into api#171", or "Added to api#166" where you added it to a task that was there. It says so once the issue or the comment is really there, and it names the newest 5.
- **What you were writing in New task is kept.** It comes back when you press Cancel, or once this task is made. What you changed in a To do's words is kept for what it asks now: if it asks something else by then, its new words stand there and yours are put by. **Go back to it** under the words opens what was put by, and puts by what stands there.
- **Asked again**: pi asking for the same thing again keeps the links. Another To do in its place starts without them.

Only an operator has it, for a To do of a [project](projects.md), on a console that takes changes.

### A photo in the report

A To do may ask for one photo, by a name such as "The label on the new batteries" (issue #1475). The form for Done then has a file field, which on a phone offers the camera.

- **It is never needed.** Done works without it, and pi is told that there is none.
- **What it may be**: a JPEG, PNG or WebP photo of at most 2 MB, and 2048 pixels on its longest side. The browser makes a larger one smaller before it sends it. The console goes by the file's bytes, not by its name.
  Anything else is refused with the reason, and nothing of it is kept. A HEIC photo has to be saved as JPEG first; an iPhone usually does that by itself when a page asks for a photo.
- **What it says of you is taken out**: the place, the time, the device and every other hidden field. Only which way up it goes stays. What the picture itself shows stays, so look before you send it.
- **Who sees it**: operators, on the task and the run's page, or on the page of the always-on automation that asked. pi gets it as a file it can open. A viewer reads that there was a photo, and no more. An agent's token reads the same of a task's To do, and nothing of an automation's. The comment on the forge says nothing of it. Where the job's model cannot look at images, pi says so and goes on with the rest of the report.
- **Where it is kept**: in Valkey, beside the question, so it is in Valkey's backups too. It goes with the question's record, 32 days after that ended, and after an hour if you added it and reported nothing. All photos, with the [pictures of tasks](work.md#pictures-with-a-task), take at most 100 MB; past that a new one is refused.
- **From the terminal and the Assistant** a To do is reported without a photo. Add one in the console.
- **An [always-on automation](#questions-a-resident-asks)** may ask for one too, on a page of version 5 (issue #1653). It gets the photo as a file in its `/inbox`, beside the report that names it ([how](residents.md#a-to-do)).

It needs a worker of this release, which writes `PI_REQUEST_PHOTO`, and a job image and a console of this release.

**It becomes urgent by itself.** From one day before the day it is needed by, a To do is High wherever requests are
ordered, whatever the agent called it, unless it called it Blocking.

**A review can leave one too.** Where a review finds [a test only a person can do](follow-ups.md#a-test-nobody-ran), pi-dispatch asks for it on the task in the
same way (issue #1573), also where the automation itself may ask nothing. It names the commit, and says whether a merge grant may merge it once you report the test as done. It stands while the automation still has its review.

A To do needs a worker of this release, which writes `PI_REQUEST_TODO` wherever it writes `PI_REQUEST_FIELDS`, and a job
image of this release, which offers it only then. An [always-on automation](#questions-a-resident-asks) asks for one on a
page of version 2 (issue #1462), reported on its page and read from its inbox with no run.

## On a task on a folder

pi asks on a [task on a folder](work.md#a-task-with-no-forge) as it does on an issue (issue #1474): a question, a set, a choice, a yes or no, or a To do. Its automation arms nothing: every such task may ask.

- **Nothing is posted anywhere.** The question stands on the task (`ops-15`), and you answer it on its page, from Needs you, or with `pi-dispatch chat` and the run's id.
- **While its sandbox waits**, for the hours picked with the task, pi goes on in it with your answer, as it stood.
- **After that** your answer starts one more run, on a new copy of the folder, with what pi changed so far on top. The preview says what goes along, and names a file that you changed too. You can pick
  **Start from the folder as it is** instead, and add the folder's uncommitted work. A change you left out that way is kept until a later run has something in its place, and you can pick it again with a next answer. What git ignores, such as installed packages, and files too large to keep are not in the new copy; pi is told so.
- **Your answer is not lost.** Where no machine has the folder just then, or its run is refused, the question is open again after 5 minutes, says why, and has **Send it again**, which starts from the same place as before. The run goes on with the login of the run that asked, so its machine needs [that login](subscription-auth.md) as well as the folder. A run that goes on from what pi changed starts only on the machine that keeps that change. Where that machine is away or does not have the login, start from the folder as it is.
- **Meanwhile** the task shows what pi did so far. You can look at it and drop it. Apply comes once the question is answered or withdrawn. Dropping the task closes its question.
- **A person answers it**: no council, no answer rule and no draft.

It needs a job image with `folderQuestions`. On an older one pi stops and writes what it needs, and you use **Run it again** with your answer. A run that a schedule or a local event starts on a folder has no
task to ask on: `run.awaitInput` is refused there. Where pi should ask, add a task on the folder instead.

## Asking again, and the caps

One question exists per item, flow and key. A review that asks on every push updates the same question: a new
generation, one more ask, and no new comment. Once a person answered it, it is [settled](#what-is-settled). The fixed comment that says how to answer is posted only when a question
opens. An item holds at most three open questions per flow (a fourth key replaces the oldest) and eight in all.

**Give each decision its own key.** A second decision under a key that is still open takes the place of the first, with its waiting time, and
only a run that keeps its conversation (`resume`) tells anybody.

**A question asked while your last answer still waits for its run** opens once that run is over, with its own row and message. Until then your answer is that run's, also when it crashes and is tried again. It has to come from a run that began after your answer, and to ask something else. What an
earlier run asks is dropped, because it could not know that you answered. So is what a run asks that keeps its conversation, but for a To do. Nothing opens if its automation changed or its item was closed meanwhile.

**Ask only where a person has to decide.** Asking under a key that was answered is a new question: a new row on Needs you and a new
message. So a flow that only waits for a check, a nightly run or another piece of evidence says that in its report and ends without a
question. Nobody is reminded of it then, so the report says what is still to be seen. An always-on automation that sees an open question on
its issue writes a line about it on its page, and asks nothing itself: the console cannot know that two questions are one decision, and shows both.

Only these can change a question: an answer, which for a To do is a person's report; in resume mode the run that resumed
the asking run's own conversation, for every question but a To do; `withdraw_question` from a later run of the same flow
on the same item; an operator's withdraw on the console; a cancel of the waiting run that carries its answer; the run
that took an answer and never started, which gives it back; an operator's tick, hold and release of a To do; the
worker's sweep (expiry, the item merged, closed or gone, a changed trigger); and the cap, which passes over a To do
somebody holds. An unrelated run on the item, a label run or a push without an ask, never clears a question.

**An answer whose run never started is given back.** The new run meets every free check first: the deployment's
settings, the item, the trigger, the caps, an approval, the image. Where one of them refuses it, or the container could
not be started on any attempt, the question is open again, with a fixed comment on its item that says so and the reason
on its page. Where the question could not be written at that moment, the worker does it within half an hour. The same
goes for a run that somebody cancels after a worker took it and before its container starts. Answer it again once that
is settled. A run whose container started and then failed has used the answer: its retries read it again, and the
question stays answered.

**Where the conversation cannot be saved** (too large, its store locked, a full disk), a run of a resume-mode trigger that
asked still asks: the question is kept without it, its comment says that the run an answer starts begins without the
conversation, and it is answered as a fresh-mode question is.

## Answering on the forge

An answer is an ordinary comment that starts the item's comment trigger, so it passes that trigger's author rules
([triggers.md](triggers.md)), and the worker takes it as the answer before it spends anything:

- **Free text**: the next comment that starts the comment trigger, written while the question was open, is the answer
  (a question asked again keeps the time it opened, so a reply written before a push asked again still answers it).
  Its text without the phrase becomes the new run's input.
- **Approve or decline**: only `<phrase> /approve` or `<phrase> /decline [reason]` answers it. Any other request on the
  item runs as it would have.
- **Choice**: `<phrase> /choose <key>`, alone, with a key the question lists, answers it, and so does the next comment in your
  own words, as for free text. `/approve`, `/decline` and a `/choose` with a key it does not list run as they would have, and
  `/choose` never answers a question of another option. Where one asks for words and another offers choices on the same item,
  your words answer the one that asks for them.

The first answer wins. Once a question is answered it is no longer open, so a later reply on the item answers nothing:
it runs as the ordinary comment job it is, like any other request. Only a true race gets the fixed comment
`question-already-answered` and starts nothing: two answers taken at the same moment, or a console answer from a page
drawn before the question was answered. The answer's own run ends `completed` / `question-answered` with no container
and no spend, and queues the new run once; if that run is retried (the queue could not be reached, or the worker
restarted), the retry queues the same new run again and ends the same way, never as a paid run. The new run checks the
trigger again first: one that changed or is gone withdraws the question (`question-policy-changed`).

An answered question waits for its new run at most 30 days. Until the new run takes the answer, the worker queues it
again every half hour under the same job id, which the queue keeps once; after 30 days the question ends `expired`, and
the flow may ask again under the same key.

**A cancel holds.** Cancelling that run while it waits ends the question with it, from the console, the pi panel and
`pi-dispatch cancel` alike: the run never starts, the worker queues nothing for it, and nobody is asked again. The Question
card of the run page says that a cancel ended it. Withdrawing the question on that card does the same, and a new run still
queued is then refused when it is picked up, and spends nothing. The same goes for an answer to a saved conversation that
still waits in line when its question is withdrawn, expires, or is asked again for something else: it starts no run, and the item hears why. Cancelling an answer given on the console that no worker
has taken yet ends the question it was given to, whichever flow asked it, and no other question of the item; to answer again instead, withdraw the answer, which leaves the question open
([Answering a parked run](console.md#answering-a-parked-run)). Where Valkey stops answering in the middle of a cancel, the run
can be gone while its question still says that a run took the answer: the Question card then says so and offers **Withdraw the
question**, which is refused while that run's job still exists. Where a worker takes the run at the same moment, one of the two
wins: either the run goes on and the cancel says it started, or it starts nothing. A run on the item can start afterwards,
and its flow can ask again. A reply on the forge that no worker has taken is an ordinary comment until then: cancelling its
job leaves the question open.

The same holds on every forge: [GitHub](github.md), [GitLab](gitlab.md), [Forgejo](forgejo.md) and
[Azure DevOps](azure-devops.md). An Azure work item's close is not detected yet, so its question waits for an answer, a
withdraw or its expiry.

## Answering in the console and the terminal

Tasks' [Needs you](console.md#needs-you) lists every open question with what it asks, its item and how long it has
waited, the most urgent first. Its **Answer** opens [its task's page](console.md#a-tasks-page), where an operator answers it
(an answer box, Approve and Decline, or each choice) or withdraws the question, each through a preview and a Confirm,
recorded in the audit log ([answering](console.md#answering-a-request)). The preview shows the cap of the run the answer
starts. Until a worker takes the answer, **Withdraw** takes it back, and the question is open again as it was
([Answering a parked run](console.md#answering-a-parked-run)). A viewer sees the
questions and cannot answer. No agent tool can answer or withdraw a question; an agent's cancel of a waiting run ends the
question that run carries the answer of, and leaves one no worker has taken the answer of open.

A worker takes a console answer, and a report of a To do, as soon as it has a free place for a job: an answer starts no
container, so no pause window, slot of a project or a repository, lock, model check or host memory limit holds it. A report
still waits while another job of its item runs. The run the answer starts waits for all of them, as any run does. So
Withdraw, which takes back an answer no worker has taken, has only those seconds; after that, withdrawing the answered
question still stops the run it would start. Before 5.7.6 an answer met them too, and a deployment
whose default model is on a subscription refused every console answer (`auth-route-unbounded`), so the question came back.

[A set of questions](#a-set-of-questions) stands on its task's page one question at a time, its choices beside what the picked
one means, and is sent once every one has an answer ([how it works](console.md#a-set-of-questions-on-its-task)).

Every choice question also takes an answer in your own words, in either mode: the last row of its form on the task's page,
the box under its choices beside the board, or a plain reply on the forge. The run is then told that you chose none and reads
your words as the answer. A question of an [always-on automation](#questions-a-resident-asks) takes its choices alone, since
its program reads a key.

A console answer is also posted on the item, quoted under the operator's token name, as a reply on the forge would be
and as a resume-mode console answer already is: the item's thread holds every answer, whoever gave it. The preview says
so before Confirm. Leave anything private out of a console answer, as you would on the forge.

The console reads the newest 200 open questions skills asked, and beside them the newest 100 that residents asked
([below](#questions-a-resident-asks)), so neither kind takes the other's room. Past either, Home and Needs you
say how many more are open and not shown, and count them.

`pi-dispatch chat <run-id>` on the run that asked opens the reply view for an open fresh question; type the answer,
`/approve` or `/decline [reason]`, or `/choose <key>` for a choice question, and Enter previews it ([chat.md](chat.md)). An
open To do opens it in either mode, with [commands of its own](chat.md#a-to-do), as [a set](chat.md#a-set-of-questions) has; a To do opens also from the address of its issue or pull
request, where a newer run may have come since.

Where a question shows ([console.md](console.md)):

- **The Timeline page**: the run that asked keeps its green completed pill, and the question is the purple parked item
  beside it, under its cue's words. A To do somebody holds is not purple: its run says until when.
- **Needs you**, on Home and in Tasks: an item with its mark, its item and, for an operator, its words; counted in
  Home's headline.
- **Tasks**: its issue or pull request is a card in the board's Needs you lane, for an operator with the question and
  its choices ([the board](console.md#tasks)).
- **Its task's page**: the whole request with every way to answer ([console.md](console.md#a-tasks-page)).
- **The run page**: the same request while it is open; then a Question card says what the question's record says now
  (answered and continued as a run;
  replaced by a newer one; withdrawn and by whom; closed because the item merged or closed; expired), and the private
  copy for an operator, with a choice question's choices and the one taken.

`pi-dispatch status --target owner/repo#12` lists the item's open questions beside its jobs, a To do's with its counts, its
day and its hold.

**From a session.** `pi-dispatch requests list` shows every request that waits for you. `answer`, `report`, `tick` and `withdraw`
handle one. A session with a token of its own can do that for you, where you let it and within a limit a day: see
[A session that handles your requests](console.md#a-session-that-handles-your-requests).

## Questions a resident asks

A [resident](residents.md#its-questions) asks on its living page, with a `question` block of the same key, cue, options
and choices, where its entry says `"pages": {"questions": true}`. Its question is a record of the same store, shown in the
same places with the same fixed words: in Needs you, on Home and in Tasks, as an item that names the resident (linked to
its page), where it is answered, under the board's Needs you lane, and in the Always on tab's Needs a look. What differs:

- **Answered in the console only**, with the same action, `question-answer`, by an operator, never a tool (the
  [Assistant](fleet-chat.md#answering-for-you) may draft an answer as a card, which the operator confirms). It starts no
  run and spends nothing: the preview says so, its confirm is not a paid one, and its button reads Send the answer. An
  operator reads the question's words in Tasks > Needs you and on the board, and answers it on the resident's page. A
  read-only console shows the words too, and no choice.
- **No item, no comment, no run.** Nothing is posted anywhere and no flow continues: the answer reaches the resident as
  a file in its read-only `/inbox`, written by its own worker, once.
- **It goes when it leaves the page.** An operator cannot withdraw it: it goes when the resident takes the block off its
  page, or when its entry no longer asks (or goes), which withdraws it as `policy`. Pausing the resident leaves it open,
  and an answer given meanwhile waits for the resident's next start.
- **A request beside it.** Since issue #1495 a block may carry `request`, the same fields a job's question carries
  ([above](#a-request-that-explains-itself)) in the same bounds: a summary, a priority, what it blocks on its item's forge,
  what each choice does, a recommendation, details and links. On a page of version 4 a detail shows [pictures and tables](residents.md#a-picture-or-a-table-with-a-question) too (issue #1704). Every page that draws the
  question draws them as it draws a job's, for an operator, and the priority orders Needs you for everyone. A question that
  names a task is that task's row on Home, the board and Needs you: its reference, its project and its title, and its
  choices (or Approve and Decline) as buttons that each open the same preview its page opens. A worker of an
  earlier release refuses such a page, and so does a console of one, so write it only once every worker and console runs this release.
- **A To do** (issue #1462), on a page of version 2: the same `todo` as a job's, ticked, held until a day and reported by a
  person on the resident's page, never answered as a question. Its report reaches the resident's `/inbox` as its answer
  file does ([residents](residents.md#a-to-do)), starts no run, spends nothing and posts nothing; a hold asks nobody until
  its day. Its record is of version 4, which an earlier console reads as newer and does not show.
- **Up to 50** at a time, one per block on the page, and at most 100 opened an hour. Its words show in Tasks > Needs
  you, cut at 160 characters, and on the board's cards, cut at 300 characters, with a link to read them whole on its page.
  Its task's page, the board's open task and the resident's page draw them whole, with their line breaks (issue #1495), so
  a question written as lines reads as lines; past what one panel holds (128 KiB of words) the rest stay cut there too,
  with the same link.

A resident's question in the lifecycle below: `answered` waits for its resident's worker to deliver it (a stopped
resident's waits for its next start); `claimed` is delivered to its `/inbox`; `withdrawn` by the page, or because its
entry stopped asking; `closed` because its block left the page after it was answered, or its entry was removed after
it was delivered. An earlier console does not show a
resident's question at all.

## A trigger that changes

A question belongs to the trigger that asked it, as that trigger was then: its event, its forge, its flow and how it asks
(fresh or resume mode). Change any of them, or remove the trigger, and the question is withdrawn as
`question-policy-changed`, with the fixed comment on its item:

- an open question at its next check (the worker looks at each open question about every half hour), and a
  [To do](#a-to-do) somebody holds only once its day has come;
- one that is being answered, before the answer is taken: the console's preview refuses it by name, and the worker queues no
  run;
- an answered one when its new run is picked up: that run is refused before it spends anything.

What started the run that asked is part of it: the label it carried, or the phrase of the comment. Take that label or
phrase off the trigger, and the question is withdrawn as if the trigger were gone, also where another trigger with the
same flow stands in its place. A label added beside it changes nothing.

Where the trigger stands in the file is no part of it: a rule added above it, or a file put in another order, moves it
and keeps its questions. Where another trigger asks on the same label or phrase with the same flow too, such as one you
wrote to replace it, or the only one left stands at another place, a trigger is the one that asked only if its run is made
of the same things as then (its model, turns, cap, secrets, image, instructions, leave to merge and the rest of its `run`);
otherwise the question is withdrawn, so a replacement never answers for the trigger it replaced. Its place alone counts only
for a question asked under a release before this one.

One case looks the same as an edit and cannot be told apart: the trigger that asked is deleted, and another with the same label
or phrase and the same flow is then the only one and stands on its row. That one answers, with its own cap and secrets.

[Switching the trigger off](triggers.md#a-name-and-switching-one-off) changes none of it. The question stays open and takes its
answer, a To do is held, comes back on its day and is reported, and the run that goes on with it has the model, the cap and the
secrets the trigger has in the file. What is switched off only starts nothing new.

A change to anything else where the trigger stands, such as a model, a cap, a secret or a limit, keeps the question while
it is the only one that asks so, and the new run runs under the trigger as it is then. A GitLab merge request trigger that matches by label (`on.any` or `on.all`) keeps its
questions like any other: its event is the trigger's own, `pull_request`, though GitLab reports the match as a label. In
the console, the preview of a flow edit on a trigger's card says how many of its open questions the change withdraws and
names each new run in line it refuses ([the edit preview](console.md#what-a-triggers-jobs-get)). A reply on a trigger
with a random pool meets the pool check first, so after a pool edit it is refused as `model-selection-policy-changed`
and answers nothing.

## Lifecycle at a glance

A [To do](#a-to-do) has the same states: `answered` means a person reported it, and one somebody holds stays `open`, not
purple, until its day. An answer whose run never started puts a question back to `open`.

| State | Means | Shown |
|---|---|---|
| open | waiting for an answer; with `run.pauseHours`, maybe in [a sandbox that waits](#a-sandbox-that-waits) | purple |
| answered | answered; the new run is queued (queued again every half hour until it takes the answer) | not purple |
| claimed | answered, and the new run started (or, in resume mode, the conversation resumed; or the sandbox that waited went on) | not purple |
| withdrawn | by the flow, an operator, a cancel of the run that carried its answer, or because the trigger changed; a resident's, by its page or its entry | not purple |
| closed | the item merged, closed or is gone; a resident's answered question whose block left its page | not purple |
| expired | unanswered 30 days after its latest ask, or answered and never taken by the new run within 30 days | not purple |
| superseded | replaced by a newer question on the same item and flow (the cap) | not purple |

A question that ends is kept a day past a job's 31 days, so a run page can still say what became of it.

## Worked example: a review that needs the owner

A review skill holds `REVIEW_TOKEN`, so it cannot use `run.resume`. When its verdict is "owner" (the change edits an
owner-only path), it asks the owner, and the owner's decision starts a new review run that acts on it.

The triggers file, with the comment trigger the answers come through:

```json
{
  "version": 13,
  "triggers": [
    {
      "on": { "type": "pull_request", "action": ["opened", "synchronize"] },
      "run": {
        "kind": "github",
        "flow": "review",
        "secrets": { "REVIEW_TOKEN": "op://ci/review-token" },
        "awaitInput": true
      }
    },
    { "on": { "type": "comment", "phrase": "@pi" }, "run": { "kind": "github", "flow": "fix" } }
  ]
}
```

`awaitInput` without `resume` is a fresh-mode question, which needs triggers file version 13: a file written by hand
that holds one declares `"version": 13`, or the loader refuses it. The console and the trigger tools write the version
for you ([triggers.md](triggers.md#the-files-version)).

In the skill:

1. Review the change as usual.
2. If the verdict is **owner**: post the review on the pull request (with the reason the owner is needed), then call
   ```
   await_human_input({
     key: "owner-decision",
     cue: "owner-decision",
     options: "approve-decline",
     question: "PR #1360 edits deploy/prod.yaml, an owner-only path. The review found nothing else. Approve the change as it is, or decline with what should change?"
   })
   ```
   The review was posted as a pull request review, not a comment, so `questionCommentId` is left out.
3. **Otherwise**: if an earlier run asked the owner and the change no longer needs them, call
   `withdraw_question({ key: "owner-decision" })`, and finish the review as usual.
4. **On a continuation** (the job's `/job/event.json` has a `question` block): read `question.decision`
   (`approved` or `declined`) and the owner's words in `comment.body`, then act on them, for example by setting the
   review's own check to passing on `approved`, or by asking for the change the owner described on `declined`. Ask again
   only if a new question comes up.

A push while the owner thinks re-runs the review: it asks again under the same key, which updates the one question
and posts no comment. A merge closes the question within half an hour: the worker reads each open question's item at
most that often.

## Worked example: fix, review or skip

A review skill finds that a migration fails and lets the owner pick what happens next. It runs under a fresh-mode
trigger like the one above. It posts what it found on the pull request, naming each choice's key so a reply can use it,
then calls:

```
await_human_input({
  key: "next-step",
  cue: "decision",
  options: "choice",
  choices: [
    { key: "fix", label: "Fix it in this pull request" },
    { key: "review", label: "Ask for a review first" },
    { key: "skip", label: "Leave it for now" }
  ],
  question: "The migration fails on the payments table. Fix it in this pull request, ask for a review first, or leave it for now?"
})
```

The worker posts the fixed comment for a choice question: reply with the comment phrase, and `/choose` with one of the keys
the question names, or your own words.

- **In the console**: the pull request's [task](console.md#a-tasks-page) shows the question with its three choices and
  what each does: "Fix it in this pull
  request", "Ask for a review first" and "Leave it for now". Each opens a preview that names the choice and the cap of the
  run it starts; Confirm queues the answer, which is posted on the pull request as `/choose fix`, under the operator's
  token name. A viewer sees that a question waits, and no buttons.
- **On the forge**: a comment `@pi /choose fix` answers it, and so does `@pi fix it, but on a branch of its own`. `@pi
  /approve` or `@pi /choose later` (no choice of that key) runs as the ordinary comment job it is.
- **The new run** reads the answer in `/job/event.json` (trimmed here):

  ```json
  {
    "comment": { "body": "/choose fix" },
    "question": {
      "key": "next-step",
      "cue": "decision",
      "options": "choice",
      "text": "The migration fails on the payments table. Fix it in this pull request, ask for a review first, or leave it for now?",
      "choice": { "key": "fix", "label": "Fix it in this pull request" },
      "askedRunId": "gh-review-2f6a"
    }
  }
  ```

  and acts on `question.choice.key`. Read the key, not the label: the key is what the person chose, the label only the
  words the button showed. The prompt's question block says the same, the label fenced as the question is. An answer in
  somebody's own words has no `choice`: `comment.body` is what they wrote, and the prompt says that they chose none.

In resume mode the same question resumes the saved conversation: a console button sends `Chosen: fix (Fix it in this
pull request)` as the reply, and on the forge any reply resumes it, `/choose fix` among them. An answer rule
([answer-rules](answer-rules.md)) starts no draft for a choice question in either mode: the pick is a person's, and
its park passes as `choice-question` before anything is spent. A project's [council](council.md) does look at one, as it
does at an approve or decline question. A person answers it, unless you [let the council decide](council.md#let-it-decide): then it may
settle a fresh-mode question by one of its choices, and the run goes on as it would after your answer, told that no person gave it.

## Reasons

`question-answered`, `question-already-answered`, `question-superseded`, `question-policy-changed`,
`question-state-unavailable` and `job-image-questions-unsupported` are explained in [reasons.md](reasons.md).
