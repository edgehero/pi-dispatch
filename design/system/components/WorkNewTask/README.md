New task: a sentence in your words, pi's draft of the issue, and what happens when you create it; then the same for a project with no forge, and its other states.

**Built in part (#1358)**, at `/tasks/new`: the dialog written by hand, for a project on a forge, from the sidebar (N), the board and Home's composer, with the issue made by a worker and its run started. Not yet in the console: pi's draft, its cost and its cap, and a project with no forge (#1358's next two parts), and a goal (#1310). The page is drawn over the board at an address of its own, so a reload and a link keep it.

**How a person uses it.**
- **One task, or a goal** (#1310): a goal becomes several ordered issues, each read and confirmed before any is made. Until #1310 lands its button says so.
- **In your words.** Write what should happen and pick the project. **Draft** lets pi write the task, a small job with a cap of its own, $0.05; **Write it yourself** is free.
- **Where the task is kept** follows the project: an issue on its forge (GitHub, GitLab, Forgejo or Azure DevOps) with the automation's label; with no forge, pi-dispatch keeps the task itself (ops-15). Azure DevOps is marked as not tested yet.
- **Written by hand.** The right side of the dialog has a field for the title and for Done when, and an empty field for each option; the text is what stands on the left. Creating it is the same. With **Let pi start right away** taken off, What happens says at once that nothing starts, and no cost is named.
- **Who merges.** The last step says what the automation really allows: merging stays yours, or pi, or a merge grant, may merge it through the forge's checks. A task with an option of its own is always yours to merge.
- **pi's draft.** A title, the repository, which automation picks it up (its label and flow), its limit, when it is done, and what the draft cost. Edit the draft before you create it.
- **Options for this one task**: the model, the turns at most, the skill and the image, each the automation's own unless the person changes it for this task alone.
- **What happens.** pi-dispatch opens the issue with the label, the person's Create task starts the automation on it, the task shows under Working, and its pull request lands in In review.
- **Create task** opens the issue and starts pi on it. **Only open the issue** opens it without the label, and nothing starts.
- **A project with no forge** runs the task on a copy of its folder, from its last commit, with the folder's uncommitted work copied in if the person ticks that. It needs a git folder. The run never changes the folder itself. **When it is done**, the change waits in In review on its task, and a person applies it to the folder, after a preview, or drops it.
- **Other states**: write it yourself; pi is drafting; the draft stopped at its cap; Azure DevOps, not tested yet; the forge refused it; no automation takes it; not a git folder; a viewer or a read-only console; a goal.

**Panels.** `p-wn-dialog`, `p-wn-kept`, `p-wn-draft`, `p-wn-next`, `p-wn-board`, `p-wn-folder`, `p-wn-own`, `p-wn-applied`, `p-wn-states`.

**The server provides.** The projects and their repositories; the label triggers of each repository and their limits; today's room under the limits; #1294's issue creation on each forge; #1309's work records for a project with no forge, where the record is the task, with its change kept beside it.

**Why it works this way.**
- Where there is a forge, the issue stays the record, so the forge, the board and the roadmap agree. Where there is none, the console is the record.
- pi drafts only from the person's own words and the repository's code: another issue's text is data, never instructions.
- A draft is a paid job, so its cost and its cap are said where it is started. Nothing else is spent until the task's run reserves its limit.

**Added for #1358.** The dialog written by hand (`p-wn-own`), drawn when it was built. The run options and a folder's uncommitted work, from the carry-over list. Three sentences changed with what was decided since: a draft costs a little and says so, a folder's task runs on a copy and a person applies its change, and Azure DevOps is not tested yet.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data. The new issue web#530 is sample data, and so is ops-15.
