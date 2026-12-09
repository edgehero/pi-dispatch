Home before the first task: three steps to a first finished task, how a task moves, and the assistant to do it with.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console).

**How a person uses it.**
- **Three steps**: connect where the work lives (done: GitHub, with the App made in the browser, #1265; GitLab, Forgejo, Azure DevOps or a plain folder work too), choose what pi may do on its own (one starter), give pi its first task. These steps replace the four setup pages (#1267).
- **How a task moves**: the six lanes, one line each.
- **Rather talk it through?** The assistant suggests what pi should do from how the person works.

**Panels.** `p-wfr-steps`, `p-wfr-new`, `p-wfr-lanes`, `p-wfr-ask`.

**The server provides.** Setup's state (#1193): models, connections and starters.

**Why it works this way.** A new person sees the three things to do, in order, and what will happen after.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
