# Councils

A council is a project's small panel of AI models. When a run in that project stops to ask a person something, the council
looks at the request first. Each member, on a model of its own, votes on one of the request's choices and says why. In this
release a council settles nothing: every request still waits for a person.

Turn one on in `shadow` mode to find out, for your own requests, how often it would have chosen what you chose. The console
shows it: [where you see it](#where-you-see-it).

## Turn it on

A council is part of a project's entry in [`projects.json`](projects.md):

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
| `notes` | how you decide, in your own words, up to 2000 characters. The members read it | the council has too little to go on |

A project without `council` has none, and behaves as it always did. Every model must be installed and have a key on the
worker's host, as for any job. The file needs `"version": 4`; the console writes that itself when it changes such a file.
An unknown field, a near miss of a name or a day cap below the cap of one council refuses the file.

`mandate.classes` may name `convention`, `how-to`, `decided`, `scope` and `product`. It may never name `security` or `money`,
and no setting lets it. `mandate.gates` may name `budget-raise`, the one gate pi-dispatch itself enforces.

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
  words that ask are what a member flagged, and what pi suggests is of those words.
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

`council:p:<project>` lists a project's councils, newest last, and `council:r:<id>` is one of them, as JSON. `outcomes` is what it
came to, `would` what it would have settled, and `person.agreed` says whether the person chose the same. `setup` names the council
it was: after you change its members, mandate or notes, the console counts from there again. The run itself is in the run history
with the purpose `council`, and its cost. See [backup](backup.md).

The job needs an image that can hold one (`job-image-council-unsupported` otherwise): use the
[job image](job-image.md) of the same release.
