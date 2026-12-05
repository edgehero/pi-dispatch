The Parked page with richer requests and a council (#1232): what needs you, what the council has now, and what it settled today.

**Planned:** #1239 builds the request card, and #1240 the council's rows. Decided on #1232, 5 Dec.

**How a person uses it.**
- **Needs you** lists the requests the council could not settle, most urgent first. Each card reads top to bottom: who asks, the priority and the wait; **In short**, the agent's own summary; what pi-dispatch checked (the wait, what waits behind it, what answering reserves); **why it came to you**, in plain words, naming the member that disagreed and its reason; what it blocks; the recommendation and what would change its mind; the choices, each with what happens if chosen, the recommended one picked and the council's tally on each; then Details, Links, Council and Checked by pi-dispatch as accordions.
- The person picks a choice (or writes their own answer, or for an approval asks a question back) and previews it. Nothing is sent until they confirm, as today.
- **With the council** lists requests it is voting on now. **Decide now** takes one from the council: its job stops and its votes so far stay as advice.
- **Settled by the council today** lists what it settled, each with its choice, the vote and its council run. In shadow, a row says what it would have settled and whether the person agreed.
- **How a request reaches you**: the agent asks, the council votes with its context about the project and you, and you decide what is left.

**Panels.** `p-parked-a`, `p-parked-b`, `p-parked-council`, `p-parked-settled`, `p-parked-how`.

**The server provides.** The parked rows as today; for each request with fields, its summary, priority, blocks, choices and their effects, recommendation, details and links from the request's private state (operators only); the council's outcome, tallies, votes and run id; the worker's own facts (wait, expiry, what each choice reserves, runs queued on the same target, what was held back).

**Who sees what.** Operators read every part (decided 5 Dec: amends REQ-CONSOLE-SECURITY (l)). Viewers see the priority, the counts and the council's outcome, never the text, and have no actions. `/api/state` and agent reads carry the same as a viewer.

**Why it works this way.**
- Every part says who wrote it: the agent, the council or pi-dispatch. Only pi-dispatch's parts are facts; the rest is a claim to weigh.
- In short and each choice's effect make a request explain itself, so a person can decide without opening the run.
- The recommended choice is picked so the common case is one preview and one confirm.
- The council is a filter, not a judge of last resort: anything it cannot agree on comes to a person with its votes attached.

**Fixture note.** gh-2f6a, acme/api#131, triage on mini1 and trigger 7 come from the fixture. The request's fields, gh-7b21's request, the councils and every count are sample data.
