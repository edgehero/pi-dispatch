Home: what needs you, what pi is doing, what comes next, and one line of health. It replaces the Overview's ten panels.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **The greeting** says the state in one sentence: 3 tasks moving, 4 need you, the first blocks the launch.
- **What should pi do next?** Write a task in a sentence and press Draft the task. pi drafts the issue in the New task dialog (WorkNewTask). The chips start from a common kind of task.
- **Four numbers**: Needs you, Working, In review (with Ready to merge), Done today. Each opens the board filtered to it.
- **Needs you**, most urgent first. Each row says what pi asks, what it suggests and what the task blocks, with the answer buttons. A setup problem shows here too when it stops a task, with the one way to fix it.
- **pi is working on**: each task's sentence, its step, its time and its spend against its limit.
- **What pi did**: today's activity in sentences, live.
- **Coming up**: what is in line and what is next on the roadmaps, and the next goal date.
- **System**: one line of health, today's spend, and how busy the machines are. Open System for the rest.
- **Shown less until needed** (#1325): one status mark per row, times as "8m ago", Needs you's definition behind its ?, and a Simple or Full view in the sidebar.

**Panels.** `p-wh-new`, `p-wh-counts`, `p-wh-you`, `p-wh-work`, `p-wh-activity`, `p-wh-next`, `p-wh-system`.

**The server provides.** #1309's work records and lane counts; each request's fields (#1238); the roadmap's Now and Next; the lifecycle feed for activity, written as sentences; the health summary Fleet already reads.

**Why it works this way.**
- A person opens Home to know if they are needed. Needs you comes first, then what pi does, and machinery only as one line.
- The composer makes the first action obvious. The forge label still works for people who live on the forge.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
