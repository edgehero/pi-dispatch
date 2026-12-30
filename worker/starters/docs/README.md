# Docs that stay true

For a project whose docs drift a little every day. It keeps them true in small steps, instead of a rewrite nobody has time to read.

## What it does

- Each night it reads yesterday's commits and fixes what they made wrong in the docs, in one commit on its own branch, or nothing.
- Once a week it checks links, examples and stale pages, and keeps a report.
- On a repository instead of a folder, the same each night as a draft pull request (optional).
- Optionally, on each new pull request, it names the doc pages the change makes wrong.

## A typical day

About $2.50 a day on API keys at list price. It never spends more than $6 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- A clone of the repository on this computer
- For docs-impact only: the GitHub App on the repository

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| docs-sweep | every night at 04:00 | `docs-sweep` | strong | $1 |
| docs-nightly | every night at 02:00, on the repository (GitHub, optional) | `docs-nightly` | strong | $1 |
| docs-impact | a pull request opens (GitHub, optional) | `docs-impact` | cheap | $0.50 |
| docs-audit | Mondays at 05:00 | `docs-audit` | cheap | $1 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the Assistant: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`docs-steward`, a page of the sweep branches waiting for a look and the last audit, holding at most $0.20 a day.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| Mintlify or ReadMe | check the published site, not only the source | their MCP server with an API token |
| A link checker service | external links too | add its host to egress and name it in the audit's task |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
