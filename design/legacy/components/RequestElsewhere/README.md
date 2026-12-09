The same request on the run page, on Overview's Needs you and in the fleet chat (#1232).

**Planned:** #1239 builds the run page and Overview. Decided on #1232, 5 Dec.

**How a person uses it.**
- **The run page** draws the request as the Parked page does, with the preview open under the choices: approving gh-7b21's raise says what it approves, the cap it resumes with, what it reserves, and that the decision counts in web's shadow record.
- **Overview's Needs you** lists each request with its priority, a short title and either the agent's recommendation or the council's outcome, most urgent first, with one action each.
- **The fleet chat** reads the request and the council when asked why a run waits. The request's words reach it marked as text from the run (the mark on its tool row), and a decision needs a person's confirm: it can draft one as a card, which the person confirms (#1292).

**Panels.** `p-elsewhere-run`, `p-elsewhere-needs`, `p-elsewhere-chat`, `p-elsewhere-facts`.

**The server provides.** As ParkedRequests, and on Overview the requests in priority order.

**Who sees what.** Operators as on ParkedRequests. On Overview a viewer sees the priority and the counts in place of the title.

**Why it works this way.** A person meets a request wherever they are; each place shows the same parts in the same order, so nothing is learned twice.

**Fixture note.** gh-7b21, acme/web#415, trigger 4 and every number are sample data.
