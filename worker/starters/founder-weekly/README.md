# Founder weekly

For a founder who wants Monday morning to start with a decision, not with reading. It works best beside other starters writing into the same folder.

## What it does

- Every Monday it reads the week's work in your folder and writes one page: what moved, what is stuck, and three decisions.
- Its desk tells you when the page is ready, and reminds you until you mark the week's decisions made.

## A typical day

About $1 a week on API keys at list price. It never spends more than $1 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- A folder on this computer that is a git repository where your notes, drafts and the other starters' output live

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| weekly | Mondays at 07:00 | `state-of-things` | strong | $0.80 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the fleet chat: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`founder-weekly-desk`, a page that says when this week's page is ready and reminds you until the decisions are made, holding at most $0.10 a day. It sees when the run ended, not what it wrote: the decisions are at the end of `weekly/<date>.md` and in the run's kept files.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| Stripe or your analytics | real numbers on the page | their MCP server with a restricted read key |
| Your calendar | what the week holds | not tried yet: a calendar with an MCP server can be signed in to from the console |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
