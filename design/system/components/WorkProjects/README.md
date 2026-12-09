Projects: each project as a card, how it is going, and what spans projects.

**Proposed (#1352).** Not built. It draws this page in the Work first shell, with what the open issues named below add to it.

**How a person uses it.**
- **Each project's card**: its repositories, its goal date and slack, its tasks by lane as one bar, what it merged in 30 days and what each merged change cost, this week's spend against its allocation, and its health and council in a line.
- **Across projects**: a change in two repositories shown as one piece of work (#1319), and the goal date projects share.
- **Views**: Cards, Timeline (the Gantt), Lists.

**Panels.** `p-wps-grid`, `p-wps-across`.

**The server provides.** Projects and their members; #1309's lane counts; #1308's merged counts and cost per merged change; the week's allocation (#1318); health targets (#1316); the council's mode (#1242).

**Why it works this way.** A person picks a project by how it is going, not by its settings.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
