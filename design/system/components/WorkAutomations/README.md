Automations: what makes pi start on its own, each as one sentence, grouped by what starts it, with templates to add one.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **Your automations**, grouped: when something happens on the forge, on a schedule, always on, and learning (in shadow they record what they would start; a workflow dispatcher runs each step as a job).
- Each row says **when** and **what pi does** in one sentence, how many tasks it started this week and what they cost, and a switch.
- **What waits on you** (#1462): a row with something waiting says how many, "1 needs you", and opens that automation's Needs you. The list counts; it never draws the items, which Home and each automation's page draw.
- **Or say it**: describe one to the assistant.
- **Start from a template**: the starters, each with what it costs. An applied starter that this release changes says so, with See the change and Upgrade (#1324).
- **Always on** rows can be messaged from their page (#1266).

**Panels.** `p-wau-list`, `p-wau-ask`, `p-wau-templates`.

**The server provides.** Every trigger, watch rule, dispatcher, resident, roadmap drive and council (Automation's All today), with each one's starts and spend this week, and how many requests wait on each; the starters.

**Why it works this way.** Triggers, residents, watch rules and dispatchers are kinds of the same thing to a person: a reason pi starts. Their own pages keep their exact words.

**Added for #1462.** A count of what waits on each automation, as the owner asked on 14 Dec.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
