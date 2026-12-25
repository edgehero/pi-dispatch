An attempt while it runs, and the same page in every state it can be in before it has ended.

**Built (#1360), part of #1352**, at a run's one address (`/run?id=`, and `/run/<repository>/<number>` for the newest). When it ends the page becomes WorkRun's, open in front of you.

**How a person uses it.**
- **The head**: the task's title for an operator, its reference for a viewer, the state, and where it is: the step it is on, what it waits for, or the run it goes on as. Cancel stands at its end, quiet, while there is something to cancel.
- **The state** (`p-wrl-state`) leads in one sentence with its one action, for a run that waits, asks, was answered, recovers or could not be read. One table holds every state: each wait the worker knows, each way a run is held for a person, and each family of refusals, with its sentence and the one page or press that moves it on. A test fails when the worker learns a word the table does not have. A run at work needs no such line: its progress leads.
- **A paused run** (#1567): its sandbox waits for an answer. The state's card has the same line as its task (WorkQuestions): paused, gave its turn, in line, holds a lock, asleep, answered, or going on with the answer; how long pi keeps its place, Keep a day longer and Free it now. The request stands on this page and is answered here, with the page's one solid button; where it cannot be read, Open its task. No Message pi, since nothing in it reads one, and no Live over the transcript. Progress stops at the pause: the time it waits is never counted as work. Cancel ends the run, closes the sandbox and leaves the question open. A viewer reads the line and no word of the question. Once it ended asking, the line under the request says why the sandbox closed, or why it never waited in one.
- **Progress**: the steps its skill declares (#1355) and the one it is on, and beside each that is not done how long it took last time (#1603); the turn, the calls with how many failed, the call that runs now with its timer, and when it last said something. A skill that reports nothing yet says so.
- **Live**: pi's words and the tools it ran, as they happen, filtered by kind; Follow or Hold the scroll. A call's arguments and result are folded, and a failed one is open. For operators: a viewer reads the steps and the times.
- **Message pi**: read before its next step; it cannot change what the job may do (WorkRunActions).
- **The side**: the task, the attempt with its short address, the automation's row that started it or that this is not known, the machine and its venue, the model, when it started, and its turn limit. Folded: the command that follows it from your own pi, and Under the hood. What it has spent so far stands beside its limit, for an operator (#1603), "at least" where a call's price is not known; an older job image says none, and the side says that. What a run loaded and was allowed is written when it ends, and the side says that rather than a guess.
- **When it needs you**: the request leads the page, the same Needs you item its task draws, with the choices, and Send answer opens its preview: what it posts, that the session goes on, what it holds before the first token, Post and resume for up to its limit, and Withdraw until it starts again, which takes the answer back so the request waits for you again. The same part as on the task (WorkTask). The terminal route is folded under it.
- **Why it was refused** (`p-wrl-refused`): the rule that said no, the machine with its beat, its doctor and its queue, how often the same reason stood in the last 24 hours, its docs page, and that there is no workspace to open. The one action puts the cause right.
- **What happens next** (`p-wrl-journey`), for a run that failed or was refused: its steps, and who moves each of them on.
- **Recovery** (`p-recovery`): each attempt with its machine and what it cost, once; checkpoints written, failed and skipped; where it went on from; the calls replayed, interrupted and not started.
- **Merge gate** (`p-run-merge`, #834): each condition with what was found, merged by the gate or left for a person, and what that person did.
- **Workspace** (`p-workspace`), for operators: why you would open it, for each way a run ends; who has a shell on it; Open in browser, Watch, and the command. While the run works it says that it opens when it ends.
- **A viewer** reads the states, steps and times, and no words of pi's, no cost of this attempt, no workspace and no button.

**Panels.** `p-wrl-progress`, `p-wrl-live`, `p-wrl-steer`, `p-wrl-facts`, `p-wrl-answer`, `p-wrl-confirm`, `p-wrl-state`, `p-wrl-journey`, `p-wrl-refused`, `p-recovery`, `p-wrl-viewer`, `p-run-merge`, `p-workspace`.

**The server provides.** The run's place in its queue and why it waits, its progress (#644, #1355), the live transcript, its host's row, the request it asks, the recovery track, the kept workspace and the merge gate (#834), and what its worker last said of a sandbox that waits for an answer (#1567).

**Why it works this way.** It replaces RunLive and the Run* state cards with one page whose top line changes with the state, so a person learns one page.

**Added for #1357.** The request on its run's page and the answer's preview, from the carry-over list: Send answer went straight through before.

**Changed by #1360.** Three things the card drew are not on the page, since nothing holds them: how long the last run of a skill took, how many of a machine's slots are busy, and a terminal on an attempt that still works. A shell opens on the workspace a run leaves.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
