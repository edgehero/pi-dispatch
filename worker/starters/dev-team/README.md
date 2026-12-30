# Dev team

For a team that reviews every change. It takes the first look at each pull request so people spend their review time on design, and it does the follow-up typing on its own pull requests.

## What it does

- Label an issue pi:fix and it opens a draft pull request, or explains its approach when the change is large.
- Write @pi in a comment and it answers, or makes the one small change asked for.
- Every new pull request gets a first review: serious problems only, at most five comments.
- When a person asks for changes on a pi pull request, it makes them and replies to each remark.
- Once a week it turns remarks people keep repeating into rules in the contributor notes, as a draft pull request.
- A triage board shows what it did today and what waits for a person.

## A typical day

About $15 a day on API keys at list price for a team opening five to ten pull requests a day. It never spends more than $30 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- The GitHub App on the repository (pi-dispatch setup github)
- A clone of the repository on this computer, for the nightly tidy
- Two model roles mapped: strong for fixes and reviews, cheap for the rest

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| fix | an issue gets the `pi:fix` label | `fix` | strong | $3 |
| comment | a comment says `@pi` | `answer` | cheap | $1 |
| review | a pull request opens (GitHub) | `review` | strong | $2 |
| address-review | a person requests changes (GitHub) | `address-review` | strong | $3 |
| tidy | every night at 03:00 | `tidy` | cheap | $0.50 |
| learn-rules | Mondays at 06:00 (GitHub) | `learn-rules` | cheap | $1 |
| sort | every morning at 07:00 (GitHub, optional) | `sort-issues` | cheap | $0.50 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the Assistant: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`dev-team-triage`, a page on the console with today's runs, what needs a look and today's spend. It holds at most $0.30 a day of the cheap role, and asks you when an item fails twice.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| Sentry | the stack trace behind an issue | added in the console: Settings > Integrations, with a token that only reads |
| Linear or Jira | the ticket an issue mirrors | added in the console: Settings > Integrations, with a token that only reads |
| Slack | the board's numbers in a channel | a notification rule (docs/notifications.md), no MCP needed |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.

- Only one comment trigger per forge is possible: if you have one already, leave the comment part out in the preview.
- The review and address-review parts use GitHub's pull request events; on another forge they are left out.
