One request with every part open and numbered (#1232): who writes each part, its bounds, and who sees it.

**Planned:** #1239 builds it. Decided on #1232, 5 Dec.

**How a person uses it.** It is the reference for the request card. The numbers match the legend: 1 priority, 2 in short, 3 why it came to you, 4 what it blocks, 5 the recommendation, 6 the choices, 7 details, 8 links, 9 the council's votes, 10 what pi-dispatch checked.

**Panels.** `p-anatomy-request`, `p-anatomy-legend`, `p-anatomy-safe`.

**The server provides.** As ParkedRequests.

**Who sees what.** As ParkedRequests: the legend's last line says it per part.

**Why it works this way.**
- Details are accordions so a long request stays one screen: the decision sits above them, and the evidence is one click down.
- Links show their host beside the label, so a label cannot hide where it goes. The console never fetches a link.
- Agent text is plain text: no markup, no links inside it. Links go in links, where they are checked.

**Fixture note.** As ParkedRequests.
