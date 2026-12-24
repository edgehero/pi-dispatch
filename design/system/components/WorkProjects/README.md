Projects: each project as a card, how it is going, and what spans projects.

**Built by #1363, part of #1352.** One change in two repositories waits for #1319: the page draws a tile that names the issue.

**How a person uses it.**
- **Each project's card**: the mark of what waits for a person there; its repositories; its goal, day and slack; its tasks by lane as one bar; what it merged in 30 days and what each merged change cost (#1308); what it paid in the split's window against its share (#1318); its health targets (#1316), its council's mode (#1242), and how its roadmap is kept with how many of its items are blocked. Its name opens the project.
- **Across projects**: how many requests wait for a person and how many roadmap items they hold up, each goal with a day and its slack, and the work that belongs to no project.
- **New project**: its id, a name and its members, with a preview before anything is written. The button above opens the form.
- **Views**: Cards, Timeline (the Gantt), Lists.
- **A viewer** reads the same cards without a goal's name and without the form.
- **Not known** is said where it is: one read that failed leaves its own line without a number, and the other lines stand. No project yet is one sentence with the form beside it.

**Panels.** `p-wps-grid`, `p-wps-across`, `p-wps-new`.

**The server provides.** Projects and their members; #1309's lane counts; #1308's merged counts and cost per merged change; the week's allocation (#1318); health targets (#1316); the council's mode (#1242); each roadmap in force.

**Why it works this way.** A person picks a project by how it is going, not by its settings.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
