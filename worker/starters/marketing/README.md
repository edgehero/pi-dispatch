# Marketing drafts

For a founder or a small team who knows what to say and has no time to write it five ways. It drafts; you read, change and send.

## What it does

- Drop a talk, notes or a post in inbox/ and it writes channel-sized drafts in drafts/.
- Each week it drafts a post about what shipped, and each month the newsletter.
- Every draft is checked against your brand/voice.md and facts.md; anything it cannot back is marked [check].
- Optionally, label an issue pi:draft in a content repository and it opens a draft pull request with the post.

## A typical day

About $0.50 a day on API keys at list price. An empty inbox costs one short look at the folder. It never spends more than $3 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- A folder on this computer that is a git repository, with brand/voice.md, brand/channels.md and facts.md (the first run says which are missing)
- For draft-post only: a content repository with the GitHub App

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| repurpose | hourly 09:00 to 18:00 on weekdays | `repurpose` | explorer | $0.30 |
| release-post | Thursdays at 10:00 | `release-post` | strong | $0.50 |
| newsletter | Fridays at 10:00 (first of the month only) | `newsletter` | strong | $0.80 |
| draft-post | an issue gets `pi:draft` (optional) | `draft-post` | strong | $0.50 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the fleet chat: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`marketing-editor`, a page of the drafts waiting for you, holding at most $0.10 a day.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| Buffer, LinkedIn or X | schedule a draft | not part of this release: nothing is posted for you |
| Google Drive or Notion | drafts where your team writes | Notion's MCP server, signed in to from the console. For Google Drive, sync the folder with its desktop app |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
