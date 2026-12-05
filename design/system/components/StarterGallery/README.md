The starters: ready-made setups for what a person does, each with what it does, what a typical day costs, what it needs, and the roles it uses.

**How a person uses it.**
- **Applied here**, first: each starter applied on this computer, its state, when and from where, with Undo.
- **Nine starters**, each a card: what it does in a sentence, its day cap and a typical day's cost, its roles, and whether it works on a repository, a folder or both. Its name opens StarterApply, with its README.
- **From a folder or GitHub**: a starter from outside this release, a folder on this computer or a GitHub repository at one full commit. Its preview shows every file.
- **Elsewhere**: the fleet chat proposes a built-in starter as a card a person confirms.

**Panels.** `p-starters-applied`, `p-starters-gallery`, `p-starters-outside`.

**The server provides.** The starters shipped with this version (`worker/starters/<name>/`: `starter.json`, its flows, its desks and its README), and the ledgers of what is applied here (`starters/<name>/applied.json`).

**Who sees what.** Operators see Undo and the outside form. Viewers see the cards and what is applied.

**Why it works this way.** The pieces a starter needs already exist (model roles, residents with pages and questions, projects and limits). A starter only puts them together, so a person gets useful work without writing a trigger, a flow or a triggers file first.

**Decided** (Rob, 5 Dec): all nine starters ship; a starter comes from this release, a folder or a GitHub repository pinned to a commit, the last two a person's alone; the fleet chat proposes and a person confirms.

**Fixture note.** Which starter is applied is sample data.
