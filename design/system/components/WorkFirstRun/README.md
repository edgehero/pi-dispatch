Home before the first task: three steps to a first finished task, how a task moves, and the assistant to do it with.

**Built by #1365, part of #1352**, on Home until the first task ran. As built: more than one choice may be ticked, and all of them stand in one preview with every file; the form asks the forge and the repository, since a starter needs both; and no starter sorts new issues yet, so *Triage new issues* stands as *Answer questions with a label*. A viewer reads the steps with no button. A deployment that already keeps an automation always on has chosen, so its Home is Home.

**How a person uses it.**
- **Three steps**: connect where the work lives (done: GitHub, with the App made in the browser, #1265; GitLab, Forgejo, Azure DevOps or a plain folder work too), choose what pi may do on its own (one starter or more), give pi its first task. These steps replace the four setup pages (#1267).
- **How a task moves**: the six lanes, one line each.
- **Rather talk it through?** The assistant suggests what pi should do from how the person works.

**Panels.** `p-wfr-steps`, `p-wfr-new`, `p-wfr-lanes`, `p-wfr-ask`.

**The server provides.** Setup's state (#1193): the queue, the workers and doctor's results; the starters this release ships; whether the Assistant is on.

**Why it works this way.** A new person sees the three things to do, in order, and what will happen after.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
