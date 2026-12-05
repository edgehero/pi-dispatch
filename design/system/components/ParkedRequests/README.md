The Parked page with richer requests and a council (#1232): what needs you, what the council has now, and what it settled today.

**Proposed by #1232.** Nothing on this card is built yet; the owner questions on #1232 decide what is.

**How a person uses it.**
- **Needs you** lists the requests the council could not settle, most urgent first. Each card says, in this order: who asks and the priority; what pi-dispatch checked (the wait, what waits behind it, what answering reserves); why the council sent it here; what it blocks; what the agent recommends and what would change its mind; the choices, with the recommended one picked and the council's tally on each; then Details, Links, Council and Checked by pi-dispatch as accordions.
- The person picks a choice (or writes their own answer, or for an approval asks a question back) and previews it. Nothing is sent until they confirm, as today.
- **With the council** lists requests it is voting on now. **Decide now** takes one from the council: its job stops and its votes so far stay as advice.
- **Settled by the council today** lists what it settled, each with its choice, the vote and its council run. In shadow mode a row says what it would have settled and whether the person agreed.
- **How a request reaches you**: the agent asks, the council votes, the person decides what is left.

**Panels.** `p-parked-a`, `p-parked-b`, `p-parked-council`, `p-parked-settled`, `p-parked-how`.

**The server provides.** The parked rows as today; for each request with fields, its priority, blocks, choices, recommendation, details and links from the request's private state (operators only); the council's outcome, tallies, votes and run id; the worker's own facts (wait, expiry, what each choice reserves, runs queued on the same target, what was held back).

**Who sees what.** Operators read every part. Viewers see the priority, the counts and the council's outcome, never the text, and have no actions. `/api/state` and agent reads carry the same as a viewer.

**Why it works this way.**
- Every part says who wrote it: the agent, the council or pi-dispatch. Only pi-dispatch's parts are facts; the rest is a claim to weigh.
- The recommended choice is picked so the common case is one preview and one confirm, and the other choices are one click away.
- Today the Parked page shows no agent text at all (REQ-CONSOLE-SECURITY (l)). Showing it to operators, escaped and scrubbed, is owner question 4 on #1232.
- The council is a filter, not a judge of last resort: anything it cannot agree on comes to a person with its votes attached.

**Fixture note.** gh-2f6a, acme/api#131, triage on mini1 and trigger 7 come from the fixture. The request's fields, gh-7b21's request, the councils and every count are sample data.
