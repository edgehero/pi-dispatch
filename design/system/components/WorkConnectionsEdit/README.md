Settings > Connections as forms: connect a forge, provider keys, model endpoints and reach, an MCP server of your own, subscription connections, and the import from the host's pi.

**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet.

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
