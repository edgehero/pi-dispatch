The one shell every page uses, and the parts pages are built from: the sidebar, status marks, lanes, a task card, actions, facts, steps and folds, and the rules for building a page.

**Planned (#1352).** Not built. Decided by the owner on 9 Dec: one layout, so this page replaces the old one where it stands.

**How a person uses it.**
- **The sidebar**: New task, Home, Tasks, Projects, Automations, then System (Runs, Fleet, Spend, Settings) with one health dot, Ask pi and the person. No pill bar, no section tabs as navigation, no Simple or Full switch.
- **Status marks** (#1325), **lanes** (#1309) and **a task card**, as every page draws them.
- **Actions**: one primary a page; every write shows its preview first.
- **Rules for building a page**: the card is the contract; only bundle.css and this kit; light and dark; done means it looks like its card.

**Panels.** `p-wsh-sidebar`, `p-wsh-marks`, `p-wsh-lanes`, `p-wsh-task`, `p-wsh-actions`, `p-wsh-facts`, `p-wsh-rules`.

**The server provides.** Nothing of its own: each part draws what its page reads.

**Why it works this way.** One shell and one kit keep forty pages alike, and let a builder check a page against its card part by part. It replaces the Components group's Shell card and the pill bar #1257 drew.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
