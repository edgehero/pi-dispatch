What is ready after the three questions, the one step left that needs a terminal and why, and the fleet chat beside it.

**How a person uses it.**
- **Ready**: one line each, ending with the one step left: GitHub events, with why it needs a terminal, the one command, and what runs until then.
- **What happens next**: when the first runs come, and how to start one now.
- **Fleet chat**, beside setup once a key is in: it answers what a part does, proposes another starter as a preview to confirm, and refuses a key typed into the chat without reading or keeping it.

**Panels.** `p-setup-ready-list`, `p-setup-next`, `p-setup-chat`.

**The server provides.** Doctor's checks as the ready list, the applied starters, their next fires, and the fleet chat when it runs.

**Who sees what.** Operators.

**Why it works this way.** A person ends setup knowing what will happen and when, not with a checklist to finish. A step the browser cannot do says why, so the terminal is a known last step, not a surprise.

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The fleet chat sits beside setup once a key is in; the three questions work without it.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** The ready lines follow SetupQuestions' answers. The poller command is the existing `pi-dispatch setup github --no-webhook`; the chat lines are sample data.
