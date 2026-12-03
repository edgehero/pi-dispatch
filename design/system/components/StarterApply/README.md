Applying a starter: one preview of every file and entry it writes, one Confirm, a clash refused, and Undo.

**How a person uses it.**
- **What it writes.** Each file as a diff: `triggers.json` (its two roles under the project's name, 2 triggers naming `role:cheap` and `role:strong`, the drafts resident), `projects.json` (the project), `scoped-limits.json` (its day cap), and each new flow in the global overlay with Read.
- **Apply.** The day cap and its repository are set here. The preview says what it writes, that flows go into the overlay, that nothing is overwritten, when it can first spend and its cap, and that nothing is sent anywhere. Confirm writes it all; audited as `starter-apply`.
- **When a name is taken.** Refused before anything is written, naming the clash and what to do.
- **Undo.** Removes what it added and nothing else, including leaving a trigger a person added since; the resident stops first. Audited as `starter-undo`.

**Panels.** `p-starter-diff`, `p-starter-apply`, `p-starter-clash`, `p-starter-undo`.

**The server provides.** The starter's entries filled with the person's models, cap and repository, as diffs of the current files; the clash check; a record of what each applied starter added, so Undo is exact; the 5-minute ticket.

**Who sees what.** Operators apply and undo. A tool may propose an apply; a person confirms it.

**Why it works this way.** One preview for everything keeps a starter from landing half applied. Never overwriting by name means applying one cannot change what a person already runs, and two starters can sit side by side.

**Decided** (Rob, 2 Dec): setup starts with one model login, which opens the fleet chat. The chat leads the setup, and stays afterwards for questions and setups. The chat is the AI SDK with the pi harness under it (#1191).

**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, $5.00 by default, shown in the preview and changeable there.
5. The three questions stay available as forms, for anyone who would rather not chat.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then.

**Fixture note.** acme/site, the flows' line counts, the resident's fields and the cron time are sample data. The clash is Development, team beside Development, light, which the team set includes.
