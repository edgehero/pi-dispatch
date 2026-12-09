A kept page open in the shell: the sealed frame and its strip, a button's ask with its own preview, pinning, the files kept with it, and every state around a kept page.

**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed.

**How a person uses it.**
- **The strip**: what the frame allows in one line, and how many messages it dropped.
- **The page** runs its own scripts, sealed; the console draws nothing inside it.
- **A button asks**: the console opens that action's own preview, naming the page that asked; Confirm is ready a second later, with the pointer off the page.
- **The side**: whose it is, its host, when it was updated, Pin or Unpin to Home, Download, and the files kept with it (a run's files, #920).
- **Around a kept page**: pin, viewer, scripts off, no longer kept, host not answering, a message dropped.

**Panels.** `p-wkp-page`, `p-wkp-ask`, `p-wkp-side`, `p-wkp-states`.

**The server provides.** The kept file from its host through the sealed frame route, pins (8 at most), the closed message shapes, the action previews and their tickets, the audit.

**Why it works this way.** It keeps ArtifactPage, ArtifactStates and ArtifactButtonPreview whole: the page never confirms; a person does, in the console's own preview.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
