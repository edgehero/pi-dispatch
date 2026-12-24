# Councils

A council is a project's small panel of AI models. When a run in that project stops to ask a person something, the council
looks at the request first. Each member, on a model of its own, votes on one of the request's choices and says why. In this
release a council settles nothing: every request still waits for a person.

Turn one on in `shadow` mode to find out, for your own requests, how often it would have chosen what you chose. The project's
Settings show that record, with the misses and what its councils cost ([where](#change-it-in-the-console)), and every council has a
page of its own ([where you see it](#where-you-see-it)).

## Turn it on

In the console, open **Projects**, the project, then **Settings**, and find **Council**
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
        { "role": "risk", "model": "anthropic/claude-opus-5-5", "looksFor": "what cannot be undone" },
        { "role": "cost", "model": "openai/gpt-5.2" }
      ],
      "decisionModel": "openrouter/typesafe/jev-1.13",
      "mandate": { "classes": ["convention", "how-to"], "gates": ["budget-raise"] },
      "notes": "We keep the public API stable. We raise a budget once, never twice."
    }
  }]
}
```

| Field | What it is | When left out |
|---|---|---|
| `mode` | `off`, `advise` or `shadow`. `decide` is refused by name: no release does it yet | required |
| `members` | 2 to 5, each a `role`, a `model` and optionally what it `looksFor`. Two members on one model are refused, whichever provider, speed (`-fast`, `-batch`), dated release or thinking level each names, and so is a name that moves (`-latest`) beside a version of it. It goes by the names: one model two providers call by unlike names reads as two | required |
| `rounds` | 1 or 2. In the second round each member reads the others' votes and reasons, then votes again | 2 |
| `maxCostUsd` | the most one council may cost | `"0.30"` |
| `dayUsd` | the most the project's councils may cost in a UTC day | `"3.00"` |
| `maxMinutes` | how long the members may take together, 1 to 30 | 5 |
| `mandate` | the kinds of question (`classes`) and the gates (`gates`) a council's agreement would count for | none |
| `decisionModel` | a classifier that says which kind a request is, a question or an approval ([answer rules](answer-rules.md) use the same kind of model) | no request has a kind, so the council only ever advises |
| `notes` | how you decide, in your own words, up to 2000 characters. The members read it. A character nobody sees, more than two empty lines or more than 8 spaces in a row are refused | the council has too little to go on |

A project without `council` has none, and behaves as it always did. Every model must be installed and have a key on the
worker's host, as for any job. The file needs `"version": 4`; the console writes that itself when it changes such a file.
An unknown field, a near miss of a name or a day cap below the cap of one council refuses the file.

`mandate.classes` may name `convention`, `how-to`, `decided`, `scope`, `product` and `roadmap`
([the roadmap's requests](#the-roadmaps-requests)). It may never name `security` or `money`,
and no setting lets it. `mandate.gates` may name `budget-raise`, the one gate pi-dispatch itself enforces.

## Change it in the console

The **Council** card on a project's Settings holds every setting. A project with no council has the form folded under **Give it a
council**: choose the members' models, then Advise or Shadow. **Preview changes** sends the whole form: it says what each part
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
- **"No council starts yet"** stands at the top of the card as long as these settings can start none: no decision notes, or a cap
  below one vote on the chosen models. Every request then comes to you.
- **The decision model** is a small classifier that says which kind a request is. Without one, no request is inside the list of what
  the council may decide, so every one still comes to you.
- **With nothing switched on it only advises.** A new council starts like that: every request comes to you, with its votes.
- **Two members on one model are refused**: one model asked twice agrees with itself, and their agreement is what counts as proof.
- **Your decision notes go to every member's provider.** A key or a token in them, or in what a member looks for, is refused. One
  that stands in the file already is taken out of what the members are given.
- **A change makes it another council**: one that is waiting or voting ends (`request-changed`) and its request comes to you, and
  when the members, the rounds, what it may decide, the notes or the decision model change, its shadow record starts again.
- If somebody changed the council after you opened the page, or the file changes between your preview and your Confirm, nothing
  is written: look again and make the change on what it says now.

Below the form the card shows the **shadow record**: on how many of the newest ten requests it would have settled you chose the
same, against the nine it needs, the misses, what came to you and why, and what its councils cost in the last 30 days. Then what
it knows, and what no council ever decides. A viewer reads the mode, the members, the caps, what it may decide and the counts,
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
- A project in the roadmap's own `advise` mode asks you about the whole update at once, and no council looks at that.

## From the fleet chat

The [fleet chat](fleet-chat.md#what-it-changes) can let a council decide less, at once and with an Undo, or with a card where
the change does more than that. Letting it decide more, and the decision notes it drafts for you, are cards you confirm. Members,
models, a higher cap or mode and starting a council are yours alone, on the page. Neither the chat nor any other tool can put
security, or money over a cap, in what a council decides.

## What it looks at

A council is asked when a run waits on an [approval](approval-gates.md), or asks a [question](questions.md) whose answers have
names: `approve-decline` or `choice`. A free text question goes where it always went, to a person or to an
[answer rule](answer-rules.md). While a council has a question, no answer rule drafts for it.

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
answered five times is one, its newest answer. A reply that only asks something back is no choice.

## When a request has no kind

The decision model reads a request three times: the question with its choices alone, all that the agent wrote, and that
together with the whole issue. All three have to come out the same. So neither pages of details nor a long issue can outweigh
what the question itself asks.

Some requests it is not asked about at all, because their words do not say what they ask for. Such a request has no kind, so
the members may advise on it and nothing more. It has none where:

- it points somewhere else: an address, another issue or pull request, a commit, "the linked design", "the option Sam picked", a
  file that is said to lay down what to do
- the question is over 600 characters, or its choices are together, what each would do included. A short question cannot hide
  what it asks among other words; its details may be as long as they need to be
- it shows a picture
- the issue was changed since the run was given it, or somebody commented on it after the agent asked. What pi-dispatch writes
  on an issue by itself does not count: a run's status, the files it kept, that it waits or is done, a refusal
- the issue could not be read, the run was started without its text, or it is too long to be read whole

`read.classed` in the council's record says which it was.

**Whose comment is pi-dispatch's** is judged by the account it works as and its exact words together, so nobody passes for it by
copying them, and what you write under the same account counts. Where a worker does not know its own account on a forge, every
later comment counts, pi-dispatch's own too, and its requests there have no kind.

**On Azure DevOps**, an event that did not change a work item's description does not bring it along. A run started by one was
given no text of the item, so its requests have no kind.

**What the first rule cannot see.** It knows English words, and addresses and numbers in any language. "Het gekoppelde ontwerp
volgen", or "the one from the list on the board", points elsewhere too and passes. That is why each member is asked whether it
had enough to go on, and why one that says no sends the request to you. It is also why `decide` mode, when it comes (#1241), has
a bar of its own: what the council got right in `shadow` first.

## How the votes count

The models vote; code counts. A council's answer counts only when all of this is true:

1. every member answered in every round
2. the council and the day were inside their caps
3. the members read enough: your notes, five different earlier choices, the whole request and something of the project's files, and
   none of them, in any round, said it was not enough
4. no member saw instructions to itself in what it read
5. the request is not about security or money. Where the decision model gives those two 20% or more between them, on any of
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
| `would-settle` | the same in `shadow` mode: a council that could decide would have |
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

## What it costs

A council is one job on the project: one container, up to 10 votes and the decision model's three readings. Before the first of
them its whole `maxCostUsd` is set aside on the project's day, and what it did not use is given back after. It also counts
against the project's own [limits](scoped-limits.md) and your deployment's, like any other job.

- A cap with no room for it means it does not start: `cap-reached`, and nothing is spent.
- A cap too small for the three readings and a single vote on your models says `cap-reached` too. Dear models need a larger
  `maxCostUsd`: the check counts the longest vote each could give, and the job's log says what it would need
  (`council_over_cap`, `needsMicros`, in millionths of a dollar).
- Members do not think before they vote where their model allows that. Many larger models do not: those think as little as
  they can, inside a limit. At Anthropic's, Google's and OpenAI's own APIs that thinking is billed inside the limit, so the check
  counts the limit. Anywhere else (a router, another cloud, another provider) it may be billed beside it, so the check counts
  everything the model can write, and such a member needs a much larger cap. Through Radius none is large enough.
- A council that runs out of money halfway ends `failed`, and what its votes cost is spent.
- A worker that dies while a council votes leaves the whole cap spent: nobody can say what the votes cost.
- It is tried once. A council that failed is not bought again.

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
  7 days, with how often a person chose the same, whoever that was.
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
came to, `would` what it would have settled, and `person.agreed` says whether the person chose the same. `setup` names the council it
was: after you change its members, mandate or notes, the count starts again. The run itself is in the run history with the purpose
`council`, and its cost. See [backup](backup.md).

The job needs an image that can hold one (`job-image-council-unsupported` otherwise): use the
[job image](job-image.md) of the same release.
