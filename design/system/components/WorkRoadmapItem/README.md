One roadmap item: its lane and why, Move and Pin, its parent and parts, what it waits on and holds up, what it may cost, its history, and work not on the roadmap.

**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed.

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
