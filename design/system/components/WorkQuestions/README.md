A set of questions on a task's page, the sandbox that waits paused under it, and how a task that keeps coming back is ended once.

**The set is built (#1566)** on a task's page: `p-wq-set`, `p-wq-own` and `p-wq-submit` stand in its request, `p-wt-ask`. **What is settled is built (#1568):** `p-wq-settled` stands on every task's page that has answers, as `p-wt-settled`. **Planned (#1567, #1568):** the paused sandbox, the finish line, answers for the project's other tasks and how a task ends. Decided by the owner on 22 Dec: the layout, a sandbox that stays paused for up to 24 hours with the job's keys in it, and no long pause with a lock.

**How a person uses it.**
- **The set** (#1566): 1 to 5 questions across the top, Submit last. Each step says what was answered, what pi suggests, or that it is yours to decide. A question has its text, an image and What pi checked, folded.
- **The choices** stand on the left, numbered: up to 4 of pi's, then Type your own, always. The picked one is explained on the right: why, what pi does next, and what to do if it is wrong. Type your own holds a box for words and This is a question for pi.
- **A suggestion is not an answer.** pi's is picked first, and counts once a person presses Use this answer. Take pi's suggestions takes them all and stops at the first question that has none.
- **Submit** lists the answers with a Change beside each, says that they stay settled, and offers them for the project's other tasks (planned, #1568). One Send, one preview, one audit row. Beside the board and in Needs you the set is one item that leads here.
- **What is settled** (#1568): every answer on the task with when it was given, the newest first, on its page in every lane. Later runs and reviews get them. pi's next question on one of them is refused before anybody sees it, unless it says what changed, and that line then stands first in the request. Let pi ask again takes one off: one preview, free. An approve or a decline on a pull request settles nothing, since the next push may bring something new.
- **The line under a question** (#1567) says what the sandbox does: paused, gave its turn, holds a lock, asleep, time is over, working. Keep a day longer extends it, and Free it now closes one that holds a lock.
- **How should this task end?** (#1568): asked once, after three rounds or a round that found nothing new. One last round, make it smaller, merge it now, or a finish line in the person's words. Close this task stands beside Send.
- **Done means** (#1568): the finish line, set with the first answers. A finding outside it becomes an issue of its own.
- **Every state**: one question, part answered, a question back, a settled thing asked again, what is settled as a viewer, answered on the forge, a restart while paused, an older image, as a viewer.

**Panels.** `p-wq-set`, `p-wq-own`, `p-wq-submit`, `p-wq-settled`, `p-wq-again`, `p-wq-end`, `p-wq-pause`, `p-wq-done`, `p-wq-states`.

**The server provides.** The set with each question's fields and each choice's note, why, effect and undo (#1566). The sandbox's step, its time left and the lock it holds (#1567). The task's finish line, its settled answers and its rounds: checks, conflicts and review findings counted together (#1568).

**Why it works this way.** A run that asked one question at a time came back for each answer, and each answer started a run that had read nothing. One set, one paused sandbox and one finish line take out all three reasons. The pause is short with a lock on something shared, since a job that waits for a person must not keep the next one waiting; a lock that only takes turns is given back at once.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
