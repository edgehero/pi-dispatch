A council's run: the request it judged, what it knew, each member's vote, the count that decides, the job, every outcome it can record, and the page as a viewer reads it.

**Built (#1240, #1241)**, at `/projects/:id/council`.

**How a person uses it.**
- **The request**, quoted as the agent wrote it, its choices with their keys and what each does, its priority, and its class with the probabilities.
- **Votes**: each member's role and model, its vote in each round, how sure and whether it had enough context, its cost; each reason folds open under the table. Of a set of questions (#1566) the table has a column a question, each member's reasons stand under the question they are about, and a question nobody votes on says why.
- **The count**: seven conditions, each with its fact, decided by worker code: every member answered, inside its caps, enough context, not flagged, not on the floor, all agree, inside the mandate. When one fails it goes to a person with the council's lean.
- **What it knew**: the project's files at the run's base and its standing answers, the issue's thread as data, earlier decisions on the project, what the person chose before on requests like it, and their decision notes.
- **The job**: its run, what started it, how long, its cost and what it held first; read only, with no forge token.
- **What a council can record**: 14 outcome words, each in a sentence; the ones this run recorded are checked. The word stays on this page; a person reads the sentence.
- **As a viewer**: votes as the choices' keys, the outcome and counts; no request text, reasons or notes.
- **Other states**, a tile above the page: it votes or waits for its turn, with Decide now, and until it is done Answer is no solid button; it did not finish in its time, so the request is a person's; a person took it over; a member flagged it; it is always a person's (answered before, or how its task ends), so no member was asked; too little context, with the way to the decision notes; its kind could not be said; it did not run; it failed. And in decide mode (#1241): it settled it, with the run that went on; a person said no to it, in which way; its stop was not confirmed; it would have settled it and did not, with what moved.
- **What each said the request is** (#1241), folded under the votes: closed words and counts, asked of each member before any vote.
- **Latest councils**: the page with no council named, the project's latest, newest first: what each came to, what a person then chose and what it cost.
- **A roadmap's request** (#1242) is of its own kind, whatever its words read like: it is named by its task, or as the roadmap's goals, and a person decides it on the project's Roadmap tab, where each request says what the council made of it.

**Panels.** `p-wco-request`, `p-wco-votes`, `p-wco-count`, `p-wco-knew`, `p-wco-records`, `p-wco-run`, `p-wco-viewer`, `p-wco-set`, `p-wco-states`, `p-wco-list`.

**The server provides.** The council run, its members' votes and the count (#1232, #1240, #1242); the request's fields (#1238); the project's standing answers, earlier decisions and decision notes.

**Why it works this way.** It keeps CouncilRun whole; the project's council settings are on WorkProjectSettings.

**Added for #1357.** From the carry-over list: the two conditions the count lacked (not flagged, not on the floor), earlier decisions and the person's own in what it knew, What a council can record, a flagged member, the job's facts and the viewer's page. Decide now moved from the finished votes to While it votes, the one state it can act in. The members, caps and class now agree with the project's settings (WorkProjectSettings) and the task (WorkTaskCalm).

**Changed by #1240.** What a council can record, what its members read and its states say what the worker built (`docs/council.md`): three readings behind one class, two files of the project, the choices people made and not a council's, and a cap that stops a council before it starts. The project's latest councils were added.

**Changed by #1242.** A roadmap's requests, the word `no-class`, and the ways from here to the project's council settings.

**Changed by #1241.** What a council settles by itself, what a person's no did, and what each member said the request is.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
