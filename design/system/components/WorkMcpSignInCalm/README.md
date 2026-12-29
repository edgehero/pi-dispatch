Settings > Connections > MCP servers, calm: which one needs me, and which jobs get which?

**Built (#1717, part of #1675).** It took the place of WorkMcpSignIn, on the same address. Its address is new: before, it was a part of Connections. Who signs in, and where, is still in the preview of each.

**How a person uses it.**
- **Needs a sign-in** leads: each server that holds work up, with Sign in. When none does, it is gone.
- **Which jobs get which server** is drawn: the server, the automations it goes to, and how it stands. Red is stopped.
- **Who holds the sign-in** in three steps: you sign in, one machine keeps it, a job gets a token that ends.
- **Before a job starts**: what happens in each case. The four that people meet, and the others behind All 6.
- **The rest of it**: Sign out, Sign in again, an app of your own, and what the jobs of an automation get.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wmcc-need`, `p-wmcc-all`, `p-wmcc-how`, `p-wmcc-then`, `p-wmcc-rest`, `p-wmcc-in`, `p-wmcc-own`, `p-wmcc-each`, `p-wmcc-gets`, `p-wmcc-out`, `p-wmcc-stops`, `p-wmcc-states`, `p-wmcc-add`.

**The server provides.** As before: each machine's sign-ins on its registry row, the overlay's mcp.json, and which automations a server is for.

**Why it works this way.** The one server that held work up stood second in a list of four.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
