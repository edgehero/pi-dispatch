A kept page open in the shell: the sealed frame and its strip, a button's ask with its own preview, pinning, the files kept with it, and every state around a kept page.

**Built by #1360, part of #1352**, at `/runs/kept`. As built, an ask's preview opens above the page and not under it, where a frame most of a screen tall would hide it.

**How a person uses it.**
- **The strip**: what the frame allows in one line, and how many messages it dropped.
- **The page** runs its own scripts, sealed; the console draws nothing inside it.
- **A button asks**: the console opens that action's own preview, naming the page that asked; Confirm is ready a second later, with the pointer off the page. Folded under it: what a button may send.
- **The side**: whose it is, its host, when it was updated, until when it is kept, Pin or Unpin, Download, and the files kept with it (a run's files, #920). Folded: how a page is drawn by the two settings, and what the frame allows and who sees what.
- **Around a kept page**: the unpin's preview, a viewer, scripts off, an image or another file, no longer kept, host not answering, a file a request named, not known, a message dropped.

**Panels.** `p-wkp-page`, `p-wkp-ask`, `p-wkp-side`, `p-wkp-states`.

**The server provides.** The kept file from its host through the sealed frame route, pins (8 at most), the closed message shapes, the action previews and their tickets, the audit.

**Why it works this way.** The page never confirms; a person does, in the console's own preview.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
