An always-on automation's own page: its status line, the page it writes with questions waiting on you, the pages it keeps, what it did, what it gets and its spend.

**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed.

**How a person uses it.**
- **Status line**: live or not, its beat, restarts, today's money, its segment; one more sentence when its state holds it (a crash loop, a refusal, a pause).
- **Its page**: drawn from the file it writes: its summary, numbers and Waiting on you, one form per answer; an answer goes to its read-only inbox.
- **Pages it keeps**, **What it did**, **What it gets**, **Spend** in segments.
- **Pause** needs no Confirm; **Resume** does.

**Panels.** `p-wrs2-page`, `p-wrs2-pages`, `p-wrs2-feed`, `p-wrs2-gets`, `p-wrs2-spend`.

**The server provides.** The resident's state and beat, its page.json and pages (#1162, #1164), its questions and inbox (#1166), segments and spend, its entry.

**Why it works this way.** It keeps ResidentPage and ResidentDetail whole, as an automation of the kind Always on.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
