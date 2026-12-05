# Maintenance

For a repository that should stay healthy without anyone's week going into it. It reads, sorts and drafts; a person still decides every merge and every release.

## What it does

- On a dependency bot's pull request it says what the upgrade changes here: safe, check or breaks.
- Label an upgrade pi:fix-upgrade and it makes it pass on the bot's branch.
- Each morning it sorts yesterday's CI failures in one CI health issue, and checks dependencies for known vulnerabilities in one Security issue.
- Each Friday it drafts the release notes as a draft release, never published.

## A typical day

About $3 a day on API keys at list price, most of it the morning checks. It never spends more than $8 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- The GitHub App on the repository (pi-dispatch setup github)
- A clone of the repository on this computer, for the morning and Friday parts
- The vulnerability check reaches its database: add the hosts the preview names to egress, or the check says it could not

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| upgrade-notes | a dependency pull request opens (GitHub) | `upgrade-notes` | cheap | $0.50 |
| upgrade-fix | a pull request gets `pi:fix-upgrade` | `upgrade-fix` | strong | $3 |
| ci-triage | daily at 07:00 (GitHub) | `ci-triage` | cheap | $0.50 |
| cve-triage | daily at 07:30 (GitHub) | `cve-triage` | cheap | $0.50 |
| release-notes | Fridays at 08:00 (GitHub) | `release-notes` | cheap | $1 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the fleet chat: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## Its desk

`maintenance-board`, a page with this week's upgrades, the last checks and their outcomes, holding at most $0.20 a day.

## What to connect

A starter wires in no outside server: a job's MCP servers take a token from the reviewed file and never an OAuth
sign-in, and most of these tools offer nothing else. Connect one yourself when you want it, as the MCP page of the
pi-dispatch docs describes, and name it in the trigger's `run.mcp`.

| Tool | What it adds | How |
|---|---|---|
| Snyk or Socket | a second opinion on a package | their MCP server with an API token |
| PagerDuty | page someone when the CI health issue turns red | a notification rule, no MCP needed |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
