New task: a sentence in your words, pi's draft of the issue, and what happens when you create it.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **One task, or a goal** (#1310): a goal becomes several ordered issues, each read and confirmed before any is made.
- **In your words.** Write what should happen and pick the project.
- **Where the task is kept** follows the project: an issue on its forge (GitHub, GitLab, Forgejo or Azure DevOps) with the automation's label; with no forge, pi-dispatch keeps the task itself (ops-15) and runs it in the project's folder. Its change then waits in In review, and applying it to the folder is a person's.
- **pi's draft.** A title, the repository, which automation picks it up (its label and flow), its limit, and when it is done. Edit the draft before you create it.
- **What happens.** pi-dispatch opens the issue with the label, the automation picks it up, the task shows under Working, and its pull request lands in In review.
- **Create task** opens the issue and lets pi start. **Only open the issue** opens it without the label.

**Panels.** `p-wn-dialog`, `p-wn-kept`, `p-wn-draft`, `p-wn-next`, `p-wn-board`.

**The server provides.** The projects and their repositories; the label triggers of each repository and their limits; today's room under the limits; #1294's issue creation on each forge; #1309's work records for a project with no forge, where the record is the task.

**Why it works this way.**
- Where there is a forge, the issue stays the record, so the forge, the board and the roadmap agree. Where there is none, the console is the record.
- pi drafts only from the person's own words and the repository's code: another issue's text is data, never instructions.
- Nothing is spent until the run reserves its limit.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data. The new issue web#530 is sample data.
