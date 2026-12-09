The setup chat's questions as forms, for anyone who would rather not chat. The model login comes first either way (SetupLogin).

**How a person uses it.**
- **1. What is it for?** Pick one or more starters, or none. Answered here: Development, light and Marketing.
- **2. Which model does what?** (open) The login is already made, with Change. One model for each role the chosen starters use, `strong` and `cheap`, from the models that login reaches.
- **3. Where does your work live?** A forge or a folder on this computer.
- **Fleet chat**: the setup chat asks the same questions; Back to the chat returns, with the answers kept.

**Panels.** `p-setup-questions`, `p-setup-done`, `p-setup-chat`.

**The server provides.** What the one command finished, the starters and the roles they use, the models the login reaches.

**Who sees what.** An operator, signed in by the one command. A viewer never sees setup.

**Why it works this way.** Some people prefer a form, and a form is how setup works when the chat is down. Both write the same answers.

**Decided** (Rob, 2 Dec): setup starts with one model login, which opens the fleet chat. The chat leads the setup, and stays afterwards for questions and setups. The chat is the AI SDK with the pi harness under it (#1191).

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The three questions stay available as forms, for anyone who would rather not chat.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** build3, the login, the chosen starters and models are sample data for a new deployment, as on SetupScreen.
