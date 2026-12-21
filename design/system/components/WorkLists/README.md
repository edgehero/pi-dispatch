Projects > Lists: lists that span projects, the chosen list's lanes, what changed and who may move its items.

**Built (#1363).** Projects > Lists at `/projects/lists` (`?id=` names the list), in these panels and this order, with the old RoadmapLists card's controls: each item's Move behind its round button (To the top, Up, Down, To the bottom, each other lane, Pin or Unpin) and the board's drag, Not on the list and About this list (its id, Now limit, goals and Delete the list) folded under the lanes, Add a list folded under the table, and Change the list folded under Who may move its items. An item a run waits on carries the mark; its other marks (blocked, pinned, its open pull request, a pull request, not open) stand under it. As built it draws otherwise: the lanes stand four in a row where each has 160 px, else as many as fit, and one under another on a phone; a line under them says a list's Now starts nothing; What changed says each change as a project's roadmap does ("Next to Now"), by who and when, with Undo on the newest line of an item still where that change put it; Who may move its items says that a person's pin holds, where this card says a person's move wins for 7 days, which no rule keeps; and the Projects views keep today's tabs, All projects, Timeline and Lists.

**How a person uses it.**
- **Lists**: each with its projects and Now limit; Add a list after a preview.
- **The chosen list**: Now, Next, Later, Not planned; items by project and reference only; drag or Move, each with Undo.
- **What changed**, and **who may move its items**: its projects' jobs and always-on automations (#1346).

**Panels.** `p-wl-lists`, `p-wl-board`, `p-wl-changed`, `p-wl-who`.

**The server provides.** Central lists and their moves (#1332, #1346), projects.json.

**Why it works this way.** It keeps RoadmapLists whole: a roadmap that is no one project's.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
