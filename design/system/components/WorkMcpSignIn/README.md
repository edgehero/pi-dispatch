Sign in to an MCP server that takes only OAuth: once, by a person. The machine keeps it, and a job gets one short-lived token.

**Built by #1264.** On today's Connections page. Adding a server with one click is #1323's, and the new Settings page #1362's; both take this card as it is.

**How a person uses it.**
- **MCP servers** lists each server of mcp.json with one state, one sentence, who gets a token for it, and Sign in or Sign out.
- **The preview names the site** a person signs in at, and that is the only site the page then links to.
- **Paste the address** when the browser is on another machine. On the machine itself the page finishes alone.
- **An app of your own**, for a vendor that registers nobody: its id, then its secret, each sealed to the machine's key.
- **Sign out** says what a job that runs now keeps, and afterwards whether the vendor took the access back or what is left to do there.
- **What its jobs get** names the server a token is for, on the automation's page.
- **Every state**: signed in, renewal not confirmed, sign in again, changed, left over, under way, a private address, an older machine, a machine that is away, read-only, a viewer, the fleet chat.

**Panels.** `p-msi-servers`, `p-msi-in`, `p-msi-own`, `p-msi-gets`, `p-msi-out`, `p-msi-stops`, `p-msi-states`.

**The server provides.** Each machine's `mcpSignIns` on its registry row (server, state, when it was signed in and renewed, when the token ends, whether the vendor can take it back), the overlay's mcp.json, the triggers' `run.mcp`, and the sign-in session's record.

**Why it works this way.** Many vendors offer their MCP server with a browser sign-in and nothing else, and a job has no browser. A person can do that once; what a job then needs is only the right to use one server for a while.

**It adds no page.** It is one card on Connections. No agent signs in or out, the fleet chat included.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
