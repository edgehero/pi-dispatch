After a merge: does main still work, what waits while it does not, and who fixes it.

**Built (#1581).** main on a project's page and on its automation's, the step On main of a task's line, the question on the fix's task, its form, and one line on Home (`admin/src/console/panels/main-check.mjs`, `automation-main.mjs`). On GitHub and Forgejo.

**How a person uses it.**
- **main on the project's page**: works or fails, since when, and each merge with its result. Merges that land together are tested together.
- **While it fails**, pi fixes it first, in one task. Merges of the same files wait, and everything else goes on. It needs nobody.
- **A sixth step on a task's line**, On main. The task is done once main works with it. Its own task never opens again: the fix is another one.
- **The one question** comes after three rounds: take the merge out, one more round, or let merges go on. pi opens the pull request that takes it out, and a person merges it.
- **Set it up** as an automation with the start After a merge. A skill proves it, or the repository's own checks on main, which cost nothing.
- **Every state**: not set up, not tested yet, a fault, the test waits, it fails again, it works again, merges let go on, someone else fixed it, two repositories, another forge, on Home, as a viewer.

**Panels.** `p-wam-main`, `p-wam-fails`, `p-wam-task`, `p-wam-ask`, `p-wam-set`, `p-wam-ways`, `p-wam-rules`, `p-wam-states`.

**The server provides.** The merges into the default branch with the commit each was tested at, the result and what failed, the task that fixes it, and the merges the gate holds (#1581). What happened to a change later is #1308's record.

**Why it works this way.** A change that passes its own checks can still break main, and the next merge lands on top of it. The first thing to do is then always the same, so a person need not be asked for it.

**It adds no page**: one card on the project's page, one step on a task, one kind of start. It is off until a person sets it up. It never merges and never reverts by itself (`CONST-MERGE-NEVER-AUTOMATIC`). pi-dispatch can't stop a merge a person makes on the forge, and the card says so.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
