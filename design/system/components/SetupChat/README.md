The fleet chat sets up pi-dispatch with the person, on the model they just signed in with.

**How a person uses it.**
- **The chat** asks, one at a time, with buttons or a short form in the chat (tools `dispatch_ask_choice` and `dispatch_ask_roles`); each answer shows under its question:
  1. What will you use it for? Here Development, light and Marketing.
  2. Where does your work live? GitHub; the chat checks it, and creating the GitHub App happens on GitHub, then shows as connected.
  3. Which model does what? A model for `strong` and for `cheap`, from the models the login reaches.
- **The approval**: both starters in one preview, as an AI SDK approval in the chat, with *Asked by the fleet chat* on top and Show every file for the diff (StarterApply). Apply both writes them in the person's session.
- **Progress**: one line per step, done, waiting or still to come, ending with the one terminal step. *Set up without the chat* switches to the forms with the answers kept.
- A question at any point ("what is a resident?") is answered in the same chat.

**Panels.** `p-setup-chatflow`, `p-setup-progress`, `p-setup-done`.

**The server provides.** The fleet chat's setup conversation, its ask tools and their answers, the forge check, the models the login reaches, the starters' combined preview and ticket, and the progress.

**Who sees what.** An operator.

**Why it works this way.** Each question can explain itself when asked, and the person ends with the chat they will use afterwards. Every write is still the console's own preview, confirmed by the person.

**Decided** (Rob, 2 Dec): setup starts with one model login, which opens the fleet chat. The chat leads the setup, and stays afterwards for questions and setups. The chat is the AI SDK with the pi harness under it (#1191).

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The three questions stay available as forms, for anyone who would rather not chat.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** The times, the 6 models, acme/site and acme/api, and the counts in the preview are sample data; the starters and their roles are StarterGallery's.
