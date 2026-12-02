The starters: ready-made setups for what a person does, each with what it does, what a typical day costs, what it needs, and the roles it uses.

**How a person uses it.**
- **First**: Development, light (applied here, with Undo), Marketing and Sales. **Later**: Development, team, Support, Documentation and Research.
- Each card: what it does, one line each; a typical day's cost on the models you choose; what it needs from you; its two roles. Preview opens StarterApply. Its README says more.
- **Elsewhere**: the same apply as `pi-dispatch starter apply <name>`, and as a tool the fleet chat can propose for a person to confirm.

**Panels.** `p-starters`, `p-starters-cli`.

**The server provides.** The starters shipped with this version (`starters/<name>/starter.json`, its flows and README), and which are applied here.

**Who sees what.** Operators see Preview and Undo. Viewers see the cards and what is applied.

**Why it works this way.** The pieces a starter needs already exist (model roles, the global overlay, residents with pages and questions, projects and limits). A starter only puts them together, so a person gets useful work without writing a trigger, a flow or a triggers file first.

**Decided** (Rob, 2 Dec): setup starts with one model login, which opens the fleet chat. The chat leads the setup, and stays afterwards for questions and setups. The chat is the AI SDK with the pi harness under it (#1191).

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The three questions stay available as forms, for anyone who would rather not chat.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** The daily costs, needs and which starter is applied are sample data.
