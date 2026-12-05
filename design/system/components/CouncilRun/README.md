A council's run page (#1232): the request it judged, what it knew, its members' votes and reasons, and the count worker code makes.

**Planned:** #1240 builds it. Decided on #1232, 5 Dec.

**How a person uses it.**
- **The request it judged**: the question and its choices, as the agent wrote them, and how the council classed it.
- **What it knew**: about the project (its docs at the run's base, standing answers, earlier decisions, who opened the issue) and about the person who decides (their decision notes and earlier choices on similar requests).
- **Votes**: each member's model, its vote in each round, how sure it was, whether it had enough context, and what it cost; each reason is an accordion.
- **The count**: each condition, decided by worker code, never a model: every member answered, inside its caps, enough context, not flagged, not on the floor, all agree, inside the mandate. Here two fail, so it went to a person.
- **What a council can record**: every outcome with its reason word.

**Panels.** `p-council-request`, `p-council-votes`, `p-council-count`, `p-council-knew`, `p-council-run`, `p-council-outcomes`.

**The server provides.** The council job's record: its request, what it read, members, votes per round, sureness, context answers, costs, the count's conditions and the outcome word.

**Who sees what.** Operators read the request, the decision notes and the reasons. Viewers see the members, votes as choice keys, the count and the outcome.

**Why it works this way.**
- A council may settle only with good enough context about the person and the project (decided 5 Dec): each member says whether it had enough, and the project needs decision notes and 5 earlier decisions on similar requests. Otherwise the outcome is thin-context.
- The council is one job of the trigger that asked: a stage of a run its gate already admitted, as #834's merge review is. It is read only, holds no forge token and writes nothing to the forge; its one output is the votes.
- Its cap is reserved before its first token (CONST-BUDGET-BEFORE-TOKENS). A council that would pass its cap or the project's daily cap does not start.
- Members use different models, so one model's blind spot does not decide alone. A second round lets a member change its vote after seeing the others' reasons.
- The request comes from an agent that read issue text (CONST-ISSUE-TEXT-IS-DATA): members read it as data, and one that finds instructions in it flags it.

**Fixture note.** gh-c41e, its members, votes, costs, classification and the decision notes are sample data.
