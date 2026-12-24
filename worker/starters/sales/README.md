# Sales follow-ups

For whoever sells and hates the typing after a call. Keep it in a private folder: call notes and leads are your customers' words.

## What it does

- Drop call notes in calls/ and it writes a follow-up draft, checked against facts.md, and updates the lead's file.
- Each Monday it summarises the pipeline from leads/ and names the deals that went quiet.
- Optionally, label an issue pi:lead and it writes account notes from what the repository holds, every line sourced.

## A typical day

About $2 a day on API keys at list price for five calls. It never spends more than $4 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- A private folder on this computer that is a git repository, with facts.md and a leads/ folder
- For account-notes only: a private repository with the GitHub App

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| follow-up | hourly at a quarter past, 09:00 to 18:00 on weekdays | `follow-up` | cheap | $0.30 |
| pipeline | Mondays at 07:00 | `pipeline-summary` | strong | $0.50 |
| account-notes | an issue gets `pi:lead` (optional) | `account-notes` | cheap | $0.50 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the fleet chat: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`sales-pipeline`, a page of this week's drafts and the last summary, holding at most $0.15 a day.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| HubSpot, Pipedrive or Salesforce | leads from the CRM instead of leads/ | export to leads/. HubSpot's MCP server can be signed in to with an app you create there, but HubSpot says it is not designed for runs without a person |
| Gmail or Outlook | send a draft | not part of this release: nothing is sent for you |
| A call recorder (Gong, Fathom) | notes without typing | have it save transcripts into calls/ |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
