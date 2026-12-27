Projects: each project as a card, how it is going, and what spans projects.

**Built by #1363, part of #1352.** A change in two repositories is a line under Across projects with how many of its parts are ready (#1319).

**How a person uses it.**
- **Each project's card**: the mark of what waits for a person there; its repositories; its goal, day and slack; its tasks by lane as one bar, with what waits for a person and the jobs in line that are no task on its board counted under it; what it merged in 30 days and what each merged change cost (#1308); what its runs on every machine paid in the split's window against its share (#1318), and what is held apart; its health targets (#1316), its council's mode (#1242), and how its roadmap is kept with how many of its items are blocked. Its name opens the project.
- **What works in each** (#1668): a mark for each part by its state, how many of them work, and what moved last. One that broke comes first. A project without parts offers to name them.
- **What its council looks at first** is counted apart from what waits for a person, on the card and across projects, as on the project's own page.
- **Across projects**: how many requests wait for a person, the number the sidebar and Needs you say (questions, approvals, To dos, roadmaps, failed jobs and what else is to fix), what it is made of, how many of them each project has and how many roadmap items they hold up; each goal with a day and its slack; and what belongs to no project, with why.
- **The cards and this number**: what the cards say and what belongs to no project add up to it. A card counts its tasks, so a task with two requests is one there, which is then said.
- **New project**: its id, a name and its members, with a preview under the form before anything is written. The button above opens the form.
- **Views**: Cards, Timeline (the Gantt), Lists.
- **A viewer** reads the same cards without a goal's name and without the form.
- **Not known** is said where it is: one read that failed leaves its own line without a number, and the other lines stand. An amount that may be short says *at least*, and one of which nothing was counted is not known, never $0.00. No project yet is one sentence with the form beside it.

**Panels.** `p-wps-grid`, `p-wps-across`, `p-wps-new`.

**The server provides.** Projects and their members; #1309's lane counts; #1308's merged counts and cost per merged change; the week's allocation (#1318); health targets (#1316); the council's mode (#1242); each roadmap in force.

**Why it works this way.** A person picks a project by how it is going, not by its settings.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
