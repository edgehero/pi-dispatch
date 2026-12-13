Tasks > Needs you: everything that waits for a person with what it blocks, the roadmaps that wait, what is with the council and what it settled, what pi-dispatch checked, how a request gets here, and each state a request can be in.

**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed.

**How a person uses it.**
- **Needs you**: every item Home draws five of, in the same order: Blocking, then High, then the oldest. Each row has its mark, what it says, its priority, what it blocks, how long it has waited, and its one action: Answer, Approve or Decline, Retry, Resume, the fix.
- **A question from an automation that is always on** is a row in its own words, with Answer and its page; its answer starts no run and spends nothing.
- **Waits only a person can clear**: a sign-in to renew, a subscription used up past its retest, a wait check that could not be read three times, each with the jobs it holds up and where it is changed.
- **A roadmap that waits for a person** (#1254) is a row like any other: the move it asks for or the proposal to apply, its reason, and Decide, which opens the project's roadmap. It counts, here, on Home and in the sidebar's badge.
- **With the council**: votes so far; Decide now.
- **Settled by the council**: 7 days, with the choice, vote and council run; shadow rows say whether you agreed. Under it, the one fixed comment the worker posts on the issue (#1241).
- **Checked by pi-dispatch**: asked by, council run, what waits, what answering holds, expiry, what was held back.
- **How a request reaches you**: pi asks, the council votes, you decide the rest, and what always comes to you.
- **Every state**: fifteen, from awaiting a decision to withdrawn, a viewer's list, a read-only console and nothing that needs you.

**Panels.** `p-wrq-needs`, `p-wrq-council`, `p-wrq-settled`, `p-wrq-checked`, `p-wrq-how`, `p-wrq-states`.

**The server provides.** Requests and their fields (#1239), council runs (#1240, #1241), the parked index, expiry, the redactor; what pi-dispatch raises itself, as Home reads it; the subscriptions' state and each waiting job's check; the roadmaps' requests and proposals (#1254).

**Why it works this way.** It keeps ParkedRequests, RequestStates and RequestAnatomy whole as the Needs you view of Tasks.

**Added for #1357.** From the carry-over list: the always-on automation's question, the waits a person can clear, the roadmaps that wait, and how a request reaches you. The list now holds every item Home counts, and what answering holds agrees with the task's own limit.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
