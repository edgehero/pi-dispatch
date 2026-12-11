How every page says it is live, behind or could not read: the top line's pill, a panel kept still, failed reads, a live transcript, stream limits and the person menu.

**Planned (#1352).** Not built. One of the eight largest carry-over items, drawn whole because the owner decided on 9 Dec that they get cards before the builds start. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback.

**How a person uses it.**
- **The pill**: Live, Reconnecting, Not live with Reload, Signed out; which pages are live and which are drawn once.
- **A panel in use is not swapped**: newer data waits.
- **A read that fails**: nothing to show, shown as last seen, at least; Pause everything still offered.
- **A transcript**: following, scrolled up, stale.
- **Limits**: live tabs per token and for the console; a session that ends.
- **The person menu**: role, theme, Sign out.

**Panels.** `p-wlv-pill`, `p-wlv-reads`, `p-wlv-transcript`, `p-wlv-still`, `p-wlv-limits`, `p-wlv-menu`.

**The server provides.** The live stream and its limits (`live.mjs`), each panel's last good read, the session.

**Why it works this way.** It keeps LiveStates whole, in the shell.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
