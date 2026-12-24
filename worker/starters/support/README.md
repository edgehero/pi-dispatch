# Support answers

For a project with more questions than people to answer them. You choose each question it answers by labelling it, so nothing goes out in your name that you did not ask for. Start by labelling a few a day and reading what it says.

## What it does

- Label a question pi:answer and it answers it, citing a doc, a file or an issue for every claim, or hands it back to you.
- Once a week it lists the questions people keep asking that the docs do not answer.
- A support desk shows what was answered, what was handed back, and what waits.

## A typical day

About $5.50 a day on API keys at list price for ten answers. It never spends more than $10 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- The GitHub App on the repository (pi-dispatch setup github)
- Docs in the repository: the answers cite them, and a question they do not cover is handed back to you

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| answer | an issue gets the `pi:answer` label | `support-answer` | strong | $1 |
| faq-gaps | Mondays at 09:00 (GitHub) | `faq-gaps` | cheap | $1 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the fleet chat: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`support-desk`, a page of today's answered and handed back questions, holding at most $0.30 a day.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| Intercom, Zendesk or Help Scout | answer tickets, not only issues | Intercom's MCP server, signed in to from the console. The other two were not tried |
| Discord or Slack | answer in a channel | not yet: posting anywhere outside the forge is not part of this release |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
