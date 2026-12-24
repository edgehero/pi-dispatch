# Research digest

For anyone who should keep up with a field and cannot read everything. You choose the sources and say what matters; it reads and ranks.

## What it does

- Each morning it reads the sources in sources.md, ranks what is new against interests.md, and writes the top ten to digests/.
- Optionally, label an issue pi:research and it researches the question, asking before it goes further than its cap.

## A typical day

About $0.50 a day on API keys at list price, less on a cheap local model. It never spends more than $2 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- A folder on this computer that is a git repository, with sources.md and interests.md
- The hosts of your sources in the egress allowlist: a source it cannot reach is named in the digest

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| digest | every morning at 05:00 | `digest` | cheap | $0.30 |
| deep-dive | an issue gets `pi:research` (optional) | `deep-dive` | strong | $1 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the fleet chat: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`research-morning`, a page that says whether today's digest ran, holding at most $0.10 a day.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| A search API (Brave, Exa, Tavily) | search, not only your sources | their MCP server with an API key, and its host in egress |
| Zotero or Readwise | your reading list as a source | export it to a feed and list it in sources.md |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
