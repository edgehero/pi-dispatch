Settings > Connections as forms: connect a forge, provider keys, model endpoints and reach, an MCP server of your own, subscription connections, and the import from the host's pi.

**Built by #1362**, part of #1352: `/settings/connections`. As built, the webhook address is the receiver's own, which the console does not know, so it names the path; the allowlist and its reach are Fleet > Network's (#1416), with a link.

**How a person uses it.**
- **Connect a forge**: address, a write-only token and its scopes, a generated webhook secret, the address to paste into the forge, the account pi acts as; Check and save.
- **Provider keys**: where each is, Add, Replace, and what Replace does to running workers and other machines.
- **Endpoints and reach**: local model servers, private endpoints, the allowlist; Reload the proxy rules.
- **An MCP server of your own**: server, headers with token references, read and write tools.
- **Subscriptions**: owner machine, quota windows, reserve, paid extra usage.
- **Import from the host's pi**: models, skills, persona, previewed.

**Panels.** `p-wce-forge`, `p-wce-endpoints`, `p-wce-mcp`, `p-wce-keys`, `p-wce-subs`, `p-wce-import`.

**The server provides.** Forge credentials and webhooks, provider keys per machine, egress and endpoints, the overlay files, subscription connections (#1293, #1323).

**Why it works this way.** Everything a person sets about connections is a form, as the owner decided on 9 Dec.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
