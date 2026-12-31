# All docs

One page per subject. New here? Start with the [README](../README.md), then [a tour in pictures](tour.md).

**Getting started and running it:** [a tour in pictures](tour.md), [from in the loop to out of the loop](stepping-back.md),
[common worries](common-worries.md), [words used here](glossary.md), [where it runs and setting up a host](hosting.md), [console](console.md), [panel](panel.md), [service](service.md),
[backup](backup.md), [upgrading](upgrading.md), [multi host](multi-host.md), [polling](polling.md),
[notifications](notifications.md).

**Watching and steering:** [steering](steering.md), [chat](chat.md), [sessions](sessions.md),
[durable runs](durable-runs.md), [questions](questions.md), [approval gates](approval-gates.md), [answer rules](answer-rules.md), [what a project knows](knowledge.md),
[councils](council.md), [Zero touch](zero-touch.md), [outcomes](outcomes.md), [watch](watch.md), [watch decisions](watch-decisions.md), [dispatchers](dispatchers.md),
[reasons](reasons.md), [job limits](job-limits.md), [artifacts](artifacts.md), [lifecycle feed](lifecycle-feed.md),
[metrics file](metrics.md),
[residents](residents.md), [Assistant](fleet-chat.md), [starters](starters.md).

**Triggers and flows:** [triggers](triggers.md), [what a job gets](what-a-job-gets.md), [workflows](workflows.md), [wait for](wait-for.md), [named locks](locks.md),
[pause windows](pause-windows.md), [replicas](replicas.md), [canary](canary.md),
[excluded tools and extensions](exclude-tools.md), [MCP](mcp.md), [global pi overlay](global-pi-overlay.md),
[merge grants](merge-grant.md), [work items](work.md), [follow-ups](follow-ups.md).

**Money and machines:** [costs](costs.md), [insights](insights.md), [graph](graph.md),
[scoped limits](scoped-limits.md), [projects](projects.md), [allocation](allocation.md),
[portfolio manager](portfolio-manager.md), [goals](goals.md), [roadmaps](roadmaps.md), [project views](project-views.md), [progress](progress.md), [sizing](sizing.md).

**Models and keys:** [providers and models](providers-and-models.md), [provider keys](provider-keys.md), [model relay](model-relay.md), [subscription auth](subscription-auth.md),
[model roles](model-roles.md), [model pools](model-pools.md), [model failover](model-failover.md), [model proposals](model-proposals.md),
[secrets](secrets.md).

**Isolation:** [backends](backends.md), [agents](agents.md), [Podman](podman.md), [egress](egress.md),
[job image](job-image.md), [sandbox](sandbox.md), [sandbox gateway](sandbox-gateway.md).

## Forges

| Forge | Webhook | Who may fire a job | Doc |
|---|---|---|---|
| GitHub | `/`, or `poll` mode | A collaborator's label, `@pi` comment or formal review | [`github.md`](github.md) |
| GitLab, 17.4 or newer, self hosted through `GITLAB_URL` | `/gitlab` | Developer or higher, checked on every trigger | [`gitlab.md`](gitlab.md) |
| Forgejo and Gitea | `/forgejo` | Permission on that repository, read with a separate token no job sees | [`forgejo.md`](forgejo.md) |
| Azure DevOps | `/azure`, a Service Hook | The weakest transport of the four (no HMAC signature, no signed timestamp), so read the doc first | [`azure-devops.md`](azure-devops.md) |

These forges have one auth source each, a token you create, so setting theirs to `app` gets a clear refusal at boot.

## For developers

[Working on pi-dispatch](development.md) has the tests, the folders and what a change needs. The design lives in [`specs/`](../specs/), and the specs are
the source of truth, not a summary of the code. Start with [`specs/constitution.md`](../specs/constitution.md) for the rules that never bend,
[`specs/design.md`](../specs/design.md) for the decisions and what was rejected, and [`specs/interfaces.md`](../specs/interfaces.md) for the file and container
contracts. Every spec file ends with a revision history, corrections included.
