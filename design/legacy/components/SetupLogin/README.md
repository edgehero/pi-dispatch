Setup's first step after the one command: sign in to a model. The fleet chat needs a model before it can help, so this is the one form before the chat.

**How a person uses it.**
- **One command** (`pi-dispatch up --console`) starts the deployment, queue, worker and egress proxy and opens this page signed in. *Already done* lists what it did.
- **Sign in to a model**, one of three:
  - **API key**: Anthropic, OpenAI, OpenRouter, Gemini or DeepSeek, in a write-only form. Check it and open the chat makes one call that costs under a cent. The key is saved on the host, never shown again, and never goes into a chat.
  - **Sign in with ChatGPT**: OpenAI's sign-in in a new tab; the login lands on the host and this page never sees a token. A browser on another computer needs the callback tunnel first, given as one command.
  - **Claude subscription**: through the claude-oauth extension, after checking Anthropic's terms for the plan.
- **Then the setup chat** lists what the chat will ask, and offers *Set up without the chat* (SetupQuestions).

**Panels.** `p-setup-login`, `p-setup-done`, `p-setup-next-chat`.

**The server provides.** What the one command finished; the providers a key can be for; the host's subscription connections and their login state; the key check's result. Never a key or a token.

**Who sees what.** An operator, signed in by the one command. A viewer never sees setup.

**Why it works this way.** Today's setup is an eight-step checklist (SetupScreen). With a model first, the rest can be a conversation that explains itself, and the login it makes is the one the fleet chat and the starters use.

**Decided** (Rob, 2 Dec): setup starts with one model login, which opens the fleet chat. The chat leads the setup, and stays afterwards for questions and setups. The chat is the AI SDK with the pi harness under it (#1191).

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The three questions stay available as forms, for anyone who would rather not chat.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** build3 and the key are sample data for a new deployment, as on SetupScreen. The ChatGPT callback port is the one `docs/subscription-auth.md` names.
