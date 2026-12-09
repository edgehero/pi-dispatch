The Overview with problems: what needs you, what is in line and what each waiting job waits for, runs by project on a timeline, caps and hosts.

**How a person uses it.**
- **Big numbers.** Four cards answer the first questions: *Needs you* (1 question, 4 to fix, each with its project, host or resident and one action), *In line* (5 jobs waiting to start, by reason), *Running* (4 in 5 of 9 slots, slot dots per host, the held slot called out) and *Spend today* ($15.04 of $25.00 with metered spend per hour).
- **A resident that needs a person** (#1136, #1157) is one to fix, once for each need: stopped in a crash loop, refused or stopped after an exit 2, running with its egress grant lost or unconfirmed for more than a minute, or on a worker name two workers carry. Here labeler is in a crash loop: its name is drawn whole, and its row offers *Resume*, a link to its own page, where Resume is previewed and confirmed; any other need offers *Open*.
- **Residents** (#1168), under the four numbers: one chip per resident, a link to its page, with its state, the questions it asks, one line and its host; waiting on a person first, then problems, then by name (OverviewResidents). Here labeler, in its crash loop, comes before triage, which runs.
- **Runs by project.** Left of the now line is what ran; right of the now line is what is in line, as dashed pills on the row of what blocks them:
  - an arrow means "after this run" or "needs this slot";
  - a dotted gap means a delay.
- **Waitlists.** The same waiting jobs grouped by reason, each with one action, plus every queue's count and what is scheduled next.
- **Caps.** Capsules with the 80% soft hold.
- **Hosts.** Heartbeat, doctor, queue counts, a pause per host, and Pause fleet.

**Panels.** `p-needs`, `p-waiting`, `p-active`, `p-spend`, `p-ov-residents`, `p-timeline`, `p-waitlists`, `p-caps`, `p-hosts`.

**The server provides.**
- Per run: project, target, host, start, end and outcome.
- Per waiting job: project, reason, and the blocker or due time.
- Queue counts, cap windows, host heartbeats and doctor summaries.
- The residents that need a person, from the snapshot's `residents` (`residentsNeedingAPerson`).
- Every resident, from the same `residents` with its living page's head, and the questions each asks, from the parked rows (`overviewResidentsView`).

**Fixture note.** Counts, runs, caps and hosts come from the 2026-10-08 fixture. The waiting jobs gh-c9e1, gh-d4f0, gh-71b2 and gh-38aa are sample jobs that show each kind of wait. Clip durations of completed runs are estimated from their end times. The projects of gh-e802 (billing) and local-9e20 (ops) are assumed. triage's chip says its state's sentence: its living page and the questions it asks are drawn on OverviewResidents.
