What is ready after setup, the one step left that needs a terminal and why, and the fleet chat docked beside it, carrying on the setup conversation.

**How a person uses it.**
- **Ready**: one line each, ending with the one step left: GitHub events, with why it needs a terminal, the one command, and what runs until then.
- **What happens next**: when the first runs come, and how to start one now.
- **Fleet chat**, docked on the right as on every page (FleetChatSidebar): the setup conversation goes on. It answers what a part does, proposes another starter as an approval. A message that looks like a key is held back by the console: *Not sent*, with where keys go; nothing reaches the chat or its model.

**Panels.** `p-setup-ready-list`, `p-setup-next`, `p-setup-chat`.

**The server provides.** Doctor's checks as the ready list, the applied starters, their next fires, and the fleet chat when it runs.

**Who sees what.** Operators.

**Why it works this way.** A person ends setup knowing what will happen and when, not with a checklist to finish. A step the browser cannot do says why, so the terminal is a known last step, not a surprise.

**Decided** (Rob, 2 Dec): setup starts with one model login, which opens the fleet chat. The chat leads the setup, and stays afterwards for questions and setups. The chat is the AI SDK with the pi harness under it (#1191).

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The three questions stay available as forms, for anyone who would rather not chat.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** The ready lines follow SetupChat's answers. The poller command is the existing `pi-dispatch setup github --no-webhook`; the chat lines are sample data.
