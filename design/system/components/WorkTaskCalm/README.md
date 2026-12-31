A task, calm: what it asks you, in full, and everything that happened until now.

**Built (#1706), by the rules of #1675**, at `/tasks/<item>`, **with Start it, Tell me when it is done and the next request after Send (#1724)**, and with what a task says that waits for its plan, a sign-in or its machine (#1734), and says it in its own line of steps (#1792), but for this. **Planned (#1699)**: the time it takes from here. It took the place of WorkTask. As built, How should this end? and a protected change stand in the place of the request, each with its own buttons, and the answer rule has its own page at `/parked/rules`.

**How a person uses it.**
- **Before, and after (#1724)**: a message names the project and how many goals it holds up, and opens this request itself. After Send the page says what happens now, offers Tell me when it is done for this one task, and shows the next request. Done names its goal and how many tasks that still needs. A task that is planned has Start it, behind a preview with its automation and the most it may cost.
- **Message pi** and **Stop this task** stand beside the title. Stop asks what should stop: the question, the attempt that runs, or the task. **Keep this answer** makes it a standing answer, so pi does not ask it again.
- **The title is the question**, once. Its project and its goal stand under it.
- **The request in full** leads, as Tasks has it: what it is about, the pictures, what pi found, the choices, the reasons, the votes, and the tasks and goals it holds up with their slack. Nothing of it is folded. Send opens the preview it has today.
- **When is it done?** has the five steps (#1568): Build, Test, Review, You, Merge, and On main in a project that tests main after a merge (#1581). Under them **Done means**: each line that has to be true, with a mark once it is and what proved it. Beside them the time it takes from here (#1699), measured from the last 20 tasks like it, the rounds of three, the cost against its limit, and how long pi keeps its place (#1567).
- **As it goes on** the same part says: done in about 2 hours, later than usual, ready now, or merged and not done yet. Once the task is done its page opens with the day and the time, and each line with its proof.
- **After three rounds** it asks once how the task should end: one last round, smaller, merge it now, or a finish line in your own words. Then it merges or closes.
- **What is settled** has the answers of this task. No run and no review asks one again, unless it names what changed.
- **What happened** is the story: a line for each thing that happened, with its time, who did it and what came of it in one sentence. It begins with who opened the task and who replied. A plan of pi's is not in it, since no run reports one, and what pi read stands beside it, since nothing says when. While pi is at work its own steps are the last lines, and they grow.
- **So far** beside it: how long pi worked, how long it waited for you, and what pi read, with what it found there. Transcript opens the run.
- **The rest of it** is a line each: its automation, its runs, everything that happened, what was checked, its cost with the model and the machine, the answers pi may draft (`/parked/rules`), answering from your own pi, and passing it to someone. Everything that happened has each event with its source, for who looks for a fault.
- **When it waits for something that is not you (#1734)** **When is it done?** leads, its first step waits, and under it stand one headline and one sentence: for a plan, when it goes on by itself; for a sign-in, with the button for it; for its machine, from when it goes on. No other part is added and none says it again. That waiting costs nothing, and that the task ends after 7 days, stand behind the ?. Another model and another machine each open a preview: for this task alone, the most it may cost, and that a new start drops what was kept.
- **When you have to do something (#1743)** each step can be done from where it stands: where it is, the whole command with Copy or the button that opens the page, and what you see then (WorkTodo). Once all are ticked Done is picked. pi looks if it is there, says so, and goes on.
- **Its other states** stand under the page on this card: a change to a protected file (#1571), a fault it waits for (#1580), an automation that went (#1542), at work, an approval, something to do, a draft of pi's, how it ends, with the council, failed, waits for a merge, done.

**Panels.** `p-wkc-ask`, `p-wkc-done`, `p-wkc-way`, `p-wkc-pics`, `p-wkc-rest`, `p-wkc-goes`, `p-wkc-end`, `p-wkc-settled`, `p-wkc-how`, `p-wkc-stop`, `p-wkc-after`, `p-wkc-change`, `p-wkc-states`.

**The server provides.** What a task's page has today, with its goal and what the goal helps (#1674). The story is the task's own events, each in a sentence. The steps, Done means, the rounds and the settled answers are kept with the task's record today. New is the time from here (#1699).

**Why it works this way.** About 200 words stood before the first choice, and the question came back in most of them. A person needs what it is about, the choices, what waits, why pi suggests one, and what people said. Each stands here once, in full sentences. The first calm drawing folded the pictures and kept the story behind a line. The owner missed both: on the page of one task there is room for them.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
