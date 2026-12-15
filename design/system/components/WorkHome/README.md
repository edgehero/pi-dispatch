Home: what needs you, what pi is doing, what comes next, and one line of health. It replaces the Overview's ten panels.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **The greeting** says the state in one sentence: 3 tasks moving, 10 things need you, the first blocks the launch.
- **What should pi do next?** Write a task in a sentence and press Write the task. New task opens with it (WorkNewTask), where a person writes the rest or lets pi draft it. The chips start from a common kind of task.
- **Where the work is**: the six lanes as one strip, joined left to right, each with its count, a line on it and up to three references (#1309). Needs you is shaded: it is the one a person moves. Each opens the board filtered to it. Under it, one line of health: the problem, if any, how busy the machines are and today's spend.
- **What ran, and what is next** (#1476): the run timeline, compact, under the strip. One row per project; left of now each run as a bar (completed, running, waiting for you, failed, refused), right of now what is in line, dashed, with what it waits on. 1h, 3h and 24h in its head; Timeline opens the full page at the same window. A bar opens its run; hover or focus says what it was. On a narrow screen it scrolls sideways and opens at now.
- **Needs you**, most urgent first: Blocking, then High, then the oldest. Each item is the Needs you item (WorkNeedsYou): what pi asks, quoted, and who asked; why it is yours; pi's suggestion and why; what it blocks; its spend; how long it has waited; the choices, each opening a preview. A setup problem shows here too when it stops a task, with its fix as the action; so do a failed job (Retry, with what it holds), an always-on automation in a crash loop (Resume) or asking a question (Answer), and a wait only a person can clear (sign in again, used up, a wait check unread, each with the jobs that wait), and a project's roadmap that asks for a move or has a proposal to apply (Decide, #1254). What is listed is counted: the greeting, this card and the sidebar's badge say one number. The 5 most urgent show, and the card says 5 of 10; All on Tasks opens the rest. The card has one solid button: the first item's suggested answer. All on Tasks opens the Needs you view.
- **pi is working on**: each task's sentence, its step, its time, and where its model was drawn: the plan it runs on, or its dollar limit on OpenRouter. What it used is shown once the run ends, in that unit.
- **pi suggests**: up to 3 changes that would save work, each with the numbers behind it and where it comes from: a drafted answer to what runs keep asking (#1314), an automation in shadow that would have started what you started by hand (#1268), a cheaper model for the same result (#1313). Each opens a preview; Not now hides it for 7 days.
- **Pinned**: kept pages and files a person, an agent or an always-on automation pinned, 8 at most. A page or text shows in a 150 px sealed frame, an image small, any other file as a download; a resident's page follows its latest copy; a pin whose file is gone says No longer kept. Open goes to the page (WorkKeptPage); Unpin is an operator's, with its preview.
- **What pi did**: today's latest activity in sentences, live, always-on automations' among it. Under it, **Always on**: each automation that runs all the time with its state, its questions, one line and its machine; waiting first, then problems, then by name; 6 at most, then +N in Residents; not drawn when none is declared, Not known when Valkey does not answer. Then the agent writes today on this console's host, from its local audit, with that host's agent audit history; one that could not be verified says so, which is not a zero.
- **Last 7 days**: pull requests merged by day, with what each day paid under it, the same days Spend draws; Today shows what was paid by UTC hour against its cap. Runs on plans bill nothing, so they are not in these dollars: each plan's use is on Spend, in its own unit. By project, window and machine on the Timeline.
- **Coming up**: what is in line and what is next on the roadmaps, each project's Now with its state and its roadmap, the next goal date, and the timeline.
- **Shown less until needed** (#1325): one status mark per row, times as "8m ago", Needs you's definition behind its ?.

**What a viewer sees.** References, counts and states, panel by panel (`p-wh-viewer`): each Needs you item's kind, project, reference, priority, wait and how the council decided; each task's reference, step, time and limit; each pin with its frame or image and Open; Always on with each state and count; roadmap references and their states. Titles, a request's or a page's words, the goal, agent writes, the composer, pi suggests and every write are an operator's.

**Before its sources land.** Every panel is drawn. One whose source is not built yet keeps its title and shows one tile naming the issue that fills it, with no button: pi suggests waits for #1314, #1268 and #1313, the merged bars for #1308 (the spend by day shows now), the Kept pages link for #1271 and the goal date for #1310 (`p-wh-waiting`, `p-wh-states`).

**All clear.** The headline says what still waits ("All clear. 4 jobs running, nothing needs you; 8 wait on a time or a check, the longest 8h 24m."), Needs you says No questions, failures or refusals in the last 24 hours, and every panel keeps its place (`p-wh-clear`).

**Panels.** `p-wh-flow`, `p-wh-runs`, `p-wh-new`, `p-wh-you`, `p-wh-work`, `p-wh-suggest`, `p-wh-pins`, `p-wh-activity`, `p-wh-week`, `p-wh-next`, `p-wh-viewer`, `p-wh-clear`, `p-wh-waiting`, `p-wh-states`.

**The server provides.** #1309's work records and lane counts; each request's fields (#1238); the roadmap's Now and Next; the lifecycle feed for activity, written as sentences; the health summary Fleet already reads; Zero touch's drafts, learning automations' records and the model comparison for suggestions; merged changes and spend by day.

**Why it works this way.**
- A person opens Home to know what the system is doing and if they are needed. The strip answers the first at a glance, as a dashboard's KPI row does; Needs you and pi suggests answer the second.
- The composer makes the first action obvious. The forge label still works for people who live on the forge.
- The timeline shows when and where work happened, side by side per project, and where nothing did; the lists say what. The old Overview drew it, and Home brings it back.

**Added for #1476.** What ran, and what is next, as the owner asked on 15 Dec. It waits for #1476: the console draws the chart on the Timeline page only.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
