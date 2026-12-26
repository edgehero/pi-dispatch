# Maintenance

For a repository that should stay healthy without anyone's week going into it. It reads, sorts and drafts; a person still decides every merge and every release.

## What it does

- On a dependency bot's pull request it says what the upgrade changes here: safe, check or breaks.
- Label an upgrade pi:fix-upgrade and it makes it pass on the bot's branch.
- Each hour it measures whether the default branch is red and whether an issue labelled security is open, without a model, and keeps an issue for a target that is off.
- On a morning when main has been red for more than a day it sorts the CI failures in one CI health issue. Each morning it checks dependencies for known vulnerabilities in one Security issue.
- Each Friday it drafts the release notes as a draft release, never published.

## A typical day

About $3 a day on API keys at list price, most of it the upgrade fixes and the morning vulnerability check. Measuring costs
nothing, and on a morning when the default branch is fine the CI triage does not run. It never spends more than $8 in a day: the starter adds a project with that day cap, and each
run has its own cap too. On a ChatGPT or Claude subscription the runs use your subscription's allowance instead, and a run waits
for the allowance rather than moving to a paid key.

## What it needs from you

- The GitHub App on the repository (pi-dispatch setup github)
- A label `security` on the repository, on the issues that report a vulnerability: the security target counts them
- The vulnerability check reaches its database: add the hosts the preview names to egress, or the check says it could not

## What it sets up

| Part | When it runs | Flow | Model role | Each run at most |
|---|---|---|---|---|
| upgrade-notes | a dependency pull request opens (GitHub) | `upgrade-notes` | cheap | $0.50 |
| upgrade-fix | a pull request gets `pi:fix-upgrade` | `upgrade-fix` | strong | $3 |
| health | every hour, without a model (GitHub, GitLab, Forgejo) | none | none | $0 |
| ci-triage | 07:00, on a day the target `main-green` is off (GitHub) | `ci-triage` | cheap | $0.50 |
| cve-triage | daily at 07:30 (GitHub) | `cve-triage` | cheap | $0.50 |
| release-notes | Fridays at 08:00 (GitHub) | `release-notes` | cheap | $1 |

`strong` and `cheap` are roles you map to models you hold on the Models page or in the Assistant: a subscription, a key,
OpenRouter or a local model. `explorer` uses `cheap` unless you map it. A part you leave out in the preview is not added.

## What it measures

| Target | It is met while | When it is off |
|---|---|---|
| `main-green` | the default branch was red for at most 24 hours | an issue titled `[health] maintenance-health main-green`, and the CI triage runs in the morning |
| `security` | no issue with the label `security` is open | an issue titled `[health] maintenance-health security` |

pi-dispatch opens and closes those issues itself: closed once the target was met for 6 hours. A target it cannot read counts
as not known, never as met, so the CI triage runs that morning. The vulnerability check runs every day whatever a target
says, since a new vulnerability can appear on a day when nothing here changed.

On Azure DevOps these are not measured, and neither are they in a deployment without a projects file or when you leave
`health` out: the CI triage then runs every morning.

## Its desk

`maintenance-board`, a page with this week's upgrades, the last checks and their outcomes, holding at most $0.20 a day.

## What to connect

A starter wires in no outside server. Connect one yourself when you want it, as the MCP page of the pi-dispatch docs
describes, and name it in the trigger's `run.mcp`. A server that takes a token gets it from the reviewed file. One that
takes only an OAuth sign-in is signed in to once, by a person, from the console's Connections page.

| Tool | What it adds | How |
|---|---|---|
| Snyk or Socket | a second opinion on a package | their MCP server with an API token |
| PagerDuty | page someone when the CI health issue turns red | a notification rule, no MCP needed |

## Undoing it

Starters, then Undo, removes what this starter added: its triggers, its health targets, its desk, its project and its folder of flows. An
entry you changed since is kept and named, and so is its flows folder while a kept schedule still uses it.
