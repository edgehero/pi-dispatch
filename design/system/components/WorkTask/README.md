One task's page while it needs you: the question, what it blocks, pi's suggestion and the council's vote, the choices with their effects, and the task's story.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console). The request's fields are #1238's; the council is #1240's.

**How a person uses it.**
- **Needs you** is the Needs you item in full (WorkNeedsYou), the same component Home and the board draw: the ask, quoted, with who asked; In short; Why you, with the council's reasons; pi suggests and what would change its mind; Blocks; Spent; the choices, each with what it does, the suggested one marked; Send answer; then Details with their images (#1405), Links and Checked by pi-dispatch as an accordion, the first detail open.
- **Story** lists what happened, in order. The side lists the task's facts, This work, and Under the hood.
- **This work** (#1309): the task's pull request (none yet, here), and once there is one its checks, review and whether it merges cleanly; what every run on the task cost together; each run with why it started and how it ended; when it was last looked at. The same words as the run page's This work (WorkRun), which draws a task with a pull request.

- **This page in its other states** (#1309 parts 3 and 4): follow-ups stopped, with Try once more and Stop following; following up; in shadow; a conflict while it waits; its issue closed while pi works, with Cancel; dropped at pickup because its issue closed, free.

**Panels.** `p-wt-ask`, `p-wt-story`, `p-wt-props`, `p-wt-states`.

**The server provides.** The request's fields and the council's outcome (#1238, #1240), the work record, and the run's facts. Agent text is shown to operators only, inside a frame that says pi wrote it.

**Why it works this way.** A person answers better with the effect of each choice and what is at stake in front of them, on one page with the task it belongs to.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
