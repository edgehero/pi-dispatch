Tasks: one board of every task across the projects, in #1309's lanes, with one task open in the side panel.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **Views**: Board, List and Timeline (the roadmap's Gantt). Filters: project, and who works on it (pi or people).
- **Lanes**: In line, Working, Needs you, In review, Ready to merge, and Done folded. Each lane says in a line what it means.
- **A card** shows the project, the reference, the title, one sentence of what happens now, a step bar while pi works, its time in the lane and its spend. Needs you cards are the Needs you item (WorkNeedsYou) at lane size: the question, pi's suggestion, what it blocks and at most two choices. Ready to merge offers Merge: merging is a person's.
- **The panel** opens a task beside the board: what pi does now, its facts, the steps its skill declares in its SKILL.md (#1355) with the one pi is on, Message pi and Cancel, its story, and Under the hood (run, machine, model, session) folded.
- **New task** is at the head of the page and at the foot of In line.
- **Start now** on a dated task in line (#1336): it skips the date, not the limits.
- **A change in two repositories** is one card with its parts (#1319), merged together in order.
- **Status marks** (#1325) start every card: ? asks you, ! yours to decide, a triangle needs a fix, a check is ready.

**Panels.** `p-wb-board`, `p-wb-panel`.

**The server provides.** #1309's work records, one card each, and the titles from the roadmap's item read (operators only). The panel reads the latest run's progress and the item's story from its runs.

**Why it works this way.** The board says where each piece of work stands without a word of machinery. The panel keeps the details a click away instead of a page away.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
