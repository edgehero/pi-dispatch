Settings > Connections as forms: connect a forge, provider keys, model endpoints and reach, an MCP server of your own, subscriptions, and the import from the host's pi.

**Built by #1362**, part of #1352: `/settings/connections`, its subscriptions by #1605, #1606 and #1630. As built, the webhook address is the receiver's own, which the console does not know, so it names the path; the allowlist and its reach are Fleet > Network's (#1416), with a link.

**How a person uses it.**
- **Connect a forge**: address, a write-only token and its scopes, a generated webhook secret, the address to paste into the forge, the account pi acts as; Check and save.
- **Provider keys**: where each is, Add, Replace, and what Replace does to running workers and other machines.
- **Endpoints and reach**: local model servers, private endpoints, the allowlist; Reload the proxy rules.
- **An MCP server of your own**: server, headers with token references, read and write tools.
- **Subscriptions** (#1630) is the same card as WorkLogins: a tile for each login, a provider's together and its default marked, with its machine, its health and limits, the credit its plan includes, what uses it, when its sign-in ends, its reserve and paid extra usage. Google AI Ultra adds its client, the terms a person accepted and the end of its week.
- **What you do with a login**: Sign in, Sign out, Read usage where its provider reports use, one trial where a full plan has no known reset, Edit, Remove, and Make it the default. Each has a preview, and its machine carries it out. The commands stand in the fold.
- **The reserve** is a setting of the machine, so Change goes to Settings. **Paid extra usage** (#1640) asks for the dollars a job may cost and a person's word that it can be on their bill; its preview names the automations it stops. **Use it on another machine too** (#1642) adds the login there, signed out: no credential is copied, so a person signs in there. **There is no Move**: that is this, and then Remove here.
- **How each provider signs in** folds the three guides.
- **Import from the host's pi**: models, skills, persona, previewed.

**Panels.** `p-wce-forge`, `p-wce-endpoints`, `p-wce-mcp`, `p-wce-keys`, `p-wce-subs`, `p-wce-import`.

**The server provides.** Forge credentials and webhooks, provider keys per machine, egress and endpoints, the overlay files, subscription connections (#1293, #1323).

**Why it works this way.** Everything a person sets about connections is a form, as the owner decided on 9 Dec.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
