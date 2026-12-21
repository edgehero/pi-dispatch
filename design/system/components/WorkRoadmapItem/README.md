One roadmap item: its lane and why, Move and Pin, its parent and parts, what it waits on and holds up, what it may cost, its history, and work not on the roadmap.

**Built (#1363).** One item's page at `/projects/<id>/roadmap/<item>`, the item's reference one segment of the address, in these panels and this order; each item on the Roadmap tab's lanes and in its timeline's table links to it. As built it draws otherwise: Move is the tab's Move menu, folded under Pin here, and a move, a pin or an add is previewed and confirmed in the slot with its Undo, where the board's moves apply at once; On the roadmap says who put the item in its lane from the roadmap's log, what holds it and when it starts, and a request on it that waits with what the project's council made of it; its parent and parts and its links name where each item stands and the project that holds it, with what each forge gives; What it may cost adds what was spent on the item so far; its history is the log's newest 50 rows, a pin being in the audit file alone; and Not on the roadmap says when each item last changed under it (the read keeps no day it was opened), Add to a lane opening that item's own page, with Add by reference and Make a new item folded under it and what was asked of the host that keeps the roadmap.

**How a person uses it.**
- **On the roadmap**: lane, the reason and who gave it, pinned or not; Move, Pin.
- **Its parent and parts** (#1301, #1274), as each forge gives them.
- **What it waits on, and what waits on it**, as the Timeline draws them.
- **What it may cost**: measured from closed items.
- **Its history**: each move, by whom, and refusals.
- **Not on the roadmap**: Add to a lane, Add by reference, Make a new item.

**Panels.** `p-wri-item`, `p-wri-parts`, `p-wri-deps`, `p-wri-cost`, `p-wri-history`, `p-wri-off`.

**The server provides.** The roadmap state and its moves (#1254), the forge's parent and sub-issue reads, work records (#1309), item cost (#1318).

**Why it works this way.** It keeps RoadmapPage's item, pins and Not on the roadmap whole.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
