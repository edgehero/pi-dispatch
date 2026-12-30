A view that a project made, calm: what does it show, and which others are there?

**Built (#1720), by the rules of #1675**, at `/projects/<id>/views` (`admin/src/console/panels/project-views.mjs`). It took the place of the card of #1328 and #1329, whose anchors still open what took their part. Where the console differs: a table keeps the columns and the headings its maker chose, and shows its first rows with All of this view behind them; an always-on automation's page is one of the views, so it has no line of its own.

**How a person uses it.**
- **The view** itself leads, each task by its title. What it shows is one line, and Change opens its fields.
- **Views of api**: each with a small drawing of its shape and who made it.
- **pi proposes 3 views**: they show nothing until a person takes one. Look at it draws it first.
- **The rest of it**: open the project with it, the views from the repository, a page an automation writes, and Delete.
- How full a view is, is for the person who made it. The bounds count for this sample.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wvc-view`, `p-wvc-all`, `p-wvc-new`, `p-wvc-rest`, `p-wvc-form`, `p-wvc-shape`, `p-wvc-prop`, `p-wvc-adopt`, `p-wvc-custom`, `p-wvc-matrix`, `p-wvc-time`, `p-wvc-board`, `p-wvc-counts`, `p-wvc-desk`, `p-wvc-list`, `p-wvc-repo`, `p-wvc-states`.

**The server provides.** The project's views, its proposals and the repository's files, and the records a view draws (#1328, #1329).

**Why it works this way.** Its page had the view, its fields, the form for a new one and the proposals open at once.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
