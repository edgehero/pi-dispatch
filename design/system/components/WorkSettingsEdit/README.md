Settings > General as editors: every setting with its source and Change, a change with its diff, pause windows and scoped limits as rows, and Undo.

**Built by #1362**, part of #1352: `/settings`, a change opening beside the list as `?change=<key>`, a window as `?window=<n>` and a limit as `?limit=<n>`. As built, the diff is in the preview, before Confirm, and the .env file stands whole below the settings.

**How a person uses it.**
- **Every setting**: its value and where it comes from; Change or Set. maxTurns takes No limit too; always-on automations, reviews and follow-ups then use 30 turns, and the page says so.
- **A change**: now and new, what it applies to, the diff, Confirm; a key outside the list is refused by name.
- **Pause windows** and **scoped limits**: Add, Change, Delete.
- **Not set**, and where settings live.
- **After a change**: the audit row and Undo.

**Panels.** `p-wse2-settings`, `p-wse2-windows`, `p-wse2-limits`, `p-wse2-change`, `p-wse2-done`, `p-wse2-unset`.

**The server provides.** The settings overlay, pause windows and scoped limits (`config.mjs`), the closed key list, the audit.

**Why it works this way.** It keeps ConfigScreen whole as Settings' editors.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
