The one shell every page uses, and the parts pages are built from: the sidebar, the person menu, actions, the filter row, facts, steps and folds, status marks, the ? of a card head, lanes, a task card, and the rules for building a page.

**Built (#1356, #1325, #1449).** Every page of the console is drawn in this shell. Its status marks, the ? of a card head and its rule for a time came with #1325; the projects, the health dot and the one search with #1449.

**How a person uses it.**
- **The sidebar**: New task, Home, Tasks, Projects, Automations, then System (Runs, Fleet, Spend, Settings) with one health dot, Ask pi and the person. No pill bar, no section tabs as navigation, no Simple or Full switch.
- **The projects** (#1449): every project of the projects file under Projects, in the file's order, each with its open tasks (the lanes before Done); 0 where it has none, a floor (5+) where the lanes were read in part, ? where they were not. A name too long for its row ends in an ellipsis. A projects file that could not be read is one line in their place.
- **The health dot** (#1449): how many things are wrong with the machines, the number Home says, and it opens System. A read that failed makes it a floor (3+ problems). With none, and everything read, there is no dot.
- **The search** (#1449): one field for tasks, projects and runs. A run's id, a project's id or name and a task's number (acme/web#12, or a number only one task has) open that page; other words open Tasks as a list of what they find, with the projects of that name and the same search on Runs in a line under it. A viewer finds a task by its number alone.
- **The person**: the sidebar's foot opens a menu: who is signed in, as what and since when, whether this browser is remembered (a ring round the avatar), the theme and Sign out. After a fresh sign-in the shell offers once to remember the browser. A read-only console says so beside Live and in a banner under each head; a viewer reads, with no New task, no Ask pi, no action buttons and the operator-only pages left out.
- **Actions**: one primary a page; every write shows its preview first.
- **The filter row**: under the head of a page that lists runs or tasks, a search, the projects with the runs that ended in the last 24 hours, the outcome and the page's other selects, and Apply, kept in the address; on a phone Runs keeps the search and folds the rest behind Filters. Drawn here on the canvas, where a page puts it.
- **Facts, steps and folds**: what a task is, the steps it takes, and what is under the hood, folded.
- **The ? of a card head** (#1325): its popover, open and closed, with its rules. It holds the definition and one link to the docs page, lies over the card under its head, and is a `details`, as the person menu is, so it opens with no script; one name for all of them, so opening one closes the other. Escape and a press elsewhere close it too, which a `details` does not do by itself: the console's script does it, and without the script its own ? closes it. A text longer than 160 characters goes in it, refusal sentences excepted.
- **Status marks** (#1325), **lanes** (#1309) and **a task card**, as every page draws them.
- **Rules for building a page**: the card is the contract; only bundle.css and this kit; light and dark; done means it looks like its card.

**Panels.** `p-wsh-sidebar`, `p-wsh-person`, `p-wsh-actions`, `p-wsh-filters`, `p-wsh-facts`, `p-wsh-marks`, `p-wsh-help`, `p-wsh-lanes`, `p-wsh-task`, `p-wsh-rules`.

**The server provides.** Each part draws what its page reads. The shell itself reads the session (name, role, whether this browser is remembered, and when it signed in, which #1356 adds), the projects file and the work lanes for the sidebar's list, the Parked count for the Tasks badge, and the machines' problems for the health dot; all three are one read, kept for a moment, so no page reads more for them (#1449).

**Why it works this way.** One shell and one kit keep forty pages alike, and let a builder check a page against its card part by part. It replaces the Components group's Shell card and the pill bar #1257 drew.

**Added on 15 Dec.** The ? popover, open, with its rules, from #1325's carry-over item; the card's own long paragraphs moved behind one. The console draws it since #1325: on Home's Needs you, Tasks' Needs you, a project's Skills and a trigger's steps.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
