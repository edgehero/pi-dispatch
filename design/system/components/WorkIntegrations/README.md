Settings > Integrations > Add Linear: a known outside tool in one Confirm: what it reads and writes, its two server names, the egress it widens, the tokens to make and where to bind them.

**Built by #1323**, with #1362: `/settings/integrations`. As built, Sentry and Jira have a writing server of their own; Linear, Grafana and SonarQube are added for reading alone, Linear because its vendor publishes no list of the tools that write.

**How a person uses it.**
- **What it adds**: what it reads and writes; `linear` reads, `linear-write` also writes; no package is installed.
- **Tokens**: a read token and a write token, and where to bind each. Values never pass through the page.
- **The change**: two entries in mcp.integrations.json and the egress line, a widening for every host; no automation uses it until turned on on its page; Undo.

**Panels.** `p-wi2-dialog`.

**The server provides.** The catalogue of known tools, the console's own overlay file, the egress allowlist, secret names (#1323).

**Why it works this way.** One Confirm with the whole change visible is safer than a page per file.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
