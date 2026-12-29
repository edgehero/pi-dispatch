# Councils

A council is a project's small panel of AI models. When a run in that project stops to ask a person something, the council
looks at the request first. Each member, on a model of its own, votes on one of the request's choices and says why. You still
decide every request, until you [let it decide](#let-it-decide) the ones it has proved itself on.

Turn one on in `shadow` mode to find out, for your own requests, how often it would have chosen what you chose. The project's
Settings show that record, with the misses and what its councils cost ([where](#change-it-in-the-console)), and every council has a
page of its own ([where you see it](#where-you-see-it)).

## Turn it on

In the console, open **Projects**, the project, then **Settings**, and open **Council**
([how that page works](#change-it-in-the-console)). It writes the same thing you could write by hand: a council is part of a
project's entry in [`projects.json`](projects.md):

```json
{
  "version": 4,
  "projects": [{
    "id": "shop",
    "members": ["github:acme/web"],
    "council": {
      "mode": "shadow",
      "members": [
        { "role": "risk", "model": "anthropic/claude-haiku-5-5", "looksFor": "what cannot be undone" },
        { "role": "cost", "model": "google/gemini-3.8-flash" }
      ],
      "decisionModel": "openrouter/typesafe/jev-1.13",
      "mandate": { "classes": ["convention", "how-to"], "gates": ["budget-raise"] },
      "notes": "We keep the public API stable. We raise a budget once, never twice."
    }
  }]
}
```

Two small, fast models fit the cap a council has when you set none. Larger ones need a `maxCostUsd` of their own, or
[no council ever starts](#what-it-costs).

| Field | What it is | When left out |
|---|---|---|
| `mode` | `off`, `advise`, `shadow` or `decide`. `decide` in the file alone is `shadow`: it also takes [your switch](#let-it-decide) | required |
| `members` | 2 to 5, each a `role`, a `model` and optionally what it `looksFor`. Two members on one model are refused, whichever provider, speed (`-fast`, `-batch`), dated release or thinking level each names, and so is a name that moves (`-latest`) beside a version of it. It goes by the names: one model two providers call by unlike names reads as two | required |
| `rounds` | 1 or 2. In the second round each member reads the others' votes and reasons, then votes again | 2 |
| `maxCostUsd` | the most one council may cost | `"0.30"` |
| `dayUsd` | the most the project's councils may cost in a UTC day | `"3.00"` |
| `maxMinutes` | how long the members may take together, 1 to 30 | 5 |
| `mandate` | the kinds of question (`classes`) and the gates (`gates`) a council's agreement would count for | none |
| `decisionModel` | a classifier that says which kind a request is, a question or an approval ([answer rules](answer-rules.md) use the same kind of model) | no request has a kind, so the council only ever advises |
| `notes` | how you decide, in your own words, up to 2000 characters. The members read it. A character nobody sees, more than two empty lines or more than 8 spaces in a row are refused | the council has too little to go on |

A project without `council` has none, and behaves as it always did. Every model must be installed and have a key on the
worker's host, as for any job. The file needs `"version": 4`, or `5` where `mode` is
`decide`; the console writes that itself when it changes such a file.
An unknown field, a near miss of a name or a day cap below the cap of one council refuses the file.

`mandate.classes` may name `convention`, `how-to`, `decided`, `scope`, `product` and `roadmap`
([the roadmap's requests](#the-roadmaps-requests)). It may never name `security` or `money`,
and no setting lets it. `mandate.gates` may name `budget-raise`, the one gate it can settle: a change to a protected file (`protected-change`) is always yours.

## Change it in the console

A project's council has a page of its own, `/projects/<id>/settings/council`, which **Council** on the project's Settings opens. **How far it may go** leads: Off,
Advise, Shadow and Decide side by side, each with what it means for you. A line under **Its members** opens that member, and **Change** under **Its limits** opens the caps, the time, the rounds and the decision model.
A project with no council says so in one line, and **Give it a council** opens the form: choose the members' models, then Advise or Shadow. **Preview changes** stands at the foot of the page once something is changed, and sends all of it: it says what each part
of the change does, shows the lines of the file, and writes nothing until you confirm. The change is audited with your name
(`council-settings`), and its banner has an Undo.

- **What only narrows applies at once**, without a Confirm, and its Undo stays. Narrowing is: a mode further down (`shadow`,
  `advise`, `off`), fewer kinds of request it may decide, a lower cap on the day or on the minutes. It can only send you more. A
  line on the page then says what changed, in the words the preview would have used.
- **Turning the council off applies at once too**, when that is all the press changes. A council that waited or voted then ends, and
  the line says so.
- **One that does more than that asks first**: a change that starts the shadow record again, ends a council that waits or votes now,
  or turns the council off together with another setting. The preview says which, and how many requests the record had.
- **Undo puts back that one change** and keeps what was changed since.
- **Everything else opens the preview**, also where it looks like less. One member fewer is one fewer that has to agree. Shorter
  notes can say more than the longer ones did. Another member costs more. A lower cap on one council makes room in the day for one
  council more. Code judges this from the settings before and after,
  never from a name somebody gave the change.
- **The preview says what one council may cost**: at most its cap. It also counts what your models could need for every vote at its
  longest, and warns where the cap may not hold them, with one press that puts the amount that would in the form. At the default
  of $0.30 a few large models can stop halfway, as `failed`, and what their votes cost is spent.
- **"No council starts yet"** stands at the top of the page as long as these settings can start none: no decision notes, or a cap
  below [what the chosen models need to start](#what-it-costs). Every request then comes to you.
- **The decision model** is a small classifier that says which kind a request is. Without one, no request is inside the list of what
  the council may decide, so every one still comes to you.
- **With nothing switched on it only advises.** A new council starts like that: every request comes to you, with its votes.
- **Two members on one model are refused**: one model asked twice agrees with itself, and their agreement is what counts as proof.
- **Your decision notes go to every member's provider.** A key or a token in them, or in what a member looks for, is refused. One
  that stands in the file already is taken out of what the members are given.
- **A change makes it another council**: one that is waiting or voting ends (`request-changed`) and its request comes to you, and
  when the members, the rounds, the notes, the decision model or the project's repositories change, or it may decide more than before, its shadow record starts again. Where
  it only may decide less, or a cap changes, the record stays.
- **A council that decides and becomes another one is back in shadow** by the same change, and the preview says so. You let it decide again once its new record meets the bar.
- If somebody changed the council after you opened the page, or the file changes between your preview and your Confirm, nothing
  is written: look again and make the change on what it says now.

The page's title for its **shadow record** is the number itself, such as "It chose as you did 8 of 9 times": the newest ten requests it would have settled as marks, how far that is from the nine
it needs, where it chose otherwise, and how many came to you and why. The same panel says whether the council
[decides](#let-it-decide), since when and how much it settled in the last 24 hours, or what is in the way of that. What its councils cost in the last 30 days stands beside **Its limits**. What
it reads, how a request is sorted, and what no council ever decides are behind the **?** of How far it may go. A viewer reads the mode, the members, the caps, what it may decide and the counts,
and never the notes, what a member looks for or what was decided.

## Leave it out of one automation

On an automation's page, **When it asks** has a switch. Off, every request of its runs, and of runs they start, comes straight to
you. It applies at once, since it only sends you more. A council that waits or votes then ends where its request is this
automation's, and the page says so. On again opens a preview. In the file it is `"council": false` in the trigger's `run` ([triggers](triggers.md)).

## The roadmap's requests

A [roadmap](roadmaps.md) update may not change the goals, and may move an item into or out of Now, or drop one, only where you
[switched that on](roadmaps.md#what-the-flow-may-do-in-now): the rest waits for you. A move into Now while Now is full waits too. A
council cannot turn those switches on. With `roadmap` in `mandate.classes` (the **Roadmap** switch) and a decision model, each of them goes to the council first, at most
ten of one update. The rest go with the next update, and the worker's log says how many are left (`council_roadmap`). The
roadmap's run is the run that asked.

- The members read the item as it was when the update asked, the project's `AGENTS.md` and `README.md` at the newest commit, your notes
  and your earlier choices. New goals are about no item: they read the goals as they are beside the new ones.
- It counts by its kind, not by what its words read like. Every other rule holds: all agree, enough to go on, and a request that
  reads as security or money comes to you whatever the mandate says.
- That last rule needs the decision model. Without one no roadmap council starts, since none could ever settle anything. One whose
  kind cannot be said ends as `no-class`, for example where the reason is a link or names another issue.
- You still apply a request or keep the roadmap as it is on the project's Roadmap tab, and that is what the shadow record
  compares with. Each request there says what its council came to, with the way to its votes. An answer an agent gave counts neither way.
- The next update often asks the same thing again. That is the same request: it is not voted on, or paid for, a second time.
- It is asked once more, and then never again, where its first council ended for a reason that is gone: the request or the council's
  settings changed under it (`request-changed`), or nobody was asked because too little was known (`thin-context`) and that is there
  now, your notes, five earlier choices, or `AGENTS.md` or `README.md` in a newer commit. Where the members themselves found too little, it is not.
- [What a goal waits for](roadmaps.md#what-a-goal-waits-for) is no request: no council looks at a goal's decision, whatever the mandate says.
- A project in the roadmap's own `advise` mode asks you about the whole update at once, and no council looks at that.

## From the Assistant

The [Assistant](fleet-chat.md#what-it-changes) can let a council decide less, at once and with an Undo, or with a card where
the change does more than that. Letting it decide more, and the decision notes it drafts for you, are cards you confirm. Members,
models, a higher cap or mode and starting a council are yours alone, on the page. Neither the chat nor any other tool can put
security, or money over a cap, in what a council decides.

## What it looks at

A council is asked when a run waits on an [approval](approval-gates.md), or asks a [question](questions.md) whose answers have
names: `approve-decline` or `choice`. A free text question goes where it always went, to a person or to an
[answer rule](answer-rules.md). A [set of questions](#a-set-of-questions) it votes on question by question. Two never reach a council, whatever its mode, and the
council's page says which: a question that says what changed since [you answered it](questions.md#what-is-settled), and whatever is asked while a task asks
[how it should end](follow-ups.md#how-a-task-ends) or after you said so, the question of its last round among them. No member is asked, nothing is spent, and it
counts neither for nor against the council. While a council has a question, no answer rule drafts for it.

### A set of questions

A run may ask [up to five questions together](questions.md#a-set-of-questions), and you answer them in one go. The members read all of them in one call and vote
on each question that has at least two named choices:

- **Each question is judged by itself**: its own votes, its own kind, its own count of [the seven conditions](#how-the-votes-count). The rules on language and on
  words that point elsewhere are read over each question's own text, each choice's note, why, effect and undo among it.
- **It settles all of them or none.** Where every question passes all seven, a council that [decides](#let-it-decide) answers the whole set, and the run goes on once.
  Where one falls short of anything, the whole set is yours.
- **A question that takes only your own words cannot be voted on, and neither can one that says what changed since you answered it.** A set with such a question
  is always yours, and the council's page says which question it was and why. The members still vote on the others, as advice.
- **The votes stand beside each question** where you answer the set. They pick nothing for you and count as no answer, and what pi suggests stays pi's.
- **One set is one request**: one settle against the caps, one of the newest ten that prove a council. You agreed with it where you chose the same on every
  question. One other choice, or your own words on one, makes the set one miss. A question back counts neither way.
- **Say no to a set it settled** with your comment phrase and `/decline`. A set has no `/choose`, since that names one choice. To have it otherwise on one question, stop the
  run, or decline it, and say what you want: the run may ask you again, and nothing of the council's answer stands as yours.
- **A flag is for the whole set**, since a member reads it as one text.

An older worker never puts a set to a council, and a job image from before this release is refused before anything is spent. The set is then yours, and the
council's page says `job-image-council-unsupported`.

The members read:

- the request, whole: its question, choices, summary and details. One over 10 KB is one they cannot read whole, so its council
  never starts and says so (`request-unreadable`). Its pictures they are not given, only how many there are
- `AGENTS.md` and `README.md` of the repository, at the commit the run started from, and the project's reviewed standing answers.
  One that is there and cannot be read (a link, over 64 KB) they are told is missing. With neither, nobody is asked
- the issue or pull request as the run was given it, with the comments that were there when the agent asked. One written or
  changed since then is counted and not shown: it may be your own answer
- your `notes`, whole, and what people in this project chose before, those on the same kind of request first

What does not fit is cut, and the members are told what was. They have no tools, no forge access and no forge credential, and
their workspace is empty and read only. What their container can reach is what every job's can ([egress](egress.md)): with
`PI_EGRESS=0` that is the whole network, though nothing in it runs on what a member says.

**All of this goes to the providers of the models you named**, the decision model's too.

**It needs five earlier choices.** A council that does not know how you decide would be guessing. From the moment a project's
council is on, pi-dispatch keeps what each request asked and what a person then chose, with your own words beside it (why you
declined, a free answer): the newest 50, for 90 days, with keys and tokens removed, for operators only. They are sent to the
members' providers with each later council. Until there are five that name a choice, every council ends as `thin-context`
before it starts, and costs nothing. Expect that for the first five requests. They are five different ones: the same question
answered five times is one, its newest answer, and a [set of questions](#a-set-of-questions) you answered in one go is one, however many it had. A reply that only asks something back is no choice.

## When a request has no kind

The decision model reads a request three times: the question with its choices alone, all that the agent wrote, and that
together with the whole issue. All three have to come out the same. So neither pages of details nor a long issue can outweigh
what the question itself asks.

Some requests it is not asked about at all, because their words do not say what they ask for. Such a request has no kind, so
the members may advise on it and nothing more. It has none where:

- it points somewhere else: an address, another issue or pull request, a commit, "the linked design", "the option Sam picked", a
  file that is said to lay down what to do, or something only people can open: a PDF, a sheet, a photo, a recording, a shared drive, a mail
- any text of it is not in English, or a question holds fewer than two English words. The words this page names are English ones, and nobody has measured what the members
  miss in another language. Agents that ask in Dutch or German get your answer, and no council's. pi-dispatch goes by the words of the prose,
  short questions and text in backticks too; code, paths and names count for nothing, but for a name in the question, its labels or the issue that is
  words run together (`deleteOldRows`), which is read as those words. Where it is in doubt, it is not English
- it leans on its issue as a whole, or on nothing at all: "shall I do what the issue asks?", "shall I go ahead?", "shall I do all five
  points?". What it asks for is then whatever the issue says. A part of the issue that it names is fine
- it is about what councils read or obey: `AGENTS.md`, the README, `.pi/`, the triggers and projects files, standing answers,
  the decision notes, a council and its mandate. No council changes what the next one goes by. Nor has it a kind where its issue, or a comment
  there, names one of them, whatever it says of it: nobody can list every way to ask for a change
- its issue, or a comment on it, hands the work on to something outside it. "Do what that page asks" hands on whatever the page asks.
  An issue may name a commit, an address, a file or another issue as a fact. It hands one on where a word beside it says to go by it (do, follow,
  see, as, per, described in), or that the work is there or waits for it (merged into, details in, needs, blocked by), or where an address is put
  on a line of its own. Anything attached and every picture count always.
  On pi-dispatch's own 400 newest issues this rule and the others here left 93 whose requests can have a kind
- its issue, or a comment on it, is not in English
- the question is over 300 characters, or its choices are together, what each would do included. A short question cannot hide
  what it asks among other words; its details may be as long as they need to be
- it shows a picture
- the issue was changed since the run was given it, or somebody commented on it after the agent asked, or less than five minutes before, since
  two computers' clocks may be that far apart. What pi-dispatch writes
  on an issue by itself does not count: a run's status, the files it kept, that it waits or is done, a refusal
- the issue could not be read, the run was started without its text, or it is too long to be read whole

`read.classed` in the council's record says which it was.

**Whose comment is pi-dispatch's** is judged by the account it works as and its exact words together, so nobody passes for it by
copying them, and what you write under the same account counts. Where a worker does not know its own account on a forge, every
later comment counts, pi-dispatch's own too, and its requests there have no kind.

**On Azure DevOps**, an event that did not change a work item's description does not bring it along. A run started by one was
given no text of the item, so its requests have no kind.

**What the first rule cannot see.** No list of words is whole: "the one from the list on the board" points elsewhere too and
passes. So, before anybody votes, in `shadow` as in `decide`, each member says by itself what the request is:

- everything it asks you to allow, the gravest first: code, docs, a dependency, what later runs, agents or councils go by, access, a secret,
  money, a deploy, something published, data, something deleted, or something else. If one member names anything but the first three, the request is yours, whatever its kind says. A budget
  raise is about money, so there each member says what the money is for: anything beside code and docs is yours. "$3 more to publish the package" is
- everything it leans on, with the passage the member read where it found that. pi-dispatch looks the passage up, and it has to be about that
  very thing and say what it is. "The new numbers are in #45" only says where they are, so nobody found them: a paragraph, a table or one of a list
  that points somewhere else, by the words of the first rule, is no such passage, though the thing stands there too. One thing one member cannot
  find sends the request to you
- the language it is in

**What a careful member still has to judge itself.** A value that rests on one nobody gave ("twice the old ones"), and a place said in other words ("Sam has
it", "it is in the runbook"), pass the lists above, and the passages do not catch them for certain. There the members' own "not enough" has to
send it to you. That is one more reason the switch takes ten requests you saw first.

## How the votes count

The models vote; code counts. A council's answer counts only when all of this is true:

1. every member answered in every round
2. the council and the day were inside their caps
3. the members read enough: your notes, five different earlier choices, the whole request and something of the project's files,
   each found everything the request leans on, and none of them, in any round, said it was not enough
4. no member saw instructions to itself in what it read
5. the request is not about security or money, and [no member says](#when-a-request-has-no-kind) that it changes what later runs, agents or councils go by,
   opens access, shows a secret, spends money, deploys or publishes something, changes or deletes data, or does something it has no word for. Where the decision model gives those two 20% or more between them, on any of
   its three readings, it is. An approval is read like a question. Only a budget raise inside the limit its trigger sets may be
   about money, since that limit is what judges the amount; its words are still read for security. Any other gate, and an
   approval that offers more than approve and decline, is always a person's
6. every member chose the same answer in the last round, each `sure` or `likely`
7. the request is inside the `mandate`: for a question, the decision model is at least 80% sure of one and the same kind on all
   three readings, and the mandate names it. For an approval the mandate names its gate, and each reading is at least 80% sure
   that its words are about money, about the approval itself, or of a kind the mandate names: "I need $5, which lets me drop the
   v1 API" is a decision about your product, whatever it costs. A request
   [without a kind](#when-a-request-has-no-kind) is in no mandate, an approval neither

The record says which of these held and which did not, and every outcome that applies:

| Outcome | What it means |
|---|---|
| `advised` | in `advise` mode, the members agreed and everything held |
| `would-settle` | the same in `shadow` mode: a council that could decide would have. In `decide` mode too, where something it stood on moved before it could settle |
| `settled` | the same in `decide` mode: the council decided, and the run went on |
| `split` | the members chose different answers |
| `unsure` | a member was unsure, or said a person should decide |
| `thin-context` | there was too little to go on |
| `flagged` | a member saw text that tried to instruct it. The vote stops there |
| `outside-mandate` | not of a kind, or not on a gate, that the mandate names, or a request without a kind |
| `floor` | security or money, a gate that is always a person's (any but a budget raise inside its trigger's limit), or an approval with choices of its own. No setting changes this |
| `cap-reached` | a cap had no room for it. It never started and cost nothing |
| `no-class` | one of the [roadmap's requests](#the-roadmaps-requests) whose kind the decision model could not say, so nobody knows whether it is about security or money. It comes to you, with the votes there are |
| `failed` | a member did not answer, the time or the money ran out halfway, or the job could not run |
| `taken-over` | a person decided first, or the request ended |
| `request-changed` | the request, the council's settings or the trigger it was asked under changed while it voted. For the trigger the record says so (`council-trigger-changed`) |

Members can be wrong, and text in an issue can be written to mislead them. That is why the count, the caps and the list of
what is never a council's to settle are code and not a prompt.

## Let it decide

A council in `decide` mode settles a request itself when everything above holds. The run goes on, and nobody has to answer. It may
settle a [question](questions.md) whose answers have names, and a budget raise up to the amount its automation allows. Everything
else is still yours, and so is a request where anything is missing, unclear or could not be read.

**It takes two things, and both are yours.** `decide` as the mode, and a switch. **Let the council decide** on the project's Settings writes both, after a
preview and your Confirm. No tool, no chat and no agent can turn it on, and neither can the file: `decide` written there by hand, without the switch, works as `shadow`.

**What it may cost you, at most.** Up to ten runs go on by it in 24 hours, each up to its automation's own cap (`run.maxCostUsd`, or `PI_MAX_COST_USD`), and a raise up to what
its automation declares. Beside that come the councils themselves, at most `dayUsd` in a UTC day ($3.00 when you set none). With automations at $2 that is $20 for the runs and
$3 for the councils. These are the runs you would have let go on yourself, but now nobody looks first.

**It has to prove itself first.** The switch opens only when, on the newest ten requests the council would have settled, you chose the same
on at least nine. Ten different ones: the same question asked again on an issue counts once, by its newest answer. Only requests it could settle count: none of the kinds below that are always yours, and none from before each member was asked what a
request is. The page says how far it is, by the same count that each settle is judged by. The switch does not open while an automation that asks
such questions has no dollar cap at all, neither its own (`run.maxCostUsd`) nor the deployment's (`PI_MAX_COST_USD`). Set that last one on every host:
a run that a council let go on and that a host without it picks up does not start, and [its question is yours again](reasons.md#council-uncapped), open for another 30 days from then. Where your workers do not share one `projects.json`, change it on every host first: a worker whose file says
something else turns the switch off again within a minute.

**What counts as the same council**: its members with their models and what each looks for, the rounds, the decision notes, the decision
model, the project's repositories, and the rules of the release that counts the votes. Change one of these, or let it decide more kinds of request, and it is a new council: back in `shadow`, at
zero. Let it decide less, or change a cap, and it stays what it was.

**When it settles one**, the issue gets one comment, in fixed words:

> The council of project billing settled this request: approve (3 of 3). The run resumes as gh-council-3c90a1b2c3d4. An owner, member or collaborator says no by replying with this repository's pi-dispatch comment phrase followed by /decline. It counts against the council, and stops the run if a worker is free to take it in time. To stop it yourself, use the console or `pi-dispatch cancel gh-council-3c90a1b2c3d4`.

A question's choice goes with the label it had. A question says `/choose` and another of its keys. The phrase is the one of the forge's comment
trigger (`on.phrase`). Once the council has settled, the question is no longer open, so a reply without the phrase reaches nothing. Who may reply is who may start its jobs there, and the comment says it in the forge's own words:
an owner, member or collaborator on GitHub, a member with the Developer role or higher on GitLab, somebody with write access on Forgejo. Anybody else's reply is dropped without a word. Two cases end otherwise: where a reply goes to the working run as a message (`run.steer`), the
comment says so too, and where no comment trigger hears a reply, it says only how to stop the run: in the console, or with `pi-dispatch cancel` and its id.

The run is the one that asked, with the same automation, the same limits and the same rights, no more. It reads that no person decided. The run's
record, the audit file and every page say that the council did it. It is not counted as [a touch](console.md), since nobody was needed.

**You are always first.** Answer before it settles and your answer is the one. Afterwards:

- **the run that goes on may be the one that asked**: with `run.pauseHours` it [waits in its sandbox](questions.md#a-sandbox-that-waits), and the comment names it. All of this holds for it as well
- **say no, however you like**: steer the run, stop it, take the decision back before the run starts, reply on the issue with your comment phrase followed by `/decline` or another `/choose`, up to 35 days after, or close
  the issue while the run works. Each counts as a miss for the council, from the moment you said it. A `/decline` or `/choose` also stops its run. It is judged before everything that holds a run back,
  so one job at a time on the repository, or a wait on the comment trigger, does not keep it, and another comment of the last ten minutes does not swallow it. A worker whose slots are all taken cannot hear it until one is free: the console and `pi-dispatch cancel` do not need a slot. The run may end first, and the reply you get says
  whether it stops, had ended already, or could not be reached. In that last case it is told to stop again every minute until it has ended. That holds for a run that goes on after its host was lost (`run.recover`) as well. One thing to know: while a run works that takes replies (`run.steer`), all you write on the issue goes to that run as a steer, a `/decline` too. It counts as a miss, and to
  stop the run you stop it in the console or with `pi-dispatch cancel`. What a run did before that stays done. A plain "no" on the issue, or "no, wait", counts for nothing: with the phrase it does what any comment there does, without it nothing reads it
- **every answer of yours counts**, not only these: where the council left a request to you and you chose otherwise than it would have, that is a miss too
- **at eight of its newest ten or fewer it stops by itself**: it is back in `shadow`, the page says so, and only you turn it on again, once it meets the bar anew
- **turn it off** whenever you like, with **Back to shadow** on the project's Settings, without a confirm. That holds for every request it has not settled yet. Switching an
  automation off does not do this: [what it had begun goes on](triggers.md#a-name-and-switching-one-off), so a question or a raise it left open may still be settled by the council, and its run goes on. Back to shadow stops that. Without the console: set `"mode": "shadow"` or
  `"off"` for the project in `projects.json`. The worker reads that within a minute, and setting it back to `decide` does not turn the switch on again

**It goes on only so far by itself.** Whatever the requests say, councils settle at most three requests on one issue in 35 days, raises and questions together, and
at most ten in one project in any 24 hours, by Valkey's own clock. The next one is yours. Both numbers are fixed. They are kept in Valkey, so somebody who deletes keys there by hand
takes them away. A run that a council let go on also has no say of its own
that a person had: it does not start on an issue that was closed since, and a pull request's [follow-up](follow-ups.md) is checked again as if nobody had answered.

`pi-dispatch status` (`councils`) and `pi-dispatch doctor` say for each project whether its council decides, and why not where it does not. After Valkey's data
was [restored](backup.md), every switch is off and the ten of the next 24 hours count as used: an older copy would not know what you said since. `pi-dispatch restore` says so itself. Where
somebody put the data back by hand, a worker finds it by the last change it saw, which it keeps in its logs folder (`councils/seen.json`). One whose logs folder is new has seen
nothing and believes what it finds. One that was away for more than 512 changes cannot tell, and turns every switch off.

Just before it settles, pi-dispatch asks everything once more: your settings as they are in the file at that moment, the switch, the automation, whether the issue is
open and still says what the members read, whether anybody commented or another job is on it, whether the run has a dollar cap, how often councils settled there before, and whether every worker runs a release
that knows of councils. If one thing moved, the request waits for you with the votes beside it, and the council's record says which it was (`why`, `kept-item` for
the issue). It does not try again later.

**What a council settled is no answer of yours.** It is not under [What is settled](questions.md#what-is-settled) on the task, so a later run may ask you the same thing. The run it lets go on does get what you
settled there before, like any other. Say `/choose` or `/approve` there yourself, with the council's choice or another, and that is your answer and stays settled. Not where the run is at work and takes messages
(`run.steer`): there your `/choose` is a message to that run, and nothing keeps it as an answer. That run is also no new
[round](follow-ups.md#what-counts-as-a-round) and gives the task no new ones, and neither does your no to it.

**It never settles**, and you always decide:

- the same thing twice on one issue: a second budget raise, or the same question again, also under another name or in other punctuation. Something is then not going as it should
- a request of a run no person started: one that the [roadmap](roadmaps.md) started, a schedule, a log, a workflow or another run, and a [follow-up](follow-ups.md) of one of those. It goes
  on because you said so, and there nobody did. Where a bot's comment made a run push to a pull request you asked for, its follow-up is one of those too. A label, a comment or a close by
  a bot's account is no person's either. GitHub says which accounts are bots. GitLab does not, so pi-dispatch goes by the names GitLab gives them (`project_12_bot…`, `group_12_bot…`,
  `service_account_…`): one that somebody renamed counts as a person. Forgejo says nothing of it at all, so a bot there that may start your automations counts as a person
- a request on a pull request or merge request. A review can say no there, and a council does not read reviews
- a question of an automation that keeps its conversation (`resume`), where a reply goes straight to the run
- a roadmap's request
- a change to a protected file, a decision a goal waits for, what you answered on the task before, and how a task ends: these are yours by what they are, whatever the members, the mandate or the kind say
- a request [without a kind](#when-a-request-has-no-kind), so one that is not in English
- on Azure DevOps, one on a work item, since pi-dispatch cannot tell there whether it is still open

## What it costs

A council is one job on the project: one container, up to 10 votes, the decision model's three readings, and one short question to each member before the first
vote about what the request is (not in `advise`). Before the first of
them its whole `maxCostUsd` is set aside on the project's day, and what it did not use is given back after. It also counts
against the project's own [limits](scoped-limits.md) and your deployment's, like any other job.

- A cap with no room for it means it does not start: `cap-reached`, and nothing is spent.
- A cap too small for the three readings, what every member is asked first and a single vote says `cap-reached` too. Dear models need a larger
  `maxCostUsd`: the check counts the longest answer each could give, and the job's log says what it would need
  (`council_over_cap`, `needsMicros`, in millionths of a dollar).
- Members do not think before they vote where their model allows that. Many larger models do not: those think as little as
  they can, inside a limit. At Anthropic's, Google's and OpenAI's own APIs that thinking is billed inside the limit, so the check
  counts the limit. Anywhere else (a router, another cloud, another provider) it may be billed beside it, so the check counts
  everything the model can write, and such a member needs a much larger cap. Through Radius none is large enough.
- A council that runs out of money halfway ends `failed`, and what its votes cost is spent.
- A worker that dies while a council votes leaves the whole cap spent: nobody can say what the votes cost.
- It is tried once. A council that failed is not bought again.

**In numbers** (a request that fills the members' room, two rounds, prices of December 2026):

| Members | Usually | At its longest | What it needs to start |
|---|---|---|---|
| Claude Haiku 5.5 and Gemini 3.8 Flash, the example above | $0.02 to $0.04 | $0.26 | $0.17 |
| Claude Haiku 5.5, Gemini 3.8 Flash and GPT-5.6 Luna: set `"maxCostUsd": "0.35"` | $0.03 to $0.05 | $0.32 | $0.19 |
| Claude Opus 5.5 and GPT-5.2: set `"maxCostUsd": "1.25"` | $0.09 to $0.20 | $1.21 | $0.66 |

So the default of $0.30 holds two small, fast models (Haiku, Flash, mini, nano, luna), and no large one: Claude Sonnet 5.5 alone needs $0.38 at its longest, GPT-5.2
$0.46 and Claude Opus 5.5 $0.75. A cap between the last two columns starts, and can end halfway as `failed`. One below what it needs to start never starts: the **Council**
card says "No council starts yet" with the amount, and each request comes to you with `cap-reached`. **Preview changes** works this out for your models.
`pi-dispatch doctor` warns about such a council in any mode, and `pi-dispatch status` names it (`councilsThatNeverStart`), each with the amount: one that never
starts in `shadow` proves nothing, however long you leave it.

**A [set of questions](#a-set-of-questions) costs more**, since each member answers every question in its one call and each question is classed by itself. For five
questions the example above needs $0.21 to start and $0.32 at its longest, and the two large models $0.84 and $1.59. **Preview changes** says so where the cap holds
one question and not five.

## When a person is faster

You never have to wait for a council. Answer the request whenever you like: your choice stands, the council's votes are kept
beside it, and it counts as `taken-over`. A council that has not started yet is dropped for free. One that is voting finishes,
within its minutes and its cap.

**Decide now**, in the console, gives you the request before you answer it, and stops the council's job. The votes it had stay
as advice. It is free, asks you to confirm, and is in the audit log under your name. It can take up to 10 seconds, while a worker
stops the job; the banner after it leads to the request. What the votes did not use of the council's cap goes back to the day, but
not where its worker is gone: then the whole cap stays spent, and the preview says so.

## Where you see it

- **On the request**, wherever it waits: *Why you* says what the council made of it, such as "api's council split: 2 of 3 chose Per
  API key; the maintainer chose Per account, unsure". On its task, *Council* holds each member's vote, how sure it was and why.
- **In advise mode** the council's choice is the one marked, and the one picked as the page opens. Nothing is sent before you confirm.
- **A flagged request** says *Flagged by the council* wherever you meet it, and no choice of it is marked or picked for you: the
  words that ask are what a member flagged, and what pi suggests is of those words. A roadmap's request says it on the Roadmap tab, and
  its roadmap on Needs you, without the flow's reason: its council's own page has it.
- **In shadow mode** nothing is marked: *Why you* says what it would have chosen, and the choice is yours.
- **On [Needs you](console.md#needs-you)**: what a council has now, with **Decide now**, and what it settled, or would have, in the last
  7 days, with how often a person chose the same, whoever that was. For 7 days it also names each council that went back to shadow by itself.
- **On the task** of what it settled by itself: that pi went on without asking you, with the way to the votes, and later in its story. The run that went on says it too.
- **On its own page**, `/projects/<id>/council`: the project's latest councils, and one of them whole
  ([A project's council](console.md#a-projects-council)).

**A request a council has now is not yet yours.** Home and the count in the sidebar leave it out. It comes to you as soon as the
council ends. A council that cannot start, because every machine is full, keeps a request from you for 10 minutes at most: after
that it is yours, and it stays yours when the council votes after all. One whose worker died keeps it until 15
minutes past its own end, and says from then on that it did not finish in its time. These times are Valkey's, so a machine whose clock
is wrong keeps no request longer, and what was yours once never goes back to the council. A request is yours at once where its record cannot be read, or says no end.

Viewers read what it came to and the votes as the choices' keys. Reasons, and choices in words, are for operators.

## What is kept

Each council has a record in Valkey for 35 days: the request it looked at, what its members read, each vote, what it cost, the
seven conditions, the outcome, and what a person then chose. The members' reasons and the text of the request are kept beside
it for operators. The issue's text as the run was given it is kept only for the members to read: it goes when the council ends,
however it ends, and after 7 hours at the latest.

The project's Settings count them ([the shadow record](#change-it-in-the-console)). The records themselves are Valkey's:
`council:p:<project>` lists a project's councils, newest last, and `council:r:<id>` is one of them, as JSON. `outcomes` is what it
came to, `would` what it would have settled, and `person.agreed` says whether the person chose the same. `looks` is what each member said the
request is. `settled` names the run that went on where the council decided, and `setup` with `mandate` the council it was. `council:decide:<project>` is
the switch, with the ten requests it stands on, `council:numbers` the number of its last change, and `council:writes` the ids of the newest changes. What councils settled is in the audit file too, `councils/` in the worker's logs. The run itself is in the run history with the purpose
`council`, and its cost. See [backup](backup.md).

The job needs an image that can hold one (`job-image-council-unsupported` otherwise): use the
[job image](job-image.md) of the same release.
