The central lists, Projects > Lists (`/projects/lists`): a roadmap that is no one project's, such as Launch across web, api and billing.

**Built:** the central lists' console half (after #1332, their backend) built the Lists tab: every list, the chosen one's board with its Move menu, drag and Undo, Not on the list, a project that left it, what it says and what changed; and a list's header row on the fleet's Timeline. The fleet chat's list tools come with another change.

**How a person uses it.**
- **Lists**: every declared list with its name, its id, its projects and its Now limit, and a note where a project left it. Choosing one draws it whole below; the address names it (`?id=launch`), else the first. **Add a list** previews and confirms a new one: an id, a name, up to 10 projects projects.json names, its goals and Now limit if wanted, and whether its projects' jobs and residents may move and pin its items (ticked unless you untick it; a list that is off is noted on its row).
- **The lanes**: Now, Next, Later and, folded, Not planned, as a project's Roadmap tab draws its own, each item by its project and its short reference, with its marks (a pull request, pinned by you, blocked on the forge). No title: a list's items are its projects' facts, which hold no issue text.
- **Moving**: drag an item to another lane or to a place in its own, or use its Move menu (the way on a phone, where there is no drag). Each move applies at once, with a line above the lanes that says it and its Undo; a move past the Now limit shows its preview first. Pin and Unpin preview and confirm.
- **Not on the list**: the open items of its projects that no lane holds, each with Add to Now, Next or Later. A new list starts empty, so its items come from here.
- **A project that left**: when projects.json no longer names one of its projects, the list leaves it out and says so until the list is next changed.
- **About this list**: its id, projects, Now limit, goals and whether its projects' jobs and residents may move and pin its items. **Change the list** previews and confirms a new name, projects, goals, limit or that switch; **Delete the list** takes its lanes, pins and log with it.
- **What changed**: the list's own log, newest first: who moved what.
- **No list yet** says what a list is and how to declare one. **As a viewer**, the same lanes and none of the controls.

**Panels.** `p-lists`, `p-list-lanes`, `p-list-about`, `p-list-changes`, `p-lists-empty`, `p-lists-viewer`.

**The server provides.** Every declared list from Valkey, with any project projects.json no longer names left out and noted; the chosen list's lanes, pins, log and its projects' open items from their last reads. The page's read writes nothing: the note is stored by the list's next confirm.

**Who sees what.** Operators read the goals and change everything here, on a console that takes changes. Viewers read names, projects, lanes, pins and references; the goals are shown to operators. An agent's token reads ids, projects, limits and lanes by reference, never a list's name or goals.

**Why it works this way.**
- A list is declared in Valkey, never in projects.json, whose writer would wipe a key it does not know.
- The board is a project's board: the same moves, the same rules (open items only, pins hold, the Now limit) and the same Undo, so a list asks for nothing new.
- A list's Now starts nothing: drive stays per project, so an item is started only from its project's Now.
- Its projects' jobs and residents may be kept from a list (#1346) while people, operators' agents and the fleet chat still move its items: a list can show several projects' work in one place without those projects' agents reordering it.

**Fixture note.** web, api, billing and docs come from the fixture. The lists, their items, goals and every time are sample data.
