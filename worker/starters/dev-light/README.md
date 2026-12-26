# Light dev help

For one person or a small team who wants help on a repository without a process around it. You decide what gets worked on by labelling it; nothing starts on its own except the nightly tidy.

## What it does

- Label an issue pi:fix and it opens a draft pull request, or explains its approach when the change is large.
- Write @pi in a comment and it answers from the code, or makes the one small change asked for.
- At night it runs your formatter and linter on its own branch, or leaves everything as it was.

## A typical day

About $4 a day on API keys at list price: two or three fixes, a handful of answers and the tidy. It never spends more than $10 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- The GitHub App on the repository (pi-dispatch setup github), for the label and the comment
- A clone of the repository on this computer, for the nightly tidy
- Two model roles mapped: strong for the fixes, cheap for the rest

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| fix | an issue gets the `pi:fix` label | `fix` | strong | $3 |
| comment | a comment says `@pi` | `answer` | cheap | $1 |
| tidy | every night at 03:00 | `tidy` | cheap | $0.50 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the Assistant: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

None: this starter keeps no desk. Its runs show on the console's Overview and on each issue.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| Sentry | the stack trace behind an issue | added in the console: Settings > Integrations, with a token that only reads |
| Linear or Jira | the ticket an issue mirrors | added in the console: Settings > Integrations, with a token that only reads |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.

- Only one comment trigger per forge is possible: if you have one already, leave the comment part out in the preview.
