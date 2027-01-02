# Roadmaps

A roadmap per project says which open issues and pull requests are worked on now, next, later, or not at all, and
why. A flow keeps it current, or [a command of yours](#a-command-that-writes-it) where the order follows from facts; pi-dispatch checks each update, keeps the roadmap, and decides what of an update applies
on its own and what waits for you. Issue #1254.

This page covers the roadmap job, its modes, what each update becomes, the Roadmap tab where you move, pin and settle
what waits for you, what a move does to your goals, its timeline, one item's page and an update's, when it updates on its own, drive, which starts runs
from Now, every project on one timeline (Projects, Timeline) and the central lists (Projects, Lists).

## How it works

1. A cron entry with `"roadmap": { "project": "<id>" }` runs a flow every day (the example's is
   [`examples/roadmap`](../examples/roadmap/README.md)).
2. Before the job starts, the worker reads the project's open items and their links from each member repository
   ([`INT-ROADMAP-ITEMS`](../specs/interfaces.md)) and writes the facts to `/job/roadmap.json`: references, lanes,
   places, pins, links, your goals for the flow, each [goal](#which-goal-a-move-is-for) with its day and slack, and your limits. No title, no issue text, no author. It also reads what each
   repository closed in the last 14 days, for the Timeline ([What was done](#what-was-done)); the job never gets that.
3. The flow reads what each item says with its own read-only token, decides the lanes, and writes
   `/outbox/roadmap.json`.
4. After the job completes, the worker checks the update and keeps it as your settings say. The run page's
   **Session and plan** panel says what became of it.

The flow never changes anything on the forge, and no job can change the project's mode, goals, goal, switches or limits.

## Turn it on

Add a `roadmap` block to the project in `projects.json`. A file holding one is written at `"version": 2`:

```json
{ "version": 2, "projects": [
  { "id": "web", "members": ["github:acme/web", "github:acme/web-sdk"],
    "roadmap": { "mode": "keep", "goals": "Stable exports for the billing launch on 15 Jan.", "nowLimit": 2 } } ] }
```

| Field | What it is | Default |
|---|---|---|
| `mode` | `off`, `advise`, `keep` or `drive` (below) | required |
| `goals` | your goals for the project, in your words, at most 600 characters. A character nobody sees is refused when you save them, and left out when an older file holds one | none |
| `hour` | the hour (UTC) of the daily update | none |
| `nowLimit` | how many items Now holds at most, 1 to 10 | 2 |
| `movesPerUpdate` | how many items one update moves to another lane on its own, 0 to 20 | 3 |
| `alone` | what keep and drive mode change on their own: `reorder`, `next-later`, `add-later`, and, only where you add them, `into-now` with `out-of-now`, and `drop` ([below](#what-the-flow-may-do-in-now)) | the first three |
| `command` | the one command of this deployment that may write it beside a flow ([below](#a-command-that-writes-it)). You write it in the file; nothing else does | none |

Or open the project's Roadmap tab in the console and choose a mode, the limits and what the flow may change alone under
Settings; the console writes the same block, with a preview and a confirm. Then add the cron entry to your triggers file, as the example's README says. `run.roadmap` is only for a cron entry on
a folder (`kind: "local"`), never beside `run.portfolio`. Beside `run.command` the project has to name that command.

### A command that writes it

Where the order follows from facts, such as what blocks what, a date or what is merged, a script can write the same plan each time
and no model has to copy it. Let a [command](triggers.md) of your deployment do it:

1. **Stage the command.** It is a pi extension command, in a staged package or in the deployment's own `extensions/`. Its handler
   reads `/job/roadmap.json` and writes `/outbox/roadmap.json`, as a flow does. One that asks no model costs nothing.
2. **Allow it, in `projects.json`.** Give the project's `roadmap` block `"command": "<name>"`: the name alone, with no `/` and no
   arguments. The file is then written at `"version": 11`. Only a person writes this: no tool, no agent and no button does.
3. **Run it from the cron entry**, with `"command": "<name> <arguments>"` in place of `"flow"` and `"task"`. The triggers file is then
   at `"version": 30`.

```json
{ "on": { "type": "cron", "id": "roadmap-web", "pattern": "0 6 * * *" },
  "run": { "kind": "local", "folder": "/srv/roadmap", "command": "plan web", "roadmap": { "project": "web" } } }
```

- **Any other command is refused** before its container starts and spends nothing (`roadmap-command-not-allowed`, which names the
  setting). `pi-dispatch doctor` and the Roadmap tab say so before the first run, and Update now is then not offered. If you take the name away while a job runs, its
  update is refused too.
- **The command is yours, never the repository's.** If the folder registers a command of that name and your deployment does not, the
  run stops (`command-not-deployment`). If both do, it stops as well (`command-unregistered`). An extension in the folder still
  runs inside the job, as it does for a flow, so keep the folder one you trust.
- **Everything after it stays the same**: the size limits, the moves an update may make, the modes, the pins and the requests for
  you. What the command puts in Now counts as the flow's, so drive does not start it by itself.
- **The pages name it.** The Roadmap tab, What changed, an item's page and the update's page say which command wrote a plan.
- **The job image has to be new enough** to check where a command comes from (`job-image-command-source-unsupported`).

## The modes

- **off**: no roadmap job runs. A roadmap job of such a project is refused before it spends (`roadmap-off`).
- **advise**: each update is kept as a proposal and nothing changes.
- **keep**: what is inside `alone` and `movesPerUpdate` applies; moves past the limit are clamped. New goals are always a
  request for you, and so are a move into or out of Now and a drop to Not planned until you switch them on
  ([what the flow may do in Now](#what-the-flow-may-do-in-now)). A new issue joins Later on its own only when
  `add-later` is in `alone`; otherwise it waits on no lane until you place it.
- **drive**: keeps the roadmap as keep does, and records what it would start (its shadow, below). It starts nothing
  until its real starts are switched on ([real starts](#real-starts)).

A pinned item never moves, whatever the mode.

### What the flow may do in Now

Two switches under **How this roadmap is kept** let an update do more without asking. Both are off until a person turns them
on, with a Confirm; no agent, job, resident, chat or council can. A file that holds either is written at `"version": 5`.

| Switch | In `alone` | Off | On |
|---|---|---|---|
| Move items into or out of Now | `into-now` and `out-of-now`, always both | each such move is a request for you | the update makes them |
| Drop an item to Not planned | `drop` | each drop is a request for you | the update drops it, with its one line reason, also one you placed yourself |

What still holds with them on:

- **Pins.** An item you pinned stays in its lane, whatever the update says. One you placed and did not pin may be dropped or
  moved like any other, since that is what these switches allow. Pin what must stay.
- **Work under way.** An item with a job queued or running, or with a question open to a person, is neither dropped nor taken out
  of Now by an update: it stays, and the change is a request for you that says so. The queue of every machine counts, one that is
  switched off too. Where pi-dispatch cannot read all of them, the item stays, and the request says that.
- **The Now limit.** An update never fills Now past `nowLimit`. What leaves Now goes first, so a swap fits a full Now; a move
  that does not fit is a request for you, which says that Now is full.
- **The moves of an update.** Every item that changes lanes counts toward `movesPerUpdate`: into Now, out of Now, dropped, or
  between Next and Later. The rest are clamped, and stay where they were. A new item that joins Later does not count.
- **Dropping from Now** needs both switches, since it is both.
- **A fresh roadmap.** An update written against a roadmap that moved since is refused whole, and so is one within 10 minutes of
  the last.
- **Undo.** Every change is on What changed, and its Undo puts the item back. An item the flow put into Now, which you then take
  out and put back with Undo, is still the flow's. An Undo starts no run a second time either ([real starts](#real-starts)).
- **Drive starts nothing the flow put in Now.** Only an item that you, an agent, a job of the project or a resident put there, or
  that is pinned there, is one drive may start. This is so with the switch on and off. To let drive take one, pin it to Now, or
  move it out of Now and in again. Moving it up or down inside Now does not count, whoever does it: that says what comes first,
  not that a run may start. While the switch is on, an item that stood in Now before pi-dispatch recorded who put it there does
  not count either, and the same two ways let drive take it.

In keep and drive mode a project's [council](council.md#the-roadmaps-requests) can look at what waits for you first, where its
settings name the roadmap. Each request then says what the council came to, and you still settle it here. One a member flagged says so, and leaves out the
flow's reason for it. Where the councils could not be read and a flag is counted, a line says that, and no request gives the flow's reason.

## What an update becomes

The run's record carries `roadmapUpdate`: `applied`, `proposed`, or `refused` with its reason. The reasons are in
[reasons.md](reasons.md#roadmap-update-reasons). The ones you will meet:

- `plan-stale`: the roadmap changed after the update was written against it. Nothing to fix; the next update starts
  from the current roadmap.
- `plan-too-soon`: the update came less than 10 minutes after the last one kept.
- `plan-invalid`: the update broke a rule of the format; the run page names the field and the rule.
- `plan-absent`: the job completed without writing an update.

### What an item waits for

An update may say which items wait for a person, so the Timeline draws them as parked rather than as waiting for a
Now slot (a pull request waiting for your review has no question in Needs you to show it):

```json
"waitsFor": { "github:acme/web#12": { "who": "owner", "since": "2026-12-03", "why": "Its pull request waits for the owner's review." } }
```

- Each item is one the update places on Now, Next or Later (`unknown-ref` otherwise: a dropped item waits for nothing),
  at most 400.
- `who` is `owner`, `person`, or the flow's own name for whom it waits, one line of at most 40 characters; `since` the
  day it began waiting (`YYYY-MM-DD`); `why` optional, one line of at most 140. A wait that breaks a rule refuses the
  update as `plan-invalid`, with `waitsFor`, `waitsFor.who`, `waitsFor.since` or `waitsFor.why` and the rule.
- In keep and drive mode a wait applies as a forecast does, but whether an item still waits is each update's word: an
  item the update places without one no longer waits, and one it leaves out keeps its wait. In advise mode the waits
  come with the proposal, applied when you apply it. A person's move keeps an item's wait.
- `/job/roadmap.json` holds `waitsFor` too: each item that waits and since when (never whom for or why, which are the
  flow's words), so an update that still finds it waiting keeps its day. Its presence says the worker takes waits: a
  worker of an earlier release refuses an update that holds `waitsFor` whole, as `plan-invalid` (`plan`,
  `unknown-key`), and applies nothing of it. The example flow writes waits only when the snapshot has the key.

### Which goal a move is for

With goals in the snapshot, an update may say for which goal it places an item, and **Changed today** then says that this goal needs it:

```json
"forGoal": { "github:acme/web#15": "g0123456789ab" }
```

- Each item is one the update places, and the value is a goal's id from the snapshot's `goalList`. Anything else refuses the update as `plan-invalid`, with `forGoal`. An id that no
  goal has any more is left out, and the move stands.
- It gives no item a goal: a person does that, or pi when it [looks at the goals](goals.md#let-pi-organise-them).
- `/job/roadmap.json` holds `goalList`, at most 40 goals the project's items work for: each one's id, name, day, days of slack and how many goals it helps. Each item has `goal`, the id of the goal it is
  for or null. `goalList` is null where the goals could not be read or left no room. Its presence says that the worker takes `forGoal`: one of an earlier release refuses such an update whole,
  as `plan-invalid` (`plan`, `unknown-key`).
- The example flow puts what a late goal needs first, then what helps the most goals. It never moves what you pinned.

### What a goal waits for

An update may name the decisions its project's goal waits for (issue #1573). They stand in [Needs you](console.md#needs-you), a line for each project, and on the page of each [goal](goals.md) they hold up. A person decides them:

```json
"decisions": [{
  "id": "price", "question": "Do we launch with a free plan?", "why": "The price page and the sign-up both wait for it.",
  "choices": [{ "label": "Yes, a small one", "effect": "The sign-up needs no card." }, "No"],
  "suggested": "No", "unblocks": ["github:acme/web#12", "github:acme/web#14"]
}]
```

- **At most 20.** `id` is 1 to 24 letters, digits, dots, underscores or hyphens. `question` is one line of at most 200 characters and `why` one of at most 280. There are 2 to 4 `choices`, each a label of at most 80
  characters, with an `effect` of at most 140 where it helps. `suggested` is one of the labels. `unblocks` names up to 20 of the project's open items. A decision that breaks a rule refuses the update as `plan-invalid`, with its field and the rule.
- **The list is the whole list.** One an update leaves out is asked no more, and **What changed** on the Roadmap tab says so. An update without `decisions` leaves the list as it was. An empty list clears it.
- **They are kept in every mode**, advise too: a decision moves nothing on the roadmap.
- **The one that holds up the most stands first**, counted in items that are still open. Then comes the one asked longest ago.
- **Keep the exact words of a question.** What a person decided is decided for its question and its choices, whatever the `id`. Capitals and white space may differ and nothing else. In other words or with other choices it is a new question: it is open, and the page shows what was decided before beside it.
- **In the same words it is not asked again**, unless the update says in `changed`, one line of at most 280 characters, which fact changed since.
- **The whole update stays under 128 KiB**, the items, their reasons and the decisions together.

**To answer**, pick a choice or write your own words in Needs you, on the goal's page or on the Roadmap tab, and confirm the preview. The answer is kept with your name and the time. Every later run of the project gets it
as [settled](questions.md#an-answer-for-the-whole-project), and so does the next update. It starts no run and costs nothing. **Undo** takes it back, but not another answer of the project that yours replaced: the preview says when there was one. Only a signed-in operator can answer: no council, answer rule, job,
tool or Assistant can. A viewer reads how many are open and since when, and none of the words.

**How long runs get an answer.** The project's list of settled answers holds 25 answers and 48 KB, and it is gone 35 days after the last run that read it. The Roadmap tab says at a decision when runs no longer get its answer. The next update still gets it.
Runs also do not get an answer while the roadmap asks that question with other choices or other marks: they could take the old answer for one to the new question.

pi-dispatch does not write the answer into your repository's own document. `/job/roadmap.json` holds `decisions`: what is open with its choices, so a flow can keep their exact words, and what was decided with its day and no name. A flow reads that and may update the
document. Its presence says the worker takes the key: a worker of an earlier release refuses an update that holds `decisions` whole, as `plan-invalid` (`plan`, `unknown-key`). The example flow writes them only when the snapshot has the key.

## When it updates

Beside its trigger's own schedule, a project's roadmap updates on its own:

- **15 minutes after an event**: a run of the project that failed or ended parked, or an item on its lanes that was
  closed or merged on the forge (pi-dispatch reads the project's open items again every 30 minutes to see this). The
  first event counts: more events in those 15 minutes do not push the update back. A roadmap update's own run is never
  an event.
- **Daily at the project's `hour`** (UTC), when no update was kept since that hour today.
- **Update now**, on the Roadmap tab: a person starts the project's roadmap trigger once, a paid run with the same
  preview and confirm as Fire now. Fire now and a tool never start a roadmap update.

Each update runs on the host that serves the project's roadmap trigger, through that trigger's own job. An update
that is due is skipped when one was kept within the 15 minutes before it or since, and waits while a run of the
trigger is already queued or running, so the cadence does not start a second paid run beside one that is coming. Two
updates started by hand or by the schedule close together still both run, and the later one is refused as too soon
when it finishes (within 10 minutes of the last one kept).

## The Roadmap tab

Each project has one, at `/projects/<id>/roadmap` (Projects, then the project, then Roadmap), drawn as the WorkRoadmapCalm card
draws it (#1674). It answers what is worked on now, and for which [goal](goals.md). The timeline has a tab of its own beside it. Links and bookmarks to
the page's earlier parts still open them ([console.md](console.md#roadmaps-the-timeline-and-lists)).

- **A row for each goal** this project works toward, the one that ends first on top, with its day, its slack or how late it is and the goals it helps. Its
  name leads to its own page. Across stand **Now** (of its limit), **Next** and **Later**, with each item in the row of the goal it is for. The last row, **No goal**, holds the rest.
  A goal of another project that an item here is for has a row too, with that project's name. Eight rows and six items a lane are drawn, and a line says how many more there are.
- **Where no task has a goal yet**, a goal of the project counts everything in Now and Next. With one such goal the items stand in its row, and the row says why. With several they
  stand under No goal.
- **A pull request that closes an open issue** is that issue's work: it stands in the issue's row, and gets its goal from it.
- **An item** shows its state as a mark, its title for an operator and its reference. Its button opens what else is known: the flow's reason, its forecast, what
  holds it, what it cost so far, where it can go, its goal, and **Pin**. An item whose goal ended, or is proven and has left the Roadmap, says so and stands under No goal until somebody gives it another. So does what a goal still had in Next or Later when you said that it is completed.
  One that the last read no longer found open says Done, and leaves at the next update.
- **pi suggests**: of the moves the last update asks you for, the one that helps the goals most, with what it does to each. **Move it** and **Not now** are the same as on the request
  itself. A move the council flagged is never suggested. No model is asked for this.
- **Changed today**: what moved today and which goal needs it. **All, with Undo** opens the whole list.
- **The rest of it** has a line for each other part of the page, with how it stands now. A line opens its part.
- **The state of the roadmap** stands above the rows where there is something to do: no roadmap yet, no trigger keeps it, its automation switched off, the first update not run, the last
  update refused or clamped, the forge mirror not written, items closed on the forge, a console that takes no changes. A project with several repositories has a filter per repository.
- **Short references**: a reference drops what every repository of the project shares: the forge when they are all on
  one forge, the owner when they all have one owner (`web#12` for a project of `github:acme/web` alone,
  `github:billing#41` for `github:acme/billing` and `gitlab:acme/billing-ui`). A reference of a repository that is not
  one of the project's stays whole. Point at one for the whole reference; forms and the tables keep it whole too.
- **Moving items**: drag an item to another lane, or up and down its own; the place it will land shows while you drag.
  Take hold of it anywhere but its reference, which opens the item's own page.
  Hold Cmd (on a Mac) or Ctrl and click items to pick several, then drag one of them to move them together, in the order they stood. On
  a phone, and from the keyboard, the small button of an item opens **To the top**,
  **Up**, **Down**, **To the bottom**, one button for each other lane, its goal, and **Pin**. A move that changes no goal's slack applies at once: the board
  is drawn again where you are, a line above it says what moved and where, a screen reader hears the same, and **Undo** beside it puts each item back in its lane at its place, as the
  roadmap is then (an item that was on no lane goes off the lanes again). A move that changes a goal, or that would fill Now past its limit,
  shows its preview first ([below](#what-a-move-does-to-the-goals)). Moving a pinned item takes its pin with it; no
  update moves a pinned item, and a request about it waits until you take the pin off. Moving needs JavaScript, as
  every change on the console does. Viewers, and a console that takes no changes, show no drag and no Move.
- **Giving an item another goal**: drag it to another row, or pick the goal in its menu. A drop on another row's lane does both at once: the goal and the lane, with one preview and one
  Undo. No goal takes its goal away. Only a signed-in operator can; an agent moves items between lanes and gives none a goal.
- **Adding items**: under **Beside the lanes**, the **Add** box, **Not on the roadmap** and **Make a new item**
  ([Adding and making items](#adding-and-making-items), below).
- **Waiting for you**: a line for each thing that waits: an item a run parks (Answer it, in Needs you) or a resident
  asks about (its question on its page), an item the flow's update says waits for you, and then what the update left:
  in advise mode its whole proposal, with Apply the proposal and Keep as is; in keep mode each request the flow could
  not make alone (new goals; a move into or out of Now or a drop whose switch is off; a move into Now while it is full), with why it waits, what Apply and Keep as is each do, the
  flow's reason and what the project's council made of it. Each is checked again against the roadmap as it is when you
  answer: a proposal made on an older roadmap, and a request whose item moved, closed or is pinned, are refused with
  what to do. Tasks > Needs you lists each project whose roadmap waits for you, and Decide on its row opens this list.
- **What changed, and why**: a line for each change of the roadmap's log, newest first: what became of it, who made it
  (the flow with its run, a job, a resident, a person or an agent) and when, and for an operator the flow's reason for
  where the item stands. The newest line of an item that still stands where that change put it has **Undo**, which moves
  it back, as a move does.
- **How this roadmap is kept**: the mode (Off, Advise, Keep, Drive), the limits (how many Now holds, how many moves an
  update makes, a row each with its box) and, folded, what the flow may change alone (a switch each for reordering Next
  and Later, moving between them, adding to Later, moving into or out of Now, and dropping; the goals are never the
  flow's alone), with **Preview changes**. A project with no roadmap yet starts from projects.json's defaults: off, Now
  of 2, 3 moves an update, the first three switches on and the last two off. A change that only narrows what the flow may do (a lower mode or
  limit, a box unticked, nothing else changed) applies at once, with its Undo; one that widens it, or turns drive on,
  shows its preview and waits for your Confirm. Then, each folded: when and how it runs (its automation, its schedule,
  the daily hour, and 15 minutes after an event; its flow, folder and model; its pinned issue), and your goals in a box
  of their own, with **Save goals** (always a preview and a Confirm), **Clear the goals**, and **Draft them with the
  Assistant** where one is declared (**Change these words** under the goals opens it; a goal's name and day are changed on its own page). **Last update** at its head opens the newest
  update's own page ([an update's own page](#an-updates-own-page)). In drive mode, [drive's shadow record](#drives-shadow) as a bar with what it would start and its
  switches, and its record folded; what the Assistant may do here (read and say what is next; move, add or pin an item;
  apply a request, one into Now included, or a proposal, or keep the roadmap as it is; switch drive's real starts on at
  the bar, or off, or stop every project's drive; propose a new issue, which you confirm; draft the goals); and what
  never happens, in any mode.
- **Update now**, at the head of the page, runs the flow at once where a trigger keeps the roadmap (a paid run, with a
  preview; a person's).

Viewers see references, lanes, statuses, pins and pi-dispatch's facts, the goal's day, its slack and its path among them;
titles, the flow's reasons, the goals and a goal's name are shown to operators.
Every change is audited, and every change but an add on the board, and a move that changes no goal, goes through a preview and a confirm (those
apply at once, with their Undo beside them: the owner's decisions of 7 and 8 Dec 2026, #1294). An agent token may make the same changes at once
(below); the goals, the goal and its day, the mode, what the flow may change alone, Update now, drive's switch and making a new item on the forge are yours alone (an agent's
make is a card you confirm), and an agent never keeps new goals as they are for you.

### A goal and its day

[Goals](goals.md) say what the work is for: "Billing launch" on 15 Jan. That is not the `goals` text, which tells the flow what to steer by:
a goal is what pi-dispatch measures the roadmap against. A goal can have subgoals, helps other goals, and has a page of its own, where a person
makes it, changes it and gives it tasks. [How a goal works](goals.md) says which task is for which goal, what its path and its slack are, and
what each word about them means.

A roadmap shows each goal its project works toward as a row, with its day and its slack. **New goal** makes the first one. A goal with a day is a diamond on the project's timeline and
on **Projects, Timeline**, with the bars and links of its path outlined. A viewer sees the day, the slack and the path, and never the goal's name.

A project's `goal` in `projects.json` ([the field](projects.md#the-file)) still works. It is a goal from the start, and pi-dispatch only reads it there.

### What a move does to the goals

Before you confirm a move, its preview names every goal it changes, with the slack before and after: "Exports are stable: 1 day late now, 2 days of slack then". It
is worked out from the forecasts the roadmap holds, and no model is asked.

- **Into Now** an item starts today, or once what blocks it ends. **Into Next** it starts after the last forecast in Now. It takes as many days as its forecast said.
- What waits for the item moves back with it where it has to. Nothing is moved forward: nobody said that it could begin sooner.
- **In Later** a task has no turn yet, so a goal with a task of its own there is not in time.
- **"Slack not known"** is said where an item has no forecast, with the item named. A move of an item without one gives it none.
- The forecasts are kept with the move, so the goals' pages say what the preview said. **Undo** puts them back. The flow's next update makes its own.

Where the goals cannot be read, the preview says so and the move is still possible.

### Adding and making items

Under **Beside the lanes**, one of the lines of The rest of it, for an operator on a console that takes changes:

- **Add**: type the item as `#1589`, `web#1589`, `acme/web#1589` or `github:acme/web#1589` (`!3` for a GitLab merge
  request or an Azure DevOps pull request), or paste its address on the forge (an issue or a pull request on GitHub, an
  issue, work item or merge request on GitLab, an issue or pull on Forgejo, a work item or pull request on Azure
  DevOps), pick the lane and the end or the top of it, and press **Add**. The address is matched by its path against
  the project's repositories. Where `#1589` could be an item of several of them, pick the repository beside it. It
  applies at once, as a move does, with its **Undo** (off the lanes again).
- **An item the last read does not hold** (one opened since, or one past the read's 400 items) is read on the forge by
  the host that keeps the roadmap (the one that serves its roadmap trigger), then placed, usually within a minute. Its
  line under the box says **being added**, then where it went with its **Undo**, or why it was not placed (closed, no
  such item, a place that is no longer there). It is never read through Update now, which is a paid run. A roadmap with
  no trigger, or one that is off, has no such host, so the add is refused; an ask no host takes within 15 minutes says
  "no host took it" (a host stopped, or of an earlier release).
- **Not on the roadmap** (folded): each open item of the last read that no lane holds, with **Add to Now**, **Add to
  Next** and **Add to Later**, at once. A new issue waits here for you unless the flow may add it to Later alone.
- **Make a new item** (folded): a title (one line, up to 256 characters), an optional description (up to 8 KiB), the
  repository where the project has several, the lane and where in it. **Preview** shows exactly what is written and
  where; when you press its button the host that keeps the roadmap opens the issue with pi-dispatch's own identity on the forge
  (on GitHub, with the GitHub App a token minted with Issues write for that repository, with a PAT or the gh CLI that token as it is; the jobs' token on the other forges),
  recorded as yours, then places it as your move. Its line says **being made**, then the new issue's reference with
  its **Undo**, which takes it off the lanes: the issue stays open on the forge, since nothing is deleted there. An
  answer from the forge that does not say whether the issue was made (a timeout) is said as "not known whether it was
  made", and it is never asked again: look on the forge. Azure DevOps is not tested yet: the work item is made from its
  documented API, and the preview says so.

What you add or make is your move: in Now it counts for drive, and it is in the roadmap's log and audit file as yours.
Your title and description are kept only until the host has made the issue (or the ask expired), and the page never
shows them. While something is being added or made, the page draws the board again every few seconds, never while you
type in its boxes.

### One item's page

Each item has a page of its own, at `/projects/<id>/roadmap/<item>`, its reference one part of the address
(`/projects/web/roadmap/github%3Aacme%2Fweb%2312`, the `#` written `%23`), drawn as the WorkRoadmapItemCalm card draws it
(#1720). Every item on the lanes and in the timeline's table links to it.

- **Where it stands**: Now, Next and Later drawn, a block for each item and this one dark, with its place in words. Under it
  the flow's reason (an operator's), its marks as the lanes draw them, and a
  request on it that waits for you, with what the project's council made of it and the way to answer it on the tab. **Pin here** (or **Unpin**) and **Move** (to the top,
  to the bottom, or to another lane) are the tab's own actions: on this page each opens its preview, whose button
  makes it, with its **Undo** in the line that says it. An item that closed in the last 14 days says how and when; one
  that is open on the forge and on no lane has **Add to Now**, **Add to Next** and **Add to Later**; one the last read
  does not hold has the Add box with its reference in it, read by the host that keeps the roadmap first.
- **What it waits for, and what waits for it**: up to three items on each side, by title and lane, and how many more. They are
  the flow's order and the forge's links, across repositories and projects (an item of another project links to that project's page of it).
- **What it may take**: what an item of this project cost and took, the median to the 80th percentile of the items it
  closed as done in the last 90 days that runs worked on, as the last portfolio snapshot measured them (#1318, the
  numbers Budget split shows). It says so where some of those days or runs were not read, and "Not known" with why where
  fewer than 5 closed, or no portfolio job has run. Beside them, what was spent on this item so far, from its work
  record (#1309), and when it starts. Measured, never a model's guess.
- **A part of**: its parent and how many of its parts are closed, this one first, as its forge gives them: GitHub's parent issue and sub-issues and GitLab's tasks and their parent (#1301), both measured in their labs;
  Azure DevOps' parent and child work items, as documented until its lab runs (#1274); Forgejo keeps none.
- **What happened**: the newest changes the roadmap's log holds of it, by whom and when: a person's or an agent's
  move, an update of the flow and what became of its change (asked of you, proposed, or not made because the item is
  pinned or the update had moved as many items as it may).
- **The rest of it**, a line each:
  - **Not on the roadmap**: the project's other open items that no lane holds, each with when it last changed and **Add
    to a lane**, which opens that item's own page; then **Add by reference** and **Make a new item**, the tab's own forms
    (see [Adding and making items](#adding-and-making-items)), and what was asked of the host that keeps the roadmap. A
    new item is made by an operator here, after its preview; the Assistant or an agent only proposes one, which a person
    confirms. While something asked of the host waits, the page reads itself again every few seconds, never while you have
    written in one of its boxes or have a preview open.
  - **The update that moved it** opens that update's run.
  - **Where it stands, in words**: who put it in its lane and when (from the roadmap's log: a proposal applied whole is the person's who applied
    it; for an item in Now the log no longer names, who placed it), whether it is pinned, what holds it and when it starts. Where
    the project's council has roadmap in its mandate, it says that the council advises, or records what it would choose, and that a
    person settles each request here, also where the [council decides](council.md#let-it-decide) others.
  - **Every link, and who says so**: the forge or the flow, for each. **Where its parts are read** names each part with its lane.
  - **Every change to it**: the log keeps its newest 50 rows; a pin is in the audit file alone.
A viewer reads references, lanes, statuses and pi-dispatch's facts, never a title or the flow's reasons, and no form, and where
an operator reads "you" the page says "a person"; a console that takes no changes draws no form either.

### A plan from a goal

A goal of up to 8 tasks for this project, written in [New task](console.md#a-goal-as-several-tasks) or drafted by the
Assistant, becomes a **plan** once a person confirms it (issue #1310, [the delivery chain](workflows.md#the-delivery-chain)). The
host that keeps the roadmap takes it on its next tick, as it takes an add or a make: it opens each issue with pi-dispatch's own
identity, says what waits on what ("blocked by" on Forgejo and within one GitHub repository, "Needs #12" in the text on GitLab
and Azure DevOps, between two GitHub repositories and between two forges),
and places each as the confirming person's move: into Now while it has room under its limit, else into Next. A plan never
puts an item past the Now limit, and it starts nothing and adds no label.

While the plan is open, for 30 days after its confirm at most, each of its issues that a whole read finds closed lets the next
one of it still in Next into Now, once Now has room, as that same person's placement (the log row names the plan). An item a
person moved to Later, dropped or pinned is passed over. Every item a plan placed carries the mark **from a plan** on the
lanes, and the plan stands beside them in short: its words (an operator's alone), how many of it are done, its state, who
confirmed it and when, until when it keeps moving, what stands in Now and what goes there next, with **Open the plan** and
**Close plan**, which moves nothing back. A viewer reads its state, its counts and its references with their lanes.

Drive starts an item of Now only once nothing that blocks it is open: a "blocked by" link the read found, or an issue a plan
says the item needs, which drive reads from the plan wherever it stands in the text (a plan that ended says nothing more). A
blocker counts as closed only where its own repository was read whole and no longer holds it, or the forge says so when drive
reads it alone just before a start: one in a repository the project does not hold, one reopened since, one added since the
read and one a task of the plan whose issue nobody knows all wait. An item with more than 20 blockers waits for you, and so
does one whose own links could not be read whole just before the start. The Drive
card says which item waits for which, and drive tries the next item of Now meanwhile.

GitHub's "blocked by" link (`POST .../dependencies/blocked_by`, naming the blocking issue by its own id, so one of another
repository too) was measured on github.com on 2026-12-21, within one repository and across two, and is written
(`GITHUB_BLOCKED_BY_MEASURED`). That was with a user token of the gh login, not the GitHub App's token a host mints for one
repository, which a link to an issue of another repository may be refused: so a goal links within one GitHub repository, and
a need of another stands in the issue's text ("Needs acme/api#12") until that token is measured across two
(`GITHUB_CROSS_REPO_LINK_MEASURED`). The same link again is GitHub's
422, which pi-dispatch reads as a link that stands once the issue's own list names it; GitHub keeps listing a blocker that
closed, and drive counts it closed as it counts any other. Forgejo's was measured on Forgejo 15. A link the forge refuses (a
Forgejo repository with dependencies switched off answers 404) is said on the plan's page ("Its link to task 2 was not
written"), with the forge's status, and its issue is there all the same: add the link by hand.

### What holds an item, and what depends on what

Each item on the lanes says what it is doing now:

- **being worked**: a run of it is queued or running;
- **parked: waiting for an answer**, or **parked: waiting for approval of** an action: its run ended asking you, with
  the way to [Needs you](console.md#needs-you) and the run;
- **with its council**: its run asked, and the project's [council](council.md) looks at the request first. No person has to
  decide it yet, so it is in no count of what waits for you and has no mark. When the council does not settle it, or could not
  be read, it is parked and waits for you as any other;
- a run on the item's pull request that asks counts for the item itself, as on the board. When one of its requests is with the council
  and another waits for you, it waits for you. Once you have answered, it is being worked again;
- **held until** a date: its request waits for its time;
- **parked: awaiting owner decision** (or another cue's words): a resident asks about it on its living page, a
  question block whose `item` names it ([residents.md](residents.md#its-questions)), with the way to the
  question on the resident's page. Only an operator sees this one; a viewer and an agent token see the item as a task in
  Needs you on Home and Tasks instead ([residents.md](residents.md#its-questions)). It goes when the question is answered,
  withdrawn or expires;
- **waits for you since** a day: the flow's update says the item waits for a person, such as a pull request waiting
  for your review ([What an item waits for](#what-an-item-waits-for)). An operator reads whom for in the flow's words and
  why; a viewer reads "waits for a person".

And by reference: what it is a **part of** on the forge (a parent issue, a GitLab task's issue, an Azure DevOps parent
work item) and its **parts** that are still open, what it **depends on** (the flow's order), what it **blocks** (the
forge's links) and what it is **needed by**. A project's Overview shows the same marks for its Now, without these lines.

The forge's links are each forge's own: GitHub's blocked-by and blocking links and sub-issues, Forgejo's dependencies,
Azure DevOps' dependency and parent links, and GitLab's blocking links, which GitLab's Free tier does not make (there an
item carries none, and a `relates to` link is no dependency), and its tasks. A Forgejo repository with dependencies
switched off reads what each item blocks and nothing it depends on. A GitLab task, an issue's child item, is an item of
its own that names its parent issue, and the issue lists its tasks, read with the same token through GitLab's work
items API. A parent the host's GitLab account cannot see is not named.

### The Timeline

A project's **Timeline** has a tab of its own beside the Roadmap (`?view=timeline`, the WorkProjectTimelineCalm card since #1792). It is
this project's part of Projects, Timeline, so the two never say two days for one task:

- **What is done when** has its goals with a day, then up to 12 of its tasks by title, over the weeks. What a task waits for stands behind its bar.
- **Your answer moves this** lists what waits for a person, by what it asks, with what it holds up and a button to answer it.
- **The rest of it** has what waits on what, the same as a table, what was done in 14 days, one repository alone, the Timeline of every project,
  and which of the two views opens first.

**What waits on what** is the full drawing, with an arrow for everything that waits:
a band each for Now, Next and Later, a row per item with its short reference (whole when you point at it)
and, for an operator, its title where pi-dispatch knows it. Every item is a bar: the flow's forecast where it made one
(dashed, in the running tint), otherwise an estimate (dashed, grey): the roadmap's order in time, three days an item,
your Now limit at a time, never before what it depends on. An item being worked is solid up to today and its forecast
after it; one parked is solid from when it began to wait and stalled (dashed) after today; one blocked on the forge is
hatched in the attention tone. One with its council is solid grey from when its run asked, and grey dashed after today: it is
not finished, and nobody has to decide it yet. An item that waits for a person (a run of it parked, a resident's question about it, the
flow's word that it waits) and has no forecast takes no Now slot: it is drawn from the day it began waiting to three
days after today, and what depends on it starts after that. One note beside each bar says what holds it, in your words
(needs you and which run asks, needs your approval, with its council, a resident's cue, waits for you since a day, blocked by, running,
held until a day, its open pull request, after an item that waits for you, from a plan, pinned). What an item waits on
is an arrow from the end of that item to its start: solid for the forge's links, dashed where only the flow named it,
in the attention tone from an item that is stuck. Today is a dashed red line, and the weeks start on Mondays (UTC). The
range is **The whole roadmap** or **2 weeks** (from the week before today to two weeks after it, `?range=2w`). The whole
roadmap is drawn from at most four weeks before today and for at most 16 weeks, so a long roadmap keeps bars you can
read and a week's day is written only where it does not run into the next; a line under it says how many items lie
after those weeks, and the table holds every one. A legend under it names each mark; the notes say what an estimate is and what the forge's lists left out; and **The same, as a
table**, folded, says every row in words with whole references, for a screen reader and a phone.

The server draws it, in the page itself: it needs no script, and the same roadmap on the same day draws the same
picture. In it a project's [goal](#a-goal-and-its-day) is a diamond at its day, with its slack in words beside it and the bars and
links of its path outlined; the range is then **To the goal** instead of The whole roadmap. Other projects' items that wait
on this one are not drawn here; Projects, Timeline draws them.

Under Later, **Done (14 days)**: every item of the project closed in the last 14 days as a finished bar, solid green
(the ok tone) with a check (done, merged, or closed), or dotted grey with a cross when it was closed as not planned,
ending the day it closed. An item a lane still holds that was closed on the forge is drawn green too. It
starts where the roadmap first held the item on Now, Next or Later, else when it was opened, and never more than 28
days back (the table says the real day).

In What waits on what an operator drags a row by its label up or down within its lane, which moves the item there
as a drag on the lanes does, with its Undo; its bar's dates stay the flow's forecast. A line shows where it will land,
and Escape puts it back. A move to another lane is made on the lanes or from the item's Move.

A project's Roadmap opens with its rows by goal, unless you (or an agent, the Assistant included: `dispatch_roadmap_view`) made the
timeline the project's default with **Open it on the timeline first**, behind What opens first. An address that names a view
(`?view=lanes` or `?view=timeline`) opens that one.

**Projects, Timeline** (`/projects/timeline`, the WorkTimelineCalm card since #1720) answers when what is done over all projects, and what it waits for.

- **Every project** has its tasks over the weeks, by title: at most four of a project and 16 in all, those that need you or lead to a goal first.
  A project's "2 more" draws that project alone, with up to 12 of its tasks (`?project=`). A bar is solid until now and dashed after it; an estimate, where the
  flow gave no forecast yet, has a look of its own. What a task waits for stands behind its bar in words. Up to three goals with a day stand on top.
  The range is **2 weeks** or **To the end** (**To the goal** where a goal is drawn). On a phone the title stands above its bar.
- **Your answer moves these** lists what a person is waited on for (a run's question, approval or To do, a resident's question
  about it, the flow's wait for you), by what it asks and with a link to where it is answered. Each says what it holds up, followed down every arrow and
  across projects, and for how long; the one that holds up most stands first.
  What is with its council stands under it as one line, in no count: no person has to decide it yet. Where what waits could not be read, that is said.
- **Will the goals make it?** has each [goal](goals.md) with a day of its own, the earliest first, with its slack, or what keeps that unknown
  ([a goal and its day](#a-goal-and-its-day)). Where a task waits for a person and a goal's last day hangs on it now, it says that each day of waiting takes one from that goal. A longer task beside it, or a day of
  room after it, and waiting costs the goal nothing yet, so nothing is said.
- **The rest of it**, a line each. **Every link between tasks** is the whole on one chart like the one above: a band a project, each central list's band under them with its items drawn again as their projects' bars, and one
  Done (14 days) band at the foot. An arrow crosses projects: a roadmap's flow may name another project's item in `dependsOn`, and the
  forge's blocked-by link from another project's open item blocks the item too. An item with no forecast is placed in its own
  project's order, so it may be drawn starting before another project's item it waits on ends. The chart draws at most 12
  items a band and 96 in all, the rest in its table, and the line under it always says what it leaves out: a bar that runs on
  past the weeks drawn is cut at their edge, and an item wholly outside them is in the table. **Only what is blocked or parked**
  (`?only=stuck`, which keeps the items with their council, whose runs are parked too) narrows it. Under it stand the path to each goal and the same as tables.
  Then the central lists in time, what was done in 14 days (every project's most recently closed 50), and one project alone.
### What was done

Each read of a project's items, the one before a roadmap job and the half-hourly one that looks for closed items, also
reads each member repository's closed lists, with the token its open items were read with, every repository's at once
and within 20 seconds in all (one that does not answer by then keeps what the last read found):

| Forge | What it reads | How it was closed |
|---|---|---|
| GitHub | A GraphQL query, and up to two more pages of each list while a page ends inside the window: the issues closed and changed in the last 14 days, and the pull requests merged or closed, 50 of each a page | an issue's `stateReason`: `COMPLETED` done, `NOT_PLANNED` and `DUPLICATE` not planned, none closed; a pull request merged, or closed unmerged (not planned) |
| GitLab | The closed issues, the merged and the closed merge requests changed in the last 14 days, 50 of each | an issue closed (GitLab keeps no reason); a merge request merged, or closed unmerged (not planned) |
| Forgejo | The issues closed since 14 days ago and the closed pull requests, each until an empty page | an issue closed (no reason); a pull request merged, or closed unmerged (not planned) |
| Azure DevOps | The project's work items in a closed state changed in the last 14 days, and the repository's pull requests completed and abandoned in the last 14 days, 50 of each | a work item `Removed` not planned, any other closed state done; a pull request completed (merged) or abandoned (not planned) |

Pull requests take no "since" on GitHub and Forgejo, so their list is in the order of each one's last change: an old
one someone commented on today sorts among this week's merges. Such a list is read on while a page ends inside the 14
days, at most three pages; past that, the page says the bound took some.

At most 50 items are kept for the project, the most recently closed, never counted against the 400 open items the
roadmap is judged on and never handed to the roadmap's job. Each repository's list is taken newest first, so the
bound keeps the most recently closed whichever list a forge answers first, and the page says when the bound took some.
A repository whose closed lists do not answer keeps what the last read found for it, while it is still in the window,
and the page says that repository did not answer (it is not called cut); its open items are read as before. What a read keeps is
in the facts below ([Where it is kept](#where-it-is-kept)), with when the roadmap first held each item.

### Elsewhere in the console, and in the Assistant

- A project's Overview shows its goal with the day, slack and path, how many decisions it waits for, Now and Next, with the way
  to its roadmap; Home and Projects show each project's Now, and Projects how its roadmap is kept and how many of its items are blocked.
- The Assistant reads a roadmap and says what is next (`dispatch_roadmap`); with no project named it reads every
  roadmap and every central list at once, so "what is next across the fleet" needs no project id. It edits the roadmap as you do, at once:
  it moves items (Now included), pins and unpins them, and applies or keeps as is what waits (`dispatch_roadmap_move`,
  `dispatch_roadmap_pin`, `dispatch_roadmap_unpin`, `dispatch_roadmap_apply`, `dispatch_roadmap_dismiss`). A move
  can name where in the lane: a position from the top, or above or below another item, so "put #147 above #163"
  works, and several items can move together. It adds an item as the Add box does ("add #1589 to Now on api",
  `dispatch_roadmap_add`, at once), and proposes a new issue as a card you confirm, since it writes to the forge ("make
  an issue on api for retrying exports on 429 and put it in Next", `dispatch_roadmap_make`). Any agent
  token can do the same. What an agent puts in Now counts for drive, and the tab marks it ("put here by an agent").
  It may also switch drive's real starts on (`dispatch_roadmap_drive_on`) under the same bar as you, or off. It reads
  references, never the flow's reasons or your goals, and it cannot change the settings, start an update or resume
  drive.

### Jobs and residents run the board too

Any job of the project and any resident of it may manage the board: move items (Now included), drop them into Not
planned and bring them back, pin and unpin them, and switch drive's real starts on or off. Nothing to switch on: a
roadmap in keep or drive mode takes their changes; one in advise mode takes only yours.

- **A job.** A job on one of the project's repositories (GitHub, GitLab, Forgejo or Azure DevOps) gets three tools and
  `/job/roadmap-lanes.json`, which says where the roadmap stands (its lanes, pins, limits, mode and drive's state):
  - `roadmap_move` names an item (`#12` for its own repository, or the full reference) and a lane, Now, Next, Later or
    notPlanned (a drop, with a one-line `why`); moving a dropped item to another lane brings it back;
  - `roadmap_pin` pins an item where it is, or takes its pin off;
  - `roadmap_drive` switches drive's real starts on or off.

  What it asks applies when the job completes, at most 10 calls a run; a job that fails or is stopped changes nothing.
- **A resident.** A resident whose entry names the project (`"project"`) and keeps pages writes
  `/pages/roadmap.json`: `{"version": 1, "moves": [{"item": "github:acme/web#12", "lane": "now"}, {"item":
  "github:acme/web#9", "pin": true}, {"drive": "on"}]}`. The worker applies it within a minute, each time the file
  changes, and writes `/inbox/roadmap.json` back with where the roadmap stands and what became of each change.

Their changes are judged as yours are, with less room:

- only an open item of the project moves or is pinned;
- a pinned item stays where it is pinned until a pin is taken off (theirs or yours);
- a drop says why in one line (without one it says who dropped it);
- each job or file moves at most the project's moves per update, and Now never holds more than its limit;
- drive's real starts switch on only in drive mode with the shadow record at its bar (nine of the last ten), as yours
  do; off always applies;
- a project takes at most 30 of these changes an hour.

What a job or a resident puts in Now counts for drive, as yours does. The Roadmap tab marks it ("put here by a job"),
and What changed names the job's run or the resident; every pin and switch is in the roadmap's audit file with who
made it.

### Drive's shadow

Drive will start the runs of the items in Now. Before it may, it keeps a record you can read:

1. Name the trigger drive may start: a label trigger on the project's forge, with `"roadmapDrive": { "project": "<id>" }`
   in its `run`. Drive will start exactly the job that label would, its merge permission and merge grant included.
2. Set the project's mode to drive.
3. After each update, drive notes what it would start: the first issue in Now that you put there (or that is pinned there)
   and that nothing works on (no queued or running job on any machine, no question parked on it, no open pull request that closes
   it), in a repository the trigger serves, while Now holds fewer items being worked than its limit. "You" here is you,
   an agent, a job of the project or one of its residents; an item only the flow's own update put into Now waits
   until someone pins it to Now or moves it into Now from another lane, also where the flow [may fill Now alone](#what-the-flow-may-do-in-now).
4. Each time a person starts that trigger's job on an issue (by applying its label), the start is compared with what
   drive would have started just before it.

The Roadmap tab shows the last choice and the record under How this roadmap is kept, in drive mode: the record as a bar
of ten, what drive would start now or why nothing (Now is empty or full, nothing in it to start, nothing a person put
there, it waits for what blocks it, no trigger opts in, the queues could not be read), and, in the fold Drive's record,
its last start, the label automation it starts runs with and each start compared. Real starts open at nine matching starts of the last ten, and only once someone switches
them on (below); below the bar the switch is drawn shut, with how far there is to go. A start is compared with the last update's choice: when you move an item
into Now yourself, drive's choice follows at the next update. Replicas, a question's or an approval's follow-up run,
and a recovery are not new starts and are not compared.

### Real starts

Once the shadow record meets its bar (nine of the last ten), real starts may be switched on for the project: **Switch
real starts on** under How this roadmap is kept, an agent (`dispatch_roadmap_drive_on`), or a job or a resident of the project. From then on, after each update, drive starts the item it would start, with the
drive trigger's job, exactly the job that trigger's label would start on that issue. Before each start it checks
everything again: the mode is drive, real starts are on, nothing stopped drive, the queues are not paused, the trigger
is still in the triggers file, and the issue is open and still in Now, put there by a person, an agent, a job or a
resident (or pinned there).

- Each item starts once for each time someone moves it into Now. A run that ends with the item still in Now is not started
  again. To start it once more, take it out of Now and move it in again, or start it with its label. An Undo is not such a move:
  if the flow took an item out of Now and you put it back with Undo, its run is not paid for twice. The same goes for a pin, for
  an order you change inside Now, and for an issue that closed and was opened again. Only once 200 other items have left Now after
  a closed issue does pi-dispatch forget its start: opened again then, it is a new item, and a pin may start it.
- An item placed on [a machine of its own](triggers.md#which-machine-runs-it) that is gone, or whose queue is paused, is passed over,
  and the next one in Now goes. **Passed over**, beside what drive would start, names it. Moving it out of Now and back yourself places it anew.
- Every start is written to the roadmap's audit file before the job is queued, the issue gets a note that drive started
  the run, and the run's record says so.
- **Switch real starts off** stops one project's starts. **Stop every project's drive** stops them all; an agent may
  do either, the Assistant included (`dispatch_roadmap_drive_off`, `dispatch_roadmap_drive_stop`), and a job or a
  resident may switch its project's off. Only a person resumes drive, and setting the project's mode to anything but
  drive switches real starts off. A run drive queued that is
  not running yet is refused when it is picked up (`roadmap-drive-off`) once drive may no longer start it, and
  `item-closed` once its issue closed ([closed items](triggers.md#when-the-item-closed-first)).
- Drive itself merges nothing. A run it starts is its label trigger's run, so if that trigger permits merging
  (`run.mayMerge`) or holds a merge grant, the run may merge exactly as a person's label run of it would, under the
  same conditions.

### The pinned issue

The flow may keep a copy of the roadmap in one pinned issue on the forge, written with its own token, and say in its
update what became of it (`mirror`). pi-dispatch keeps that in the project's last outcome and shows a failure on the
tab; it never reads the issue back, so a hand edit there changes nothing. The issue is never an item of the roadmap.

### An update's own page

Last update, under How this roadmap is kept, opens the newest update at `/projects/<id>/roadmap/update`, drawn as the
WorkRoadmapRunCalm card draws it (#1720):

- **Needs you** leads where the update asks something: a move into Now, new goals, or in advise mode the whole plan. Each has its
  own answers there, **Apply** and **Keep as is**, the tab's own actions. At most two stand open; the others are on the tab.
- **What it changed**: a line a change, the lane it left and the lane it came to, the flow's reason (an operator's), and
  what was not done with why: past the moves one update may make ("it would be the 4th move, and 3 is the most") or because the item is
  pinned. The first five stand there. A refused update says its reason instead.
- **Checked before it moved anything**, by worker code and never by a model: every item exists and is open, its moves are inside their
  limits (with what the run spent of what it held), nothing into Now without a person (or, with that switch on, nothing into Now past its limit),
  and pinned items stay. A refused update shows the check that stopped it.
- **What it read**: the goals and the roadmap, how many open items, and how many links.
- **The rest of it**, a line each: **Update now**, what the flow may change alone, the update's run, the pinned issue as the flow
  reports it, every change, every check in the judge's order (the ones after a failed one were not judged), what it read
  whole with what happened since the update before it (what closed on the forge, and the changes others made), the keys of `/job/roadmap.json`,
  what a plan may hold with every word an update and a change can record, and each state the roadmap is in now with its act: no roadmap yet, off, advise, an update
  failed or running, the pinned issue not written, clamped, a stale plan, no
  plan, drive held by a spent share of the budget split, or an item closed on the forge.
Open the roadmap stands at its head. pi-dispatch keeps no update's snapshot or plan after its job: the
page draws the newest update from the roadmap's store (its last outcome, the log row it wrote, the proposal it left, the
roadmap in force and the last read's facts) and its run record. An older update is its run's page, and the tab's What
changed. A viewer reads the same page with no reason, no goals' text and no action.

## Central lists

A central list is a roadmap that is no one project's: "Launch" across the web, api and billing projects. It has the
four lanes, Now, Next, Later and Not planned, and its items are the open items of the projects it names, as each
project's own last read holds them, so a list reads no forge of its own. The console's Lists tab (Projects, Lists,
`/projects/lists`) declares, draws and moves lists, the Projects section's Timeline draws each list as a header row of
its own, and jobs and residents edit it as below. The Assistant reads every list with every roadmap (`dispatch_roadmap`
with no project named) and moves, pins and unpins a list's items at once (`dispatch_list_move`, `dispatch_list_pin`,
`dispatch_list_unpin`, [fleet-chat.md](fleet-chat.md)); declaring, changing and deleting a list stay a person's.

- **The Lists tab** (the WorkListsCalm card since #1720). The one the address names (`?id=launch`, else the first) with the other lists beside its name:
  Now, Next, Later and Not planned side by side, each task by its title with its project,
  a mark where a run of it waits on you, and its other marks (after which task, pinned, a pull request, not open any more). A lane shows its
  first four and opens the rest. A list holds references alone, so a title comes from where pi-dispatch keeps the titles of the
  tasks it worked on, for an operator; a task it never worked on, and every task for a viewer or an agent's token, stands by its short reference. Under
  the lanes, What changed is the list's own log, each line
  with who made it and when, and Who may move its tasks says whether its projects' jobs and always-on automations may, how many may stand in Now, and which projects it spans,
  with Change, which opens the list's form. The rest of it has Not on the list, the open items of its projects that no lane holds, each with Add to Now, Next
  and Later: a new list starts with empty lanes, so its items come from there; every list as a table, with its projects and how full its Now is;
  and About this list, its id and goals (an operator's to read), with Delete the list. Add a list stands in the page's head. Opening the tab writes nothing: a project that left `projects.json` is left
  out and noted, and the note is stored by the next confirm on that list.
- **Moving on a list's board.** As on a project's board: drag an item to another lane or to a place in its own (several,
  picked with Cmd or Ctrl), or use its Move menu behind the item's round button (the way on a phone, where there is no
  drag), or a Not on the list button. Each move applies at once, the board is drawn again in place, and the line above it says what moved with an
  Undo that puts each item back; a move past the list's Now limit shows its preview first. What changed has an Undo too, at the newest change of an item that still stands where it was put. Pin and Unpin, and adding,
  changing and deleting a list, preview and confirm. A viewer, and a console that takes no changes, see the same lanes
  and no control.
- **On the Timeline.** Each list is a band of its own under the projects, marked as a list, its items of Now, Next and
  Later drawn as their projects' bars (the same dates and marks), in the list's order, with the arrows between them, each
  saying its project and its lane on the list. The lists in time are a line under The rest of it, and a table there names each list's items; an item that is
  not on its project's Now, Next or Later (or whose project's roadmap is off) has no bar, and the table says so.

- **Declared by a person.** On the Lists tab, or through the console's actions (`/api/act/list-add/...`,
  [console.md](console.md#actions)): `list-add` takes an id (lowercase letters, digits and dashes, as a project id), a name, 1 to
  10 projects that `projects.json` names, optional goals (up to 600 characters) and Now limit (1 to 20; none when
  left out), and `projectEdits`, whether its projects' jobs and residents may move and pin its items (on when left
  out). `list-edit` changes any of them (an empty goals or Now limit takes it off, and `projectEdits` left out stays as
  it is), and `list-delete` deletes the list with its lanes, pins and log. Each is previewed, confirmed and audited, a
  person's alone. A list is kept in Valkey, never in `projects.json`, so editing projects never touches it.
- **A project that goes.** When a project is deleted from `projects.json`, each list that names it leaves it out from
  then on. The console stores the drop, with a note of which project went and when, the next time it confirms a move or
  a pin on that list (a preview writes nothing, and neither does opening the Lists tab), and shows the note until you
  next edit the list.
- **Edited by people and agents.** `list-move` moves an item, or several, to a lane and a place in it, with an Undo
  that puts each back where it was; `list-pin` and `list-unpin` pin an item where it is or take its pin off. An
  operator's agent may do the same at once, as on a project's roadmap.
- **Edited by jobs and residents of its projects.** A job of a project a list names finds the list in
  `/job/roadmap-lanes.json` under `lists`, and `roadmap_move` and `roadmap_pin` take `list`, the list's id
  (`{"item": "#12", "lane": "now", "list": "launch"}`). A resident adds `"list"` to a move or a pin in
  `/pages/roadmap.json`, and its `/inbox/roadmap.json` lists its lists. Being of a listed project is enough, whatever
  that project's own roadmap mode, unless the list keeps its items from its projects' jobs and residents (below).
- **Keeping a list from its projects' jobs and residents.** Untick "Its projects' jobs and always-on automations may move
  and pin its items" on the Add a list or Change form (`projectEdits: false`), and the list is theirs no more: it is
  not in a job's `/job/roadmap-lanes.json` or a resident's `/inbox/roadmap.json`, `roadmap_move` and `roadmap_pin`
  offer no `list` for it, and a move or a pin that names it anyway, a resident's `"list"` among them, is refused
  (`no-project-edits`). A project whose own roadmap is off or in advise mode, and that no other list lets its jobs
  edit, is offered no roadmap tool at all, as before central lists. People on the Lists tab, operators' agents and the
  Assistant still move and pin its items. The switch is on the list, not on a project: the list's declaration is
  where the grant is made, only the console writes it, and a new key in a project's `roadmap` settings would make an
  older worker refuse the whole `projects.json`. Who may move its items says which it is, and the list's row in the table
  of every list notes a list that is off. The console and the worker go together for it ([upgrading.md](upgrading.md)).
- **The same rules as a project's roadmap.** Only an open item of one of its projects moves or is pinned; a pinned item
  stays until its pin comes off; Now holds no more than the list's limit; a job or a file moves at most 3 items of a
  list at once, and a list takes at most 30 changes an hour from jobs and residents. A job or resident of a project the
  list does not name is refused (`not-listed`), so is a list that does not exist (`no-list`), and so is a list that
  keeps its items from its projects' jobs and residents (`no-project-edits`).
- **No drive from a list.** Drive stays per project, with that project's trigger and shadow record: an item in a list's
  Now is started only if it is also in its project's Now.
- **No flow keeps a list.** The roadmap flow keeps projects only; a list is kept by hand, by agents, and by jobs and
  residents.

A list is kept in Valkey under `roadmap-list:<id>`, its declaration at `roadmap-list:<id>:config` and every list's id
in `roadmap-lists`; every change to it is in the same audit files as a project's roadmap, naming the list
([backup.md](backup.md)).

## Where it is kept

The roadmap (with who put each item of Now there, and what its items wait for), the last proposal, the pins, the last
outcome and the facts of the last read of the project's open items (with when the roadmap first held each, and what
was closed in the last 14 days) are in Valkey under `roadmap:<project>`
([`INT-ROADMAP-STATE`](../specs/interfaces.md)). Every change is first written to
`PI_LOGS_DIR/roadmaps/YYYY-MM.jsonl`; a change that cannot be written there does not apply. Back up that folder with
the rest of the logs ([backup.md](backup.md)). What you ask of the host that keeps the roadmap (an add it reads, an
issue it makes) is in `roadmap:<project>:asks` until 30 minutes after its last change; an issue made is in the audit
file (`make`, then `made` with its reference), never its words. What a goal waits for, and what was decided, is in
`roadmap:<project>:decisions`, which does not expire; the audit file names the decision and never its words.
