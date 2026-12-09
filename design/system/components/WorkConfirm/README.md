The preview-and-confirm bar every write goes through: what changes, what it holds, who may act, and every state from asking to done with Undo.

**Planned (#1352).** Not built. One of the eight largest carry-over items, drawn whole because the owner decided on 9 Dec that they get cards before the builds start. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback.

**How a person uses it.**
- **The bar**: what happens, what it holds (a slot, the dollars per window), Undo, the audit name, who may act; Confirm with its expiry.
- **A bulk preview**: one line per job, what is left out, the total held.
- **What it holds**, in each case: a cap, zero-rated, no cap, not known, a setting that does not parse.
- **Every state**: asking, no change, refused at the preview, expired, changed since, another sign-in, did not finish, partly done with Reload, done with Undo.
- **Who may act**: an agent alone, a person confirms, a person only.

**Panels.** `p-wcf-bar`, `p-wcf-bulk`, `p-wcf-holds`, `p-wcf-who`, `p-wcf-states`.

**The server provides.** Each action's preview, ticket and audit row (`actions.mjs`, `confirm-view.mjs`), the reserve, the action policy.

**Why it works this way.** It keeps ConfirmStates whole, in the shell. Every page's writes use it.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
