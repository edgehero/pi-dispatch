An update of a roadmap, calm: what did it change, and what does it ask?

**Built (#1720), by the rules of #1675**, at `/projects/<id>/roadmap/update` (`admin/src/console/panels/roadmap-update.mjs`). It took the place of the card of #1363, whose anchors still open what took their part. Where the console differs: a request has its two answers, Apply and Keep as is, in the place of Decide, and up to two stand open; a refused update shows the check that stopped it.

**How a person uses it.**
- **Needs you** leads: a move into Now, in the words of the same request on Tasks.
- **What it changed**: each task with the lane it left, the lane it came to, and why. What was not done is struck through, with the reason.
- **Checked before it moved anything**: three rules that pi-dispatch holds, not a model.
- **What it read**, and in the rest of it what it may change alone.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wruc-you`, `p-wruc-did`, `p-wruc-ck`, `p-wruc-read`, `p-wruc-rest`, `p-wruc-states`.

**The server provides.** The newest update from the roadmap's store: its outcome, each change, the requests that wait, the facts it was judged against and its run record. No older update is kept (#1363).

**Why it works this way.** The one change that waited for a person was the third row of a table.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
