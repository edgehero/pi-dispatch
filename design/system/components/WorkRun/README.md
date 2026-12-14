One attempt on a task: its outcome, what pi did, what the agent could read, and the machinery folded.

**Proposed (#1352).** Not built. It draws this page in the Work first shell, with what the open issues named below add to it.

**How a person uses it.**
- **Outcome** (#1308): the change, the pull request, checks at the head, review, delivery and first pass, each with "not read yet" where that is the truth. Merge is a person's.
- **This work** (#1309): the task's pull request (open, a draft, merged or closed, and whether it is the job's own), its head's checks, its review (approved, changes requested, none, or not known), whether it merges cleanly (clean, a conflict, or not known yet), what every run on the task cost, and each run with why it started and how it ended. A run's cause reads: the first run, an answer, an approval's deadline, a comment, a follow-up, a merge review, the roadmap's drive. Under it, when the task was last looked at, or what stands instead, each saying what brings it back: not looked at yet, its forge refused the last look, not followed (as many tasks are followed as the bounds allow), or no longer followed (nothing moved on it for 7 days). Review and merging read not known on this forge yet where a forge's reads were not measured. A work record the console could not read, or one a newer release wrote, says so and marks the page. A viewer sees it as an operator does; the checks' names are never shown. When the attempt's own pull request is the task's, Outcome says the same of it; This work is the task's across every run and pull request.
- **What pi did**: the steps the skill declares at the commit this run pinned (#1355), each with the skill it calls, which everyone reads, and with pi's own note, which only operators read, and the transcript folded. A skill that declares no steps shows the phases pi names instead, to operators only, and the calls guessed from its text, marked possible.
- **What the agent could read** (#1311): the model key's custody, the forge token's scope and end, other secrets.
- **The side**: the task, the attempt, what started it, time and cost, and follow-ups (#1309). Under the hood folds the machine, model, what it loaded and its session.

**Panels.** `p-wr-outcome`, `p-wr-work`, `p-wr-did`, `p-wr-could`, `p-wr-props`.

**The server provides.** The run record, its outcome record (#1308), its credentials key (#1311), the work record (#1309): its runs, pull request, checks, review, whether it merges and its follow-ups.

**Why it works this way.** "Did it deliver?" comes before "how did it run?".

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data. The run gh-4c2e is sample data.
