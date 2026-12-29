A project's main, calm: does it work, what broke it, and what waits?

**Built (#1719), by the rules of #1675**, at `/projects/<id>/main`, behind one line on the project's Overview (`admin/src/console/panels/project-main.mjs`). It took the place of the card of #1581. Where the console differs: pi-dispatch asks and not a flow, since it is its own question; the request has no picture, since a test of main keeps none; the table says what each round's pull request came to, and a round of an older worker has no row; a project with several repositories has a line for each, with one of them open; its automation's own page keeps the same facts.

**How a person uses it.**
- **A page of its own**, behind the line about main on the project's Overview. That line stays one line there.
- **The request** leads, and only after three rounds. It has a picture of the fault, what each round showed, and what waits for your answer. While pi still fixes it, nothing here is purple.
- **What was merged today** is a line in time: green works, red broke it, grey needs no test, a ring waits. A dashed line starts where main fails.
- **How pi checks main**, and **While main fails**: the settings of the automation that does it, with its three switches.
- **The rest of it**: two ways to prove it, what waits and what does not, the sixth step on a task, and the fix.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wamc-ask`, `p-wamc-merged`, `p-wamc-how`, `p-wamc-while`, `p-wamc-rest`, `p-wamc-works`, `p-wamc-fixing`, `p-wamc-task`, `p-wamc-set`, `p-wamc-prove`, `p-wamc-rules`, `p-wamc-states`.

**The server provides.** The merges into the default branch with the commit each was tested at, what failed, the task that fixes it and the merges that wait (#1581), and what each round of the fix came to (#1719).

**Why it works this way.** It was two panels on two pages, and its question had words but no picture and no story.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
