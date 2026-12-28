# Goals

A goal says what work is for: "Billing launch" on 15 Jan, or "Exports are stable" with no day at all. Goals has its own page in the
console, `/goals`, and each goal has one too. They say whether a goal gets there in time, what holds it up and what happened to it.

A goal is not the `goals` text of a [roadmap](roadmaps.md). That text tells the flow what to steer by. A goal is what pi-dispatch measures
the roadmap against. Nothing about a goal starts work or spends money.

## What a goal has

| | |
|---|---|
| A name | one line, at most 120 characters |
| What it is for | at most 600 characters, if you want it |
| A day | if it has one. Without its own, the day of a goal it helps counts, and with neither it has no slack |
| Goals it helps | any number up to 20. It is then a subgoal of each |
| What belongs to it | whole projects, [parts](progress.md) of a project, and a label |

**New goal** on Goals makes one. Everything else is on the goal's own page, under **The rest of it**: change it, let it help another goal,
give it a task, say that it is reached, or end it. Each shows a preview with what it does to the other goals, waits for your Confirm, is in the audit
log and has an Undo. Only a signed-in operator can: no agent, job or page a job made changes a goal, and the Assistant only reads them.

## Subgoals

A goal that helps another one is its subgoal. One subgoal can help several goals: it stands under each of them, and it is the same goal everywhere, so
it and its tasks count once. The tab **Map** draws which helps which.

Three things are refused in the preview, and nothing is saved:

- a circle, with the goals in it named;
- a fourth level: goals go three deep;
- a ninth subgoal under one goal.

A subgoal whose day is after the day of a goal it helps is allowed. The preview says so, since that goal would wait for it.

## Which goal a task is for

A task is for one goal at most. The first of these that fits decides:

1. what a person said: with **Give it a task** on a goal's page, or on a project's [Roadmap](roadmaps.md#the-roadmap-tab), where you drag it to the goal's row or pick the goal in its menu. You can also say that a task is for no goal;
2. the [plan](workflows.md#the-delivery-chain) that made the task;
3. a label that a goal has;
4. a part that a goal has: the part whose label or files the task fits.

Where two goals fit at the same step, the task is for neither, and Goals names both. Give it one of them. A task you gave to a goal keeps
that goal when its labels change. Every task starts without a goal, and may stay so.

A finished task counts for the goal it was for when it finished, with what it cost, for 400 days.

## Whether it is reached

| State | When |
|---|---|
| Not started | no task of it has run |
| Being worked on | a task or a subgoal of it is under way |
| Waits for you | a request holds up its next task |
| Late | its last forecast ends after its day, or its day went by |
| Reached | every subgoal is reached. A goal without subgoals: every part of it is proven, or you said so |

A goal that waits for you and is late says that it waits, with how late it is beside it. When a part breaks that a reached goal has, that goal
is not reached any more, and neither is any goal it helps. If it was reached because you said so, that ends there: once the part is repaired you say it again, or its
parts are proven. While the goal has subgoals, only they say whether it is reached.

## The path and the slack

**The path** is what a goal still needs: its own open tasks, those of its subgoals that are not reached, and everything one of those waits for by the
forge's "blocked by" links, in any project. For a project that belongs to the goal, and where nobody gave a task to a goal yet, every item on Now and Next
counts.

**The slack** is the number of days from the last day of the last forecast on the path to the goal's day. Work whose last day is the 8th, with a goal
on the 15th, leaves 7 days. Work that ends on the goal's own day is in time, with no slack left. Days are calendar days (UTC). Only
forecasts the flow wrote count, never the three days a timeline draws for an item without one.

| The page says | What it means |
|---|---|
| 7 days of slack, or no slack left | every item on the path has a forecast, and the last one ends in time |
| 3 days late | the last forecast ends after the goal's day, or the day went by with an item still open |
| Not reached in time | a task of the goal itself stands in Later, so nothing says when its turn comes |
| Slack not known | something is missing, and the page names it: an item without a forecast, one whose forecast went by while it is still open, one whose links were not read whole, a project without a roadmap, or items that were not read whole |
| Nothing in Now or Next | the goal has no open item with a place there |
| No day | neither the goal nor one it helps has a day |
| No one day | two projects give one goal two days in `projects.json`. Give it a day here |

A move on the Roadmap [says what it does to each goal](roadmaps.md#what-a-move-does-to-the-goals) before you confirm it.

## What happened

**What happened** on a goal's page is its story, newest first: made, changed, reached, not reached any more, a part that is proven or broke, its day moved,
in time or late, a request that held it up and how long, a task finished. Each line has when, who or which task or pull request did it, the slack before and
after, and what it did to the goals it helps. On Goals you see the same for all of them.

Your own change is written at once. For the rest one worker looks every 10 minutes. It reads what pi-dispatch keeps already: it asks no forge
and calls no model, and no model writes a line. The story starts with the first look after the upgrade, so earlier days are empty.
Each goal keeps 200 lines and one slack a day for 400 days, and Goals keeps the newest 1000 lines.

## What holds them up

Goals lists what waits for a person and holds up a goal: a question, an approval, a To do. The one that holds up most goals stands first, then
the one whose goal has the least slack. **Needs you**, on Home, in Tasks and on a project, has the same order: what holds up most goals, then the least slack, then what blocks, then the oldest.

## Goals you had already

- **The `goal` of a project in `projects.json`** is a goal from the start, and projects that give theirs the same name share it. The file is only
  read. After you change that goal here, give it a task or let another goal help it, what is kept here counts and no longer what the file says, also after an Undo. Where the file has another day, the page says so.
  Give it another name in the file before that, and it is another goal. What was finished for the old name is kept, and counts again if the name comes back.
- **A plan you confirmed in New task** is a goal too, with its words, its tasks and its day. It stays when the plan itself is gone.

## Ending a goal

End a goal you gave up, or that is over. Its story stays, and **Go on with it** takes it up again. Its subgoals stay with the other goals they help. Its own tasks
are for no goal until you give them one, and none is closed. A goal that is ended holds nothing up.

## Who sees what

A viewer sees days, states, slack, counts and references, and never a goal's name, its sentence, a part's name, a title or who did it. An agent's token gets
the same as data. The [Assistant](fleet-chat.md) reads a goal's day, state and slack, never its name.

## Where goals are kept

In Valkey (`goals:*`, [backup.md](backup.md)), and each change in the roadmap audit in the logs directory, written before the change is made. A goal that a newer release
wrote is left alone: this release shows how many there are, and changes none of them.
