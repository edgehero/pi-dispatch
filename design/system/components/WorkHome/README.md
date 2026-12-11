Home: what needs you, what pi is doing, what comes next, and one line of health. It replaces the Overview's ten panels.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **The greeting** says the state in one sentence: 3 tasks moving, 4 need you, the first blocks the launch.
- **What should pi do next?** Write a task in a sentence and press Draft the task. pi drafts the issue in the New task dialog (WorkNewTask). The chips start from a common kind of task.
- **Where the work is**: the six lanes as one strip, joined left to right, each with its count, a line on it and up to three references (#1309). Needs you is shaded: it is the one a person moves. Each opens the board filtered to it. Under it, one line of health: the problem, if any, how busy the machines are and today's spend.
- **Needs you**, most urgent first: Blocking, then High, then the oldest. Each item is the Needs you item (WorkNeedsYou): what pi asks, quoted, and who asked; why it is yours; pi's suggestion and why; what it blocks; its spend; how long it has waited; the choices, each opening a preview. A setup problem shows here too when it stops a task, with its fix as the action. The card has one solid button: the first item's suggested answer. All on Tasks opens the Needs you view.
- **pi is working on**: each task's sentence, its step, its time and its spend against its limit.
- **pi suggests**: up to 3 changes that would save work, each with the numbers behind it and where it comes from: a drafted answer to what runs keep asking (#1314), an automation in shadow that would have started what you started by hand (#1268), a cheaper model for the same result (#1313). Each opens a preview; Not now hides it for 7 days.
- **Pinned**: kept pages and files a person, an agent or an always-on automation pinned, 8 at most; Open goes to the page (WorkKeptPage).
- **What pi did**: today's latest activity in sentences, live.
- **Last 7 days**: pull requests merged by day, with what each day cost under it, the same days Spend draws.
- **Coming up**: what is in line and what is next on the roadmaps, and the next goal date.
- **Shown less until needed** (#1325): one status mark per row, times as "8m ago", Needs you's definition behind its ?.

**Panels.** `p-wh-flow`, `p-wh-new`, `p-wh-you`, `p-wh-work`, `p-wh-suggest`, `p-wh-pins`, `p-wh-activity`, `p-wh-week`, `p-wh-next`.

**The server provides.** #1309's work records and lane counts; each request's fields (#1238); the roadmap's Now and Next; the lifecycle feed for activity, written as sentences; the health summary Fleet already reads; Zero touch's drafts, learning automations' records and the model comparison for suggestions; merged changes and spend by day.

**Why it works this way.**
- A person opens Home to know what the system is doing and if they are needed. The strip answers the first at a glance, as a dashboard's KPI row does; Needs you and pi suggests answer the second.
- The composer makes the first action obvious. The forge label still works for people who live on the forge.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
