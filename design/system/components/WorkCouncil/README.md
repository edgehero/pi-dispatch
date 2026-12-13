A council's run: the request it judged, what it knew, each member's vote, the count that decides, the job, every outcome it can record, and the page as a viewer reads it.

**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed.

**How a person uses it.**
- **The request**, quoted as the agent wrote it, its choices with their keys and what each does, its priority, and its class with the probabilities.
- **Votes**: each member's role and model, its vote in each round, how sure, enough context or not, its cost; each reason folds open under the table.
- **The count**: seven conditions, each with its fact, decided by worker code: every member answered, inside its caps, enough context, not flagged, not on the floor, all agree, inside the mandate. When one fails it goes to a person with the council's lean.
- **What it knew**: the project's files at the run's base and its standing answers, the issue's thread as data, earlier decisions on the project, what the person chose before on requests like it, and their decision notes.
- **The job**: its run, what started it, how long, its cost and what it held first; read only, with no forge token.
- **What a council can record**: 13 outcome words, each in a sentence; the ones this run recorded are checked. The word stays on this page; a person reads the sentence.
- **As a viewer**: votes as the choices' keys, the outcome and counts; no request text, reasons or notes.
- **Other states**: while it votes, with Decide now; a member flagged it; too little context; settled; it did not run; it failed.

**Panels.** `p-wco-request`, `p-wco-votes`, `p-wco-count`, `p-wco-knew`, `p-wco-records`, `p-wco-run`, `p-wco-viewer`, `p-wco-states`.

**The server provides.** The council run, its members' votes and the count (#1232, #1240, #1242); the request's fields (#1238); the project's standing answers, earlier decisions and decision notes.

**Why it works this way.** It keeps CouncilRun whole; the project's council settings are on WorkProjectSettings.

**Added for #1357.** From the carry-over list: the two conditions the count lacked (not flagged, not on the floor), earlier decisions and the person's own in what it knew, What a council can record, a flagged member, the job's facts and the viewer's page. Decide now moved from the finished votes to While it votes, the one state it can act in. The members, caps and class now agree with the project's settings (WorkProjectSettings) and the task (WorkTask).

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
