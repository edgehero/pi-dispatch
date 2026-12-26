Tasks: one board of every task across the projects, in #1309's lanes, with one task open in the side panel, and the board as a viewer reads it.

**Built (#1357)**, at `/tasks`. Not yet in the console: the launch mark (#1310), and who opened or reviews a pull request. A run whose skill declares no steps shows the phases pi named.

**How a person uses it.**
- **Views**: Board, List and Timeline, which opens Projects > Timeline at its own address. The search beside them (#1449) finds a task by its number or, for an operator, a word of its title, in the lanes and in the list, and is kept in the address. Filters: project, and who works on it (pi or people).
- **Lanes**: In line, Working, Needs you, In review, Ready to merge, and Done folded. Each lane says in a line what it means.
- **A card** shows the project, the reference, the title, one sentence of what happens now, a step bar while pi works, its time in the lane, and where its model was drawn: a plan, or its dollar limit on OpenRouter; what it used shows once the run ends, in that unit (a plan&#39;s share, or dollars paid). Needs you cards are the Needs you item (WorkNeedsYou) at lane size: the question, pi's suggestion, what it blocks and at most two choices. Ready to merge offers Merge: merging is a person's.
- **A task whose request its council has** (#1240) stays in Needs you, last, and says so in place of asking. The lane's number is of the tasks only a person can move, and its line says the others: "Tasks waiting for a person, and 3 with a council". Home's strip and a project's board count the same way, so they agree with the one number of what needs you.
- **What a council advises** stands on its card beside what pi suggests, and is its solid button.
- **A To do** (#1470), what only a person can do outside pi-dispatch (here docs#93's batteries): its parcel mark, its steps done, the day it is needed by and its cost outside, each only where pi wrote it, with Done… and Remind me, and For sam where it is for one person. Done… and Remind me open its task beside the board, with that choice open. Once ordered it leaves Needs you and waits in In line with its day and who ordered it, holding no slot; its card says that its follow-ups wait too, with It came early, and on that day it is back in Needs you: Did it arrive? Once reported its card says so, and no list offers Done again. A comment on the forge does not settle it.
- **A question from an automation that is always on** that names an issue or a pull request on a forge is that item's card in Needs you (#1461), with a work record or none, and one task however many ask on it. One that names no item sits under the lane's tasks, in its own words, with Answer and its page: it is no task, so the lane's count leaves it out and a line says so. Either way its answer starts no run and spends nothing.
- **What a second agent found** (`p-wb-review`, #1310): on an automation with a review, a card in In review says that its review is next once its checks passed. A rejected one goes back to pi: its card is in Working, says how many findings it fixes and which round it is, and folds them, a key and a line each, 10 at most. The same findings twice come to the person in Needs you, with the way to say how the task ends (#1568). An approved one folds what it found beside the merge. A job image from before findings gives the word alone, so nothing is sent back and the card says why. Operators alone read a finding; a viewer reads the word and the count. These six cards are drawn alone, not on the board above.
- **The panel** opens a task beside the board: what pi does now, its facts, the steps its skill declares in its SKILL.md (#1355) with the one pi is on, Message pi and Cancel, its story, and Under the hood (run, machine, model, session) folded.
- **New task** is at the head of the page and at the foot of In line.
- **Start now** on a dated task in line (#1336): it skips the date, not the limits.
- **A change in two repositories** is one card with its parts (#1319), merged together in order. A part that asks you something keeps its own card beside it, and the page of each part says how the whole stands.
- **Status marks** (#1325) start every card: ? asks you, ! yours to decide, a triangle needs a fix, a check is ready.

**What a viewer sees** (`p-wb-viewer`). The same lanes and counts, and on each card the project, the reference, pi-dispatch's own facts (what it waits for, the declared step, the checks' counts, approved or not, the reviewer's word and how many findings), its time and its numbers. No title, no words of pi's or a request's, no check names and no buttons. A request says that a person decides it.

**Panels.** `p-wb-board`, `p-wb-panel`, `p-wb-review`, `p-wb-viewer`.

**The server provides.** #1309's work records, one card each, and the titles, which operators alone read. The panel reads the latest run's progress and the item's story from its runs. An always-on automation's questions come from the question records (#1166). The reviewer's verdict and findings are on the work record (#1310).

**Why it works this way.** The board says where each piece of work stands without a word of machinery. The panel keeps the details a click away instead of a page away.

**Added for #1357.** The always-on automation's question and the viewer's board, from the carry-over list. A running task's card lost its spend so far: the owner decided on 11 Dec that it shows once the run ends.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
