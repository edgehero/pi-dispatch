Setup as three questions in the browser, after one command. Everything else is done for the person and shown as done.

**How a person uses it.**
- **One command** (`pi-dispatch up --console`) starts the deployment, queue, worker and egress proxy and opens this page signed in. *Already done* lists what it did.
- **1. What is it for?** Pick one or more starters, or none. Answered here: Development, light and Marketing.
- **2. Which models?** (open) A key or a subscription. The key goes into a write-only form, saved on the host and never shown again, and never into a chat. Then one model for each role the chosen starters use: `strong` and `cheap`, from the models that key reaches. Check the key and continue makes one call that costs under a cent.
- **3. Where does your work live?** A forge or a folder on this computer.
- **Fleet chat** says it starts once a model key is in.

**Panels.** `p-setup-questions`, `p-setup-done`, `p-setup-chat`.

**The server provides.** What the one command finished, the starters and the roles they use, the models a key reaches, and the key check's result.

**Who sees what.** An operator, signed in by the one command. A viewer never sees setup.

**Why it works this way.** Today's setup is an eight-step checklist (SetupScreen) and a first trigger whose flow must already be in a repository. A new person knows what they do and which models they pay for; the rest can be done for them, and shown.

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The fleet chat sits beside setup once a key is in; the three questions work without it.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** build3, the key, the chosen starters and models are sample data for a new deployment, as on SetupScreen.
