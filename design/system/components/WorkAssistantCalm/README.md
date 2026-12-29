Ask pi, calm: a talk, and what it wants to change.

**Built (#1717, part of #1675).** It took the place of WorkAssistantPage, on the same address. Its rules, and how it is built, are behind Which ones. For a viewer they are the page, since a talk is for operators alone.

**How a person uses it.**
- **The conversation** is in the middle. What pi proposes is a purple part in it with its button, and nothing changes before that.
- **The conversations** stand at the left, those that wait for you say so. On a phone they stand under it.
- **The Assistant**: its money today, its model, its machine, and how it is shown: a page, at the side or over a page.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wapc-list`, `p-wapc-chat`, `p-wapc-about`, `p-wapc-whole`, `p-wapc-over`, `p-wapc-rail`, `p-wapc-conv`, `p-wapc-state`, `p-wapc-never`, `p-wapc-who`, `p-wapc-on`, `p-wapc-setting`, `p-wapc-states`, `p-wapc-built`, `p-wapc-lists`.

**The server provides.** As before: the conversations of the person who is signed in, the Assistant's state, its hold of a day and what it spent of it.

**Why it works this way.** Twelve parts explained how it works beside the talk itself.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
