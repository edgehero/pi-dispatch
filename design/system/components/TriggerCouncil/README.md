A trigger's council (#1232): its members, quorum, mandate, the floor, its caps, the shadow record, and switching to decide.

**Needs a decision** (#1232, owner questions 1 to 3 and 5): whether a council may settle a request with no person, when shadow ends, what it may decide, and its quorum. The card draws the suggested answers.

**How a person uses it.**
- **Council**: the mode, the three members and what each looks for, the quorum, the rounds, what it may decide, what it reads and its caps. All written by hand in triggers.json.
- **Shadow record**: how often the person chose what the council would have, against the bar (20 requests, at least 19 agreed), the misses, what it sent on anyway, and what councils cost.
- **Switching to decide**: a danger preview, open only once the bar is met, saying what the council will then do alone, what still comes to a person, and how it is audited. **Back to shadow** is its undo.
- **Never decided by a council**: the floor, which no triggers file widens.

**Panels.** `p-trigger-council`, `p-trigger-council-decide`, `p-trigger-council-shadow`, `p-trigger-council-floor`, `p-trigger-council-file`.

**The server provides.** The trigger's `run.council`, the shadow record (would-settle, agreed, misses, sent on, cost), the preview's diff and ticket.

**Who sees what.** Operators switch the mode. Viewers read the council, the record and the floor. An agent token reads it and can neither set nor switch it.

**Why it works this way.**
- Settling with no person is a new door: CONST-TRIGGER-AUTHOR-GATE admits a console decision only on an operator's confirm, and OQ-051 is open. Decide mode needs that entry amended with a council clause, and OQ-051 closed for councils by the measured rate the shadow record gives.
- Shadow first, as the merge grant (#834) does: the council's judgment is measured against the person's before it acts alone.
- A count settles only named choices, so a free text question always goes to the answer rule or a person.

**Fixture note.** Trigger 7 and acme/api come from the fixture. The council block, the record and gh-6e1d's miss are sample data.
