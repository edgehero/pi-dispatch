Settings > General as editors: every setting with its source and Change, a change with its diff, pause windows and scoped limits as rows, and Undo.

**Planned (#1352).** Not built. One of the eight largest carry-over items, drawn whole because the owner decided on 9 Dec that they get cards before the builds start. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback.

**How a person uses it.**
- **Every setting**: its value and where it comes from; Change or Set. maxTurns takes No limit too, once #1456 lands; always-on automations, reviews and follow-ups then use 30 turns, and the page says so.
- **A change**: now and new, what it applies to, the diff, Confirm; a key outside the list is refused by name.
- **Pause windows** and **scoped limits**: Add, Change, Delete.
- **Not set**, and where settings live.
- **After a change**: the audit row and Undo.

**Panels.** `p-wse2-settings`, `p-wse2-windows`, `p-wse2-limits`, `p-wse2-change`, `p-wse2-done`, `p-wse2-unset`.

**The server provides.** The settings overlay, pause windows and scoped limits (`config.mjs`), the closed key list, the audit.

**Why it works this way.** It keeps ConfigScreen whole as Settings' editors.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
