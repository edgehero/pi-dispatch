An automation's History tab: the last 24 hours and its last runs, the jobs in line, how to start it, one line that says whether a machine differs in what its jobs get, and Delete. The same tab for a schedule has its hours and Fire now.

**Built (#1359)**, at `/automation/triggers/<row>/history`, light and dark, Fire now on another machine's schedule with it, and a deleted automation's lines pasted back on New automation. The form that changes what its jobs get is the Edit tab's Its jobs get, WorkAutomationEdit's.

**How a person uses it.**
The card draws the page first. Under a dashed line come its other tabs, each with its address, and then the card's own explanation: a part opened, a state, another automation, the page as another role reads it. Those are marked *For whoever builds it, not on the page*, and no page draws them together.

The address is `/automation/triggers/<row>/history`.

- **The last 24 hours and its last runs**: the day in numbers, then the runs that started in it, newest first, each with its task, how it stands, when it started and what it paid or which plan carried it. The numbers are the sum of the rows.
- **In line**: what waits and why, the same jobs the Tasks tab draws there. **Start it on an issue**: a label automation starts when its label is added; New task makes one.
- **What its jobs get, on each machine**: one line, *mini2 differs* and how, that opens the table. A row a kind (pi and the image, the model, the skill, extensions, MCP servers, tools, secrets, its sandbox): what the file says, each machine's own answer with its mark (the same, only here, or unknown), and in the last column what its newest run that kept a record had, the run named once in the column's head. Only machines that run its venue have a column. Under it: Change it, Ask each machine again, and Prepare a sandbox as this automation, which opens Sandboxes with it chosen. A machine that would refuse its jobs is said in the line, before the fold.
- **Delete**: at the foot of this tab for every kind of automation, an always-on one too. No Undo. Its preview names the task in line it cancels, what finishes, the rows that move, and holds every line it deletes, to copy back; New automation takes them as JSON.
- **The History tab of a schedule** (`p-wah-schedule`, `p-wah-fire-now`): its pattern, the machine that serves it, its next three fires, its health and stalls; Fire now with Run after, whose preview (`p-wah-fire-confirm`) says what it holds. They stand where Start it on an issue does; everything else is the same.
- **In its other states**: the rows of What its jobs get in 11 states; a machine that would refuse (`p-wah-gets-refused`); the three words a job in line is refused with after a change, `trigger-skew`, `wait-skew` and `model-selection-policy-changed`; a schedule that is overdue or never fires again; one another machine serves, whose Fire now is a request with each state from sent to refused; a spent one-shot with Arm again, and a command with its active run and the one that waits; an automation with a merge grant, with one line a class and the way to its Merging tab (`p-wah-merge`, #1315).

**Panels.** `p-wah-day`, `p-wah-runs`, `p-wah-line`, `p-wah-fire`, `p-wah-gets`, `p-wah-delete`, `p-wah-schedule`, `p-wah-fire-now`, `p-wah-gets-states`, `p-wah-gets-refused`, `p-wah-before`, `p-wah-merge`, `p-wah-delete-confirm`, `p-wah-back`, `p-wah-fire-confirm`, `p-wah-health`, `p-wah-elsewhere`, `p-wah-other`, `p-wah-viewer`, `p-wah-agent`, `p-wah-states`.

**The server provides.** The runs matched to the automation and their spend, the queue, each machine's last doctor run (its loads, its skills, its servers), what its venue serves (a live transcript, messages, recovery, a shell), the loaded record of the newest run, the pickup gates read over the jobs in line, the scheduler and which machine serves the folder, the requests a worker takes, the merge gate's record of each class.

**Why it works this way.** What happened and what a job would get answer one question, "why did it do that?", so they share a tab. The second is one line until a person asks it. Delete sits at the foot because it is the last thing a person does here, and its lines are the only way back.

**Who sees what.** A viewer reads runs, outcomes, costs and each row of What its jobs get with its names, with no reason code, title or button; secrets are a count. An agent token reads ids, counts and a merge grant's mode. It may fire a schedule now within what a person gave it, and cancel a job; a later date and Arm again are a person's. It cannot set a grant, and ten fields are out of every dispatch tool's reach: `run.maxCostUsd`, `run.maxSubscriptionUsd`, `run.models`, `run.fallbackModels`, `run.modelSelection`, `run.mcp`, `run.excludeTools`, `run.packages`, `run.excludeExtensions` and `run.excludeExtensionTools`.

**Added on 15 Dec**, from the carry-over list: what its jobs get, the rest, with each machine's sandbox and Prepare a sandbox; refusal kinds before a change; agent tokens; Fire now and Run after on a schedule, also on another machine's.

**Where a newer decision changed the old words.** This README said Delete had an Undo while the card said it had none. Decided on 15 Dec: none, and the preview holds the lines to copy back. Fire now stood on a label automation's page with a schedule's example beside it; it belongs to a schedule. Merging in short stood here too; it is on the Overview, with a tab of its own. The runs now agree with the story the other Work cards draw.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
