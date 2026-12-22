System > Runs > Outcomes: what each attempt delivered, from pull request to merge and after, by project, repository, automation, skill or model, progress toward goals, and what it learned.

**Planned (#1308, #1327, #1572).** Not built. Drawn in the one layout #1352 decided on 9 Dec.

**How a person uses it.**
- **The week** (#1572) stands first, for one project and one week, Monday to Sunday: one sentence, the product tasks finished, what each one cost in paid dollars and in plan use, never as one sum, the pipeline's own tasks, and how far the goal moved. Then the last four weeks as bars by what the tasks were for, and at most two things to change, each with a button. Worker code picks those from the counts. A task no rule covers is not sorted, and is never counted as product.
- **Window and by**: 7, 30 or 90 days; by project, repository, automation, skill or model (#1308).
- **The numbers**, as #1308 counts them: opened; merged, closed unmerged, still open; merge share; first pass; time to merge; cost a merged pull request; merged with no touch; completed with no change; reverted and checks failed after the merge. The covered interval is named; a partial number is never zero. Viewers see every number.
- **By project**: the same numbers per row.
- **Each attempt, to its end**: task, attempt, pull request, checks, review, outcome, cost.
- **Toward goals**: merged work moves its roadmap item to Done.
- **What it learned**: a pattern and the change pi proposes, previewed first.

**Panels.** `p-wo-week`, `p-wo-numbers`, `p-wo-by`, `p-wo-list`, `p-wo-goals`, `p-wo-learn`, `p-wo-week-states`.

**The server provides.** Outcome records per attempt (#1308), the week's record with each finished task's kind (#1572), goals and roadmap items (#1254), the learning loop (#1327).

**Why it works this way.** Delivered work is the measure; the loop closes when a lesson becomes a previewed change. The week leads, since it is the one number a person can act on.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
