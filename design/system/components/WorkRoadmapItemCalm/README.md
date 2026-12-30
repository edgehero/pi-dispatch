One item of a roadmap, calm: when does its turn come, and why is it there?

**Built (#1720), by the rules of #1675**, at `/projects/<id>/roadmap/<item>` (`admin/src/console/panels/roadmap-item.mjs`). It took the place of the card of #1363, whose anchors still open what took their part. Where the console differs: a chain shows up to three on each side and counts the rest; it says that a task can be started once it is in Now, not that it starts by itself, which only a roadmap whose real starts are on does. Start it came with #1724: it stands with what takes the task, or with why nothing does.

**How a person uses it.**
- **Start it (#1724)** stands beside Move and Pin here. Its preview names the automation and the most it may cost, and says when Now is full.
- **Where it stands** is drawn: a block for each item of a lane, and this one dark. Why it stands there is one line, with Move and Pin under it.
- **What it waits for, and what waits for it** is a chain of three.
- **What it may take**: from tasks like it, never a guess of a model.
- **A part of**: its parent with how many parts are done.
- **What happened**: each move with who made it.
- **The rest of it**: what is not on the roadmap yet, and the update that moved it.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wric-where`, `p-wric-chain`, `p-wric-cost`, `p-wric-parts`, `p-wric-way`, `p-wric-rest`, `p-wric-off`, `p-wric-read`, `p-wric-asis`.

**The server provides.** The roadmap with its log, the forge's last read with an item's parent, parts and links, what a task there took before, and what was spent on this one (#1363).

**Why it works this way.** It had six panels of the same weight, and the lane was one of four facts.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
