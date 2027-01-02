# Goals

A goal says what work is for: "Billing launch" on 15 Jan, or "Exports are stable" with no day at all. Goals has its own page in the
console, `/goals`, and each goal has one too. They say whether a goal gets there in time, what holds it up and what happened to it.

A goal is not the `goals` text of a [roadmap](roadmaps.md). That text tells the flow what to steer by. A goal is what pi-dispatch measures
the roadmap against. No goal starts a run. One thing about goals costs money: pi's [look at them](#let-pi-organise-them), which is on from the start.

## What a goal has

| | |
|---|---|
| A name | one line, at most 120 characters |
| What it is for | at most 600 characters, if you want it |
| A day | if it has one. Without its own, the day of a goal it helps counts, and with neither it has no slack |
| Goals it helps | any number up to 20. It is then a subgoal of each |
| What belongs to it | whole projects, [parts](progress.md) of a project, and a label |

**New goal** on Goals makes one and opens its page. That starts with **Plan its tasks**, which has pi-dispatch [open the issues](console.md#a-goal-as-several-tasks) you write for
it and gives each to the goal, and with **Give it a task**. Everything else is on the goal's own page, under **The rest of it**: change it, let it help another goal,
give it a task, say that it is completed, or end it. Each shows a preview with what it does to the other goals, waits for your Confirm, is in the audit
log and has an Undo. Only a signed-in operator can: no agent, job or page a job made changes a goal. A session can [propose new ones](#let-a-session-propose-goals) where you let it, and you confirm them. pi can, as far as you
[let it](#what-pi-may-do), and the Assistant can only ask it to look.

### A link that fills in New goal

Anybody who knows what the goal is can write the link for you: an agent in a terminal, a colleague, a page of your own. It opens **New goal** with everything filled in. You look, change what you like, and confirm as always. Opening it makes
nothing and writes nothing.

```
https://<your console>/goals?form=new&name=Customers+can+pay+by+invoice&why=A+customer+without+a+card+can+still+buy.&day=2027-02-01&label=invoices&helps=g0123456789ab&project=web#p-wgl-new
```

| In the link | What it fills in |
|---|---|
| `form=new` | always there: it opens the form |
| `name` | the name, at most 120 characters |
| `why` | what it is for, at most 600 characters on one line |
| `day` | its day, as `2027-02-01` |
| `label` | the label whose tasks are for it, at most 100 characters |
| `helps` | one goal it helps, by its id: the last part of the address of that goal's page, `/goals/<id>` |
| `project` | one whole project that belongs to it, by its id |
| `#p-wgl-new` | at the end: the page opens at the form |

Each may be left out. Write each value as an address needs it (`encodeURIComponent` or `URLSearchParams` in a script). A value that no goal may have is refused, with what is wrong with it. A day that went by, or a goal or project that is not
there, leaves that field empty, and the form says so. If you have to sign in first, you come back to the filled form, unless the link is longer than 4096 characters.

The words stand in the link, so they stay in the history of your browser and wherever the link was sent. Put no secret in it.

### Let a session propose goals

A session in your terminal can also put goals on the page Goals itself, several at once, for you to confirm. It is off until you let it.

1. In **Settings > Access**, under **Handling requests for you**, press **Let it** beside the session's token. Tick the projects and **propose goals, which you confirm on Goals**, and confirm.
   How to make that token, and what else you can let it do, is in [the console's guide](console.md#a-session-that-handles-your-requests).
2. Tell the session what you want. It then runs one of these:

```sh
pi-dispatch goals propose --name "Customers can pay by invoice" --why "A customer without a card can still buy." --day 2027-02-01 --label invoices --project web --helps g0123456789ab --on-word-of "yes, make it a goal under the launch"
pi-dispatch goals propose --from goals.json --on-word-of "yes, make both"
```

`goals.json` is a list of at most 8 goals. `helps` names goals by their id, or as `#1` for the first goal of the same file:

```json
[
  { "name": "Customers can pay by invoice", "day": "2027-02-01", "label": "invoices", "projects": ["web"], "helps": ["g0123456789ab"] },
  { "name": "A late invoice gets a reminder", "helps": ["#1"] }
]
```

`--preview` says what would be proposed and sends nothing. `--json` is for a program.

On Goals you then see **Proposed by a session**: which session, the words it says you gave, and a box for each goal with all it holds. Take out the ticks of what you do not want. **Preview** and one Confirm
make the rest, and one **Undo** takes them all out again, for a day. **Not now** makes none.

- **It proposes new goals and nothing else.** It can't change, join, complete or end a goal, and it can't give one a task or a part.
- **It names only projects you ticked**, and proposes at most 10 times a day, which begins at 00:00 UTC. A goal may also name no project, and a label counts in every project.
- **A session's words stand in quotes**: the names, the sentences and what it says you told it. What is outside the quotes is the console's own.
- **A session has one open proposal.** What it proposes next takes the place of what you did not answer yet.
- **It fits or it is out of date.** When a goal it names changed since, a day in it went by, a name was taken or a project is gone, nothing of it can be made, and the session has to propose it again.
- **It learns no goal's name.** It has to know the id of a goal to name it, and no answer it gets has the name of one. It is told when a name it proposes is taken. Only people who change things see what was proposed. The Assistant does not.
- pi-dispatch can't check that you said the quoted words. So read each goal before you confirm.
- A proposal is kept for a week. Of more than 40, the oldest goes first, and one you answered before one you did not.
- **Stop** in Settings > Access ends what the session may do. What it proposed before that stays on Goals, for you to confirm or leave.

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

1. what you or pi said: you with the goal on New task, with **Give it a task** on a goal's page, or on a project's [Roadmap](roadmaps.md#the-roadmap-tab), where you drag it to the goal's row or pick the goal in its menu. You can also say that a task is for no goal;
2. the [plan](workflows.md#the-delivery-chain) that made the task;
3. a label that a goal has;
4. a part that a goal has: the part whose label or files the task fits.

Where two goals fit at the same step, the task is for neither, and Goals names both. Give it one of them. A task you gave to a goal keeps
that goal when its labels change. Every task starts without a goal, and may stay so.

A finished task counts for the goal it was for when it finished, with what it cost, for 400 days.

## Completed, and then proven

| State | When |
|---|---|
| Not started | no task of it has run |
| Being worked on | a task or a subgoal of it is under way |
| Waits for you | a request holds up its next task |
| Late | its last forecast ends after its day, or its day went by |
| Completed | its work is done. Every part of it works and none of its tasks is open, or you said so. With subgoals: all of them are completed |
| Proven | it held. It was completed 7 days ago, nothing of it broke since and a test of main passed. With subgoals: all of them are proven |

A goal that waits for you and is late says that it waits, with how late it is beside it. Both steps have their day, on every page
that shows the goal. A goal's own day is the day it has to be completed, and its slack counts to that.

- **Completed has one check, proven has two.** The word stands beside the mark wherever there is room, and is its name for a screen reader.
- **A test has to pass in the 7 days**, one for each part of the goal, after a [merge on main](triggers.md) or with **Test main now** on the goal's page. If none did, the goal stays completed and says that it waits for a
  test. It is proven the moment one passes. If nothing tests main in that project, the page says so and leads to where you set that up.
- **When a part breaks** the goal is open again, and so is every goal it helps. The 7 days start again once the part works. What happened keeps the first time.
- **A task you give it later** does not take it back: the page says how many came since. **A new subgoal** does, and the preview of the subgoal says so first.
- **Without a part, only you can say it is completed.** Once all of its tasks are done its page asks you, once: Completed, Not yet, or Give it a part. Nothing waits for your answer, so it does not stand in Needs you. A goal
  that is completed because you said so never becomes proven by itself, since nothing tests it. Give it a part, and the 7 days start once that works, also while a task of it is still open: you said it is not needed. If one of its parts breaks later your word ends there, and you say it again or its parts do. A part you give it after your word does not end it. Take your word back while a task is still open, and the goal is open again, with the days it began.
- **A task in Not planned** is no work of its goal any more, whoever put it there. Where you let the flow [drop items by itself](roadmaps.md#what-the-flow-may-do-in-now), dropping the last open task completes the goal.
- While a goal has subgoals, only they say whether it is completed.

**On a project's Roadmap** a goal stays until it and every goal it helps are proven. After that it is counted in one line under the rows, and it stays on Goals under **Proven**.

## The path and the slack

**The path** is what a goal still needs: its own open tasks, those of its subgoals that are not completed, and everything one of those waits for by the
forge's "blocked by" links, in any project. For a project that belongs to the goal, and where nobody gave a task to a goal yet, every item on Now and Next
counts.

**The slack** is the number of days from the last day of the last forecast on the path to the goal's day. Work whose last day is the 8th, with a goal
on the 15th, leaves 7 days. Work that ends on the goal's own day is in time, with no slack left. Days are calendar days (UTC). Only
forecasts the flow wrote count, never the three days a timeline draws for an item without one.

| The page says | What it means |
|---|---|
| 7 days of slack, or no slack left | every item on the path has a forecast, and the last one ends in time |
| 3 days late | the last forecast ends after the goal's day, or the day went by with an item still open |
| Not in time | a task of the goal itself stands in Later, so nothing says when its turn comes |
| Slack not known | something is missing, and the page names it: an item without a forecast, one whose forecast went by while it is still open, one whose links were not read whole, a project without a roadmap, or a project of which open items were not read: a repository that did not answer, that this worker has no credentials for, one past the first 10 of the project, or more than 400 open items. With nothing of the goal in Now or Next, also a project that was not read whole for another reason, such as a folder or links that were not read |
| Nothing in Now or Next | the goal has no open item with a place there |
| No day | neither the goal nor one it helps has a day |
| No one day | two projects give one goal two days in `projects.json`. Give it a day here |

A move on the Roadmap [says what it does to each goal](roadmaps.md#what-a-move-does-to-the-goals) before you confirm it.

## When it waits for you

**It waits for you** leads a goal's page with the request that comes first: what it is about, what pi suggests and why, and the answers. Answer it there, or open **Details** for all of it. Once you answered it asks nothing more; the list of goals says that it waits until pi goes on with it. Any other
requests stand under it, a line each. Someone who looks along reads which kind it is and which task it is on.

## What happened

**What happened** on a goal's page is its story, newest first: made, changed, completed, a passed test, proven, not completed any more, a part that is proven or broke, its day moved,
in time or late, a request that held it up and how long, a task finished. Each line has when, who or which task or pull request did it, the slack before and
after, and what it did to the goals it helps. On Goals you see the same for all of them.

Your own change is written at once. For the rest one worker looks every 10 minutes. It reads what pi-dispatch keeps already: it asks no forge
and calls no model, and no model writes a line. The story starts with the first look after the upgrade, so earlier days are empty.
Each goal keeps 200 lines and one slack a day for 400 days, and Goals keeps the newest 1000 lines.

## What holds them up

Goals lists what waits for a person and holds up a goal: a question, an approval, a To do. The one that holds up most goals stands first, then
the one whose goal has the least slack. **Needs you**, on Home, in Tasks and on a project, has the same order: what holds up most goals, then the least slack, then what blocks, then the oldest.

A [decision](roadmaps.md#what-a-goal-waits-for) that a goal waits for stands on the goal's own page too, with its choices, and you decide it there or in Needs you.

## Goals you had already

- **The `goal` of a project in `projects.json`** is a goal from the start, and projects that give theirs the same name share it. The file is only
  read. After you change that goal here, give it a task or let another goal help it, what is kept here counts and no longer what the file says, also after an Undo. Where the file has another day, the page says so.
  Give it another name in the file before that, and it is another goal. What was finished for the old name is kept, and counts again if the name comes back.
- **A plan you confirmed in New task** is a goal too, with its words, its tasks and its day. It stays when the plan itself is gone.

## Let pi organise them

pi can keep the goals in order for you. It reads your goals, their days and sentences, and the titles of the open tasks. It sees no code, no text of an issue
and no money, and it has no tools. The titles may come from strangers, so they reach the model as data, and whatever comes back can only
be one of the changes in the table below, about goals and tasks that exist.

**It looks by itself, and that costs money.** One look costs at most $0.40, and pi begins at most 4 a day by itself for the whole deployment, so at most $1.60 a day.
Each look's cap is held before it starts and counts in your [budgets](costs.md). pi looks:

- once a day, where a goal changed since the last look;
- after new tasks that have no goal, at least an hour after the look before;
- when you press **Organise with pi** on Goals, or ask the [Assistant](fleet-chat.md).

It does not look by itself while there is no goal at all, where nothing changed, or for the rest of the day (UTC) after a look that failed, also one you asked for.

### What pi may do

**Organise with pi** has a switch for each kind of change:

| | From the start | Switched the other way |
|---|---|---|
| Look by itself | on | only when you ask |
| Give a task a goal, or say it needs none | alone, with an Undo | it asks you |
| Link a goal to another goal | it asks you | alone |
| Make, split or join goals | it asks you | alone |
| Change a name or a day | it asks you | alone |
| Say that a goal is completed or proven | never | |
| End a goal | never. Two goals that pi joins become one, and the one that is empty then is ended | |

A task that you gave a goal keeps it: pi may only propose another, whatever the switches say. The same goes for joining a goal with such a task into another one, and for any
change that would make a goal completed or proven. Nothing pi does here starts a run or moves a task on the roadmap. What pi did alone stands on Goals for a
day, with one **Undo** for all of it. Every change is in the audit log with who made it, pi or a person.

### A proposal

What pi may not do alone comes as one proposal, on Goals under **pi suggests**. Each change has its reason and a box. Take out the ticks of what you do not want.
Under them stands what the proposal does to the slack of each goal. The preview says it again for the changes you kept, one press makes them all, and one **Undo** takes them all back.
Not what you meant? Say what you want in your own words, and pi makes another, which costs a look.

- **It fits or it is out of date.** When a goal or a task in it changed since, nothing of it can be saved, and pi can make it again.
- **An Undo leaves alone** what somebody changed since, and a goal you said is completed stays completed.
- **What you leave out stays out.** pi does not propose it again for 30 days. The same goes for what you took back, and for all of it after **Not now**.
- **A new proposal takes the old one's place.** It keeps what you did not answer yet and what still fits, unless you asked for it in your own words.
- A look and its proposal are kept for a week.

### Its limits

`PI_GOALS_LOOK_COST_USD` changes what one look may cost, up to $1.00, and `0` turns every look off, yours too. Set it for the worker and the console: the lower
of the two holds. A look uses the deployment's model, also when a Claude, ChatGPT or Google AI Ultra login pays for it, and needs the new [job image](job-image.md). Where no machine's
login can carry one, Goals says so in place of the button. One that failed says why, and what it cost, on Goals.

New task fills in a goal without any model: the one whose label or part the task gets, or else the only goal that names the project. You see it before you confirm, and can pick another.

## Ending a goal

End a goal you gave up, or that is over. Its story stays, and **Go on with it** takes it up again. Its subgoals stay with the other goals they help. Its own tasks
are for no goal until you give them one, and none is closed. A goal that is ended holds nothing up.

## Who sees what

A viewer sees days, states, slack, counts and references, and never a goal's name, its sentence, a part's name, a title or who did it. An agent's token gets
the same as data. The [Assistant](fleet-chat.md) reads a goal's day, state and slack, never its name.

## Where goals are kept

In Valkey (`goals:*`, [backup.md](backup.md)), and each change in the roadmap audit in the logs directory, written before the change is made. A goal that a newer release
wrote is left alone: this release shows how many there are, and changes none of them.
