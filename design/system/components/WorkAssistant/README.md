The assistant beside the board: it says what is going on, and turns a sentence into an automation, shown as a preview.

**Proposed (#1352).** Not built. It builds on #1309 (work records and lanes), #1294 (a new issue from a board) and #1292 (the fleet chat across the console). The assistant is the fleet chat (#1191, #1292), renamed.

**Built ahead of it (#1242)**, in today's fleet chat: a council's changes, `p-wa-mandate`. There the button reads Review and confirm, since the chat's one preview opens on a page.

**How a person uses it.**
- **What is going on?** pi answers in two sentences, lists the tasks that need the person, and offers the next action.
- **Every Monday, update the dependencies in billing.** pi drafts an automation: when, where, what pi does, its limit, its first run and what it writes. **Confirm** writes it; **Change** edits it.
- **What a council may decide** (#1242): "let the council decide roadmap moves on api" widens its mandate, so a card shows what it adds and waits for **Confirm**; "stop it deciding raises on web" narrows it, so it applies at once, with **Undo**. No tool adds security, or money over a cap. "Write down for api that I decide anything customers pay for" drafts the person's decision notes on the same card, with the text in full; they are theirs once confirmed.
- **Try** suggests questions. The foot says each change is a preview first, and that one that only sends the person more applies at once.

**Panels.** `p-wa-board`, `p-wa-chat`, `p-wa-preview`, `p-wa-mandate`.

**The server provides.** What the fleet chat reads today (#1292): every section, the page in view, and the console's actions it writes through, each with its preview.

**Why it works this way.** A person who does not know where something lives can say it. The preview teaches where it lives.

**Added for #1242.** The mandate changed from the chat, from the carry-over list.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data. Trigger 13 is sample data.
