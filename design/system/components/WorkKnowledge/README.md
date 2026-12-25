Project > Knowledge: the standing answers with the files they rest on, the ones to look at again, the notes pi proposes, what was kept for the whole project, and the council's decision notes.

**Built by #1317**, part of #1363: the tab at `/projects/<id>/knowledge`. A viewer and an agent's token read numbers alone.

**How a person uses it.**
- **Standing answers**: question, answer, the files it rests on with their ids, how many kept drafts cite it, and who adopted it when and from which run. A changed file, one that is gone, one nobody owns and one that could not be read each say so in their own words; a file not read is not known, never up to date.
- **To look at again**: an answer whose file changed or whose review date passed (`reviewAfterDays`), held back from every job, draft and council; Agree again, or Edit.
- **Proposed by pi**: a note of a run or of an always-on automation, with who proposed it and when it ends; Adopt, Edit then adopt, Dismiss. 100 are kept a project, for 30 days.
- **The form**: one for a new answer, a note and an answer that is edited, opened by its link: the question, the answer, the repository, at most 4 files and the review age. Its preview reads the files as they are now.
- **Answers kept for the whole project** (#1568): Adopt it opens the form filled in; the entry stays on its list.
- **The council's decision notes**, read here and changed in Settings.

**Panels.** `p-wk-answers`, `p-wk-kept`, `p-wk-council`, `p-wk-form`, `p-wk-reconfirm`, `p-wk-proposed`, `p-wk-states`.

**The server provides.** Standing answers and the looks at their files on the default branch, notes of runs, what is settled for the project, the council's notes, how often a draft cites an answer (#1317).

**Why it works this way.** Answers that name their files can go stale visibly, so jobs are never told something the repository no longer says.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
