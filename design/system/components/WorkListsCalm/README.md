Projects > Lists, calm: what comes first over several projects?

**Built (#1720), by the rules of #1675**, at `/projects/lists` (`admin/src/console/panels/lists.mjs`). It took the place of the card of #1363, whose anchors still open what took their part. Where the console differs: a task that a person moved stays where it is only when it is pinned, since pi-dispatch has no rule of 7 days; Undo stands with the newest change of a task that still stands where that change put it; a change says which lane a task left, and one that a pin held back is told as none.

**How a person uses it.**
- **The list** in four lanes, each task by its title with its project. The round button moves one, and dragging does the same.
- **What changed**, each with Undo.
- **Who may move its tasks**, how many may stand in Now, and which projects it spans.
- **The rest of it**: what is not on the list, and its file.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wlc-board`, `p-wlc-changed`, `p-wlc-who`, `p-wlc-rest`, `p-wlc-all`, `p-wlc-whoall`.

**The server provides.** The lists with their lanes, their log and their settings (#1346, #1363), and the titles pi-dispatch keeps, an operator's alone.

**Why it works this way.** It named tasks by number, so a person had to know what api#131 is.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
