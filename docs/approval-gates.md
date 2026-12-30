# Approval gates

A gate lets a resumable forge flow ask a person to approve a named action. The container ends while the person decides;
the saved conversation continues in a fresh container. There is no model spend while it is parked, unless the project has a
[council](council.md), which votes on the request while the person decides, or settles a budget raise itself where you
[let it](council.md#let-it-decide).

Configure the initiating trigger and its comment trigger with matching gate declarations, for example:

```json
{
  "on": { "type": "comment", "phrase": "@pi" },
  "run": {
    "kind": "github",
    "flow": "fix",
    "resume": true,
    "gates": ["budget-raise", "deploy:staging"],
    "maxCostUsd": "2",
    "gateBudgetRaiseUsd": "5",
    "gateTimeout": 7
  }
}
```

The agent first posts its summary on the issue or pull request, then calls
`request_approval({action: "deploy:staging", summary: "..."})` as its only tool call. The worker saves the conversation,
publishes a durable request, and marks issues with `pi-awaiting-approval` alongside `pi-awaiting-input`.

An authorized forge reply `/approve` approves; `/decline` with an optional reason declines. Other text asks a question
and resumes the agent with a question result. On pull requests, keep the configured comment phrase before the command.
A question consumes this request; the agent can answer and request approval again. Console operators decide on the
task's page ([console.md](console.md#a-tasks-page)), [Needs you](console.md#needs-you) or the run page, and terminal
`/dispatch chat` accepts the same commands. Viewer accounts cannot decide. A decision given in the console can be withdrawn
while its job waits: a worker applies a decision when it picks the job up and not before, so a withdrawn approval approved
nothing, and the request waits again with its deadline unchanged. Once a worker applied it, it stands.

`budget-raise` is worker-enforced: approval changes the trigger cap to the declared absolute amount for one resumed
container. It cannot exceed the live deployment cap or bypass deployment, repository, project or model spending
windows. Decline, question and expiry grant no increase. Each container reserves and settles its own spending.

`protected-change` is worker-enforced too: the run hands over a patch for a workflow file, a review rule or an instruction file, an operator
approves its exact lines in the console, and the worker commits them. `/approve` on the forge does not approve one. An operator sets it like any gate, on the automation's **Edit** tab, in the row **Another field** of
"Image, skills folder, waiting, locks", as `run.gates`, or in the triggers file. It works on GitHub, with a merge
App that has the permission Workflows ([what it needs](merge-grant.md#what-the-merge-identity-needs)); on another forge the triggers file is refused.

A gate needs `run.resume`, so a flow that holds a credential cannot use one. Such a flow asks a person with
[questions](questions.md) in fresh mode instead: `await_human_input({ options: "approve-decline", ... })` takes only
`/approve` or `/decline`, and the answer starts a new job of the same trigger rather than resuming this one.

Other accepted action names are advisory instructions to the flow or skill. They do not remove shell commands,
credentials or deployment access from the container. Push, default-branch push and PR-opening built-ins are refused;
the current credential modes cannot enforce those gates. Branch protection remains required. Per-gate stricter author
lists are not implemented. Gates require a resumable forge flow without commands, replicas, recovery or forks, and an
image declaring both `approvalGates` and `exitAuth`.

`gateTimeout` optionally declares 1 to 365 days. The session host checks once a minute and records an unanswered
request as declined, then queues its continuation. Host downtime delays processing. Queue failures retain the decline
for retry. The fixed expiry comment is attempted once; a forge failure is logged. Expiry never deletes the decision. Revoked declarations retire requests without a model call, including after restart. Finished request data is retained for 32 days.

In a fleet, declare `PI_WORKER_NAME` on every worker. Replies then route to the host queue that owns the saved session; another host refuses the continuation before spending.

Replies are durably queued first; the session host accepts the first decision atomically at pickup after checking both the initiating and reply declarations. The deadline is judged when the worker accepts the decision, so a reply queued before the deadline but picked up after it declines. The first accepted decision wins. Replies and console previews bind to one request and cannot approve a later gate.
Restart and infrastructure retry preserve the decision and bind it to the exact saved conversation bytes. Exhausting infrastructure retries closes the request; a new authorized run must ask for approval again. A policy refusal closes its continuation without retry;
check its reason and start a new authorized run if needed. An expired, missing, changed or compacted conversation cannot
receive approval by starting a fresh session. If publication fails after a completed container, its work stays saved,
the issue gets an actionable refusal, and no approval is armed. Repair the stores before starting another run.
When the triggers file was written by a newer pi-dispatch, this worker cannot judge the declaration (issue #761): a
park after a completed container arms no approval, the issue gets "No approval is armed: the triggers file was written
by a newer pi-dispatch; upgrade this worker." and the record says `approval-policy-unavailable`, while a decision, a
reply or a resume waiting on that file is deferred (`newer-release`) and an expiry is left for an upgraded worker.

Decision metadata alone crosses the container environment. Accepted human text is read from the existing read-only event input, including on OpenShell, whose exec arguments may be logged.

Public records contain request/action and decision identifiers, hashed decider IDs and time. Summaries, questions and
human reasons stay in the private transcript/answer data and never become run-record metadata. Since issue #1238 the
request also keeps a private copy of its summary and its fields, cleaned of the job's secrets (below); the run record
gains only the priority and four counts.

If terminal request cleanup cannot reach Valkey, the worker logs `approval_terminal_finish_failed`. Restore Valkey and retry the existing failed job before removing it; a new reply cannot take over another job's claim.

## A request that explains itself

Since issue #1238 `request_approval` takes six optional fields beside `action` and `summary`, the same
`await_human_input` takes ([questions](questions.md#a-request-that-explains-itself)). Write the summary so it explains
the request on its own: an operator reads it as the request's "In short".

| Field | What the agent writes | Bounds |
|---|---|---|
| `priority` | How urgent it is | `blocking`, `high`, `normal` or `low`; `normal` when left out |
| `blocks` | What the request holds up, each with one line why | up to 4; `ref` an issue, a pull or merge request, or a CI run on this forge (`#123`, `owner/repo#123`, `!12` on GitLab and Azure, or its address on the forge), at most 300 characters; `why` one line, at most 140 |
| `choices` | Each choice's `effect`: what happens if it is chosen | `effect` one line, at most 140 (and on an approval, up to 2 named choices of their own, below) |
| `recommendation` | The answer it would take: `choice`, how `sure` it is, `why`, and what would `change` its mind | `choice` one of the request's answers; `sure` is `sure`, `likely` or `unsure`; `why` at most 280; `change` at most 200 |
| `details` | Longer explanations, each a `title` and a plain text `body` or a [`table`](questions.md#a-table-in-a-request), and up to 2 `images` ([images in a request](questions.md#images-in-a-request)) | up to 6; title one line, at most 60; body at most 2,000, line breaks allowed |
| `details[].images` | A screenshot, a test report: each a `file`, the name of a file the job saved in `/artifacts`, and a `caption` saying what it shows | up to 2 a detail, 4 a request; png, jpeg, gif or webp; `file` a name, never a path or an address; `caption` one line, at most 140 |
| `links` | Sources, each a `label` and a `url` | up to 8; label at most 60; https, or http only on a self hosted forge's own address, with no user or password in it |

On an approval, `choices` are up to 2 named choices beside Approve and Decline, each `{ key, label, effect }`: a key
of lower case letters, digits and dashes (24 at most, never `approve` or `decline`), a label of one line (40 at most)
and, optionally, what happens if it is chosen. The recommendation names `approve`, `decline` or one of these keys.

```json
request_approval({
  "action": "budget-raise",
  "summary": "Raise this run's cap from $2.00 to $6.00 to finish the browser tests.",
  "priority": "high",
  "blocks": [{ "ref": "acme/web#415", "why": "The fix is half done: 2 commits on pi/issue-415." }],
  "choices": [{ "key": "ship-what-works", "label": "Ship what works", "effect": "Opens the pull request with the 2 commits and files checkout on its own." }],
  "recommendation": { "choice": "approve", "sure": "likely", "why": "The suite stopped at 3 of 4 browser jobs when the cap ran out.", "change": "If checkout is flaky, ship what works and file the flake." },
  "details": [{ "title": "What ran out", "body": "The unit suite passed in 4 minutes." }],
  "links": [{ "label": "Failing browser job", "url": "https://ci.acme.dev/runs/8812/jobs/4" }]
})
```

A named choice is answered with `/choose <key>` on the forge, the command alone (after the comment phrase on a pull
request), or on [the task's page](console.md#a-tasks-page), its open task and the run page, where an operator alone sees
it, with what each choice does. It resumes the run with the decision `question` and the words `Chosen: <key> (<label>)`, as any question
does: it approves nothing, and a `budget-raise` answered with a choice keeps the trigger's own cap. A key the request
does not offer is an ordinary question, its words as sent. The fixed comment at the park names `/choose` only when the
request offers choices.

A call that breaks any bound is refused whole, with one sentence per broken bound, and nothing parks; the run can call
again. The fields are offered only where the worker writes `PI_REQUEST_FIELDS`; an older worker's job, or an older
image, gets the tool as it was. At the park the runner writes `approval.json` beside its session file, and only its
digest rides the signed exit line; the worker reads the file behind that digest, judges the fields again against the
job's forge, cleans every text of the job's secrets, holds back a link the cleaning changed, and keeps the summary and
the fields with the request.

## A trigger that changes

A request belongs to the trigger that parked it as that trigger was then: its gates, their `gateTimeout` and
`gateBudgetRaiseUsd`, and its `maxCostUsd`. Change any of them (on the trigger's card, the job cap is the one of them it
edits), or move the trigger to another place in the file (one added above it does), and:

- every queued job of that trigger is refused `approval-policy-changed` at pickup, before it spends;
- each parked request is cancelled as `approval-policy-changed` when it is answered on the forge, or when it reaches its
  deadline, with a fixed comment on its item. No continuation starts;
- until then the request stands, and every other run on its item is refused `approval-pending`. One asked with no
  `gateTimeout` stands until somebody ends it, and where the trigger has no gates any more, no reply on the forge can.

**End this request.** The console takes no decision on such a request: it would be refused, and the amount it would name is
the trigger's now, not the one asked for. In place of Approve, Decline and the choices it offers **End this request**,
wherever the request is drawn (Needs you, Home, the board and its task). It is a person's alone: a viewer, an agent and the
Assistant do not get it. Its preview says: "This ends the request. Nothing is approved and nothing starts. The task can run
again." The audit log keeps it as `approval-end` with your token's name, the task's story says that a person ended it, and it
has no undo: the task asks again if its next run needs an approval. A request that still follows its trigger cannot be ended
this way; approve or decline it. To decide one after all, put its trigger back as it was and where it was.

**When the job that took the answer is gone.** Cancel a run that already took your answer while Valkey stops answering, and the
run can be gone while its request still stands as taken. Nothing would go on with it, and no other run on the task starts. The
console sees that: the request is back in Needs you, says that the job that took its answer is gone, and **End this request**
ends it the same way. It never ends a request whose job still exists, whether that waits, runs or has finished.

**When the run that asked has left the run history.** A request waits for as long as nobody decides it, and the record of the run that
asked is kept for less. The request stays in Needs you, from the list of open requests the workers keep. The console can send no
answer, since the run goes on from that record. A reply on its item still decides it for as long as the run's saved conversation is kept
([sessions](sessions.md), 14 days unless you set it); after that nothing can. **End this request** ends it, also where it still follows
its trigger. It never does so on a guess: where the run's record could not be read, or the request is less than ten minutes old, it is
refused.

A reply on the forge that was queued before the end finds the request gone and starts nothing. An `/approve` written after it
is an ordinary comment: it approves nothing, and it can start a new run of the comment trigger, which spends. The console
writes nothing on the forge, so the comment that says "Reply /approve" and the waiting label stay on the issue.

A GitLab merge request trigger that matches by label (`on.any` or `on.all`) is the same trigger to these checks while it is
unchanged: its event is its own, `pull_request`, though GitLab reports the match as a label.

The preview of such an edit names each job in line it refuses, a reply to one of the trigger's parked approvals among
them, and says how many parked approvals it cancels: every one, for a trigger with a `gateTimeout`; at least the ones its
parked runs name, for one without ([the edit preview](console.md#what-a-triggers-jobs-get)). A change to anything else, such as the flow or a model, keeps
them.
