Settings > Secrets, Access, Updates and Audit log: names and states never values, who has which role, what each machine runs, and every write.

**Built by #1362**, part of #1352: `/settings/secrets`, `/settings/access`, `/settings/updates` and `/settings/audit`. As built, a console token is made, renewed and ended on the host: Access lists the people and the commands, and invites a viewer; its tokens file holds no last use.

**How a person uses it.**
- **Secrets**: problems first, then each bundle or profile by name, who uses it, when it was last read.
- **Access**: each token with its role (operator, viewer, agent) and last use; Add a token, Rotate, Revoke.
- **What agent tokens may do**: the folders an agent may run a task in, tasks an hour, writes from a headless session; a person changes them (owner, 10 Dec).
- **Updates**: pinned against newest, with the bump pull request when checks fail; an extension's canary and Adopt; Update pi on a host as a button. Each after a preview. Jobs never update anything.
- **Audit log**: whether the chain holds, then the latest writes and refusals; Export. WorkAuditLog draws it with what always-on automations did (#1382).

**Panels.** `p-wse-secrets`, `p-wse-access`, `p-wse-agents`, `p-wse-updates`, `p-wse-audit`.

**The server provides.** Secret profiles and bundles with their resolvers, roles, pinned versions per host, the hash-chained audit log.

**Why it works this way.** It replaces SecretsScreen, UpdatesScreen and AuditScreen as sections of one Settings page (#1293).

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
