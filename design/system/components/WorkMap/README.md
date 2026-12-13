The redesign on one page: why Home overwhelms, the loop a task follows, the six lanes, where every page goes, and fewer words.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **The loop.** Four ways in (New task, Ask pi, a forge label, an automation), then the six lanes in order.
- **Every state, in six lanes.** Each state the worker knows today, and the lane it shows in.
- **One status mark per row** (#1325): asks you, yours to decide, needs a fix, ready, or none.
- **What people said.** Five reasons Home overwhelms, counted on the old overview.
- **Six rules** the other Work first cards follow.
- **Where every page goes.** The sidebar, and today's sections beside their new place. Then every page in the console's address table, by its title: its address, which it keeps, the addresses it answered on before #1259, each a 308 to it with its query kept, where it lives in the one layout, and the card that draws it. An address no page answers on yet (a task's board and page, a project's skills and council) is marked with the issue that builds it. One layout: each page is replaced where it stands, with no old view and no Simple or Full switch.
- **Fewer words.** Every word of the old glossary, grouped as a person meets them: what it means, the word the first layer shows instead, and where the exact word stays. Planned marks the issue that builds a first-layer word.

**Panels.** `p-wm-loop`, `p-wm-lanes`, `p-wm-marks`, `p-wm-why`, `p-wm-rules`, `p-wm-nav`, `p-wm-words`.

**The server provides.** Nothing of its own: the page table is the console's address table (`admin/src/console/addresses.mjs`), held to it both ways by `admin/test/console-addresses.test.mjs`.

**Why it works this way.** Project tools are calm because they have one object, a board, one button and a details panel. pi-dispatch has the facts for all four. It shows them as machinery first. Work first shows the work first and keeps every fact one click away.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
