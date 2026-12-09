Tasks > Needs you: every request with what it blocks, what is with the council and what it settled, what pi-dispatch checked, and each state a request can be in.

**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed.

**How a person uses it.**
- **Needs you**: mark, request, priority, what it blocks, how long; Answer, Approve or Decline.
- **With the council**: votes so far; Decide now.
- **Settled by the council**: 7 days, with the choice, vote and council run; shadow rows say whether you agreed.
- **Checked by pi-dispatch**: asked by, council run, what waits, what answering reserves, expiry, what was held back.
- **Every state**: twelve, from awaiting a decision to withdrawn.

**Panels.** `p-wrq-needs`, `p-wrq-council`, `p-wrq-settled`, `p-wrq-checked`, `p-wrq-states`.

**The server provides.** Requests and their fields (#1239), council runs (#1240, #1241), the parked index, expiry, the redactor.

**Why it works this way.** It keeps ParkedRequests, RequestStates and RequestAnatomy whole as the Needs you view of Tasks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
