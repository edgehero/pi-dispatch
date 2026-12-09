A project's council (#1232): what it may decide, what it knows about the project and the person, the shadow record, the floor, and switching to decide.

**Planned:** #1242 builds the settings, the mandate and the decision notes, and #1241 switching to decide. Decided on #1232, 5 Dec.

**How a person uses it.**
- **Council**: the mode, the three members and what each looks for, the quorum (all), the rounds, which triggers use it, and its caps.
- **What it may decide**: the mandate, per project (decided 5 Dec). Each class or gate is a checkbox; the floor shows as locked rows. **Preview changes** shows the diff: narrowing applies at once, widening needs a person's confirm.
- **What it knows**: the project's sources, and the person's **decision notes**, which the council reads as how they decide. **Draft them with the fleet chat** has the chat write a draft the person edits and saves. Without notes, or with fewer than 5 earlier decisions on similar requests, a request goes to the person as thin-context.
- **From the fleet chat**: the chat may change the mandate (decided 5 Dec). Widening shows the same preview in the chat for the person to confirm; narrowing applies at once, with Undo.
- **Shadow record**: how often the person chose what the council would have, against the bar (decided 5 Dec: 10 requests, at least 9 agreed), the miss, what it sent on anyway, and what councils cost.
- **Switching to decide**: a danger preview, open only once the bar is met. **Back to shadow** is its undo.
- **Never decided by a council**: the floor, which no page, file or tool widens.

**Panels.** `p-project-council`, `p-project-council-mandate`, `p-project-council-knows`, `p-project-council-decide`, `p-project-council-shadow`, `p-project-council-chat`, `p-project-council-floor`.

**The server provides.** The project's council settings, its decision notes, the counts of standing answers and earlier decisions, the shadow record (would-settle, agreed, misses, sent on, cost), and each preview's diff and ticket.

**Who sees what.** Operators change the mandate, the notes and the mode. Viewers read the council, the record and the floor, not the notes. The fleet chat narrows unattended and widens only on a person's confirm (its action marks, REQ-FLEET-CHAT).

**Why it works this way.**
- What a council may decide depends on the project, so it is the project's setting, not each trigger's. A trigger can still turn the council off for its own runs.
- Narrowing only sends more to a person, so it needs no confirm. Widening lets a model decide more alone, so a person confirms it, wherever it is asked.
- Settling with no person is a new door: CONST-TRIGGER-AUTHOR-GATE admits a console decision only on an operator's confirm, and OQ-051 is open. #1241 amends the first with a council clause and closes the second for councils by the measured rate the shadow record gives.
- A count settles only named choices, so a free text question always goes to the answer rule or a person.

**Fixture note.** api and its triggers come from the fixture. The council, the mandate, the decision notes, the record and gh-6e2c's miss are sample data.
