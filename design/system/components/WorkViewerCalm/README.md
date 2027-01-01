What someone who looks along sees, calm: where is the work, and who do I ask?

**Built (#1734).** Home has its own order for a viewer, and every page of the console the same rule. As built, Sign out stands with their name in the sidebar, the page after an access was ended does not say who ended it, since no record does, and Pinned stays on Home. The line of reviews on Today comes with #1884.

**How a person uses it.**
- **Where the work is** leads, as six numbers. The lane is called Waits and has no purple: nothing here needs the person who looks.
- **Goals** are named by their day, with their marks, their slack and their counts.
- **Waits for ops or sam** names the people who can answer. Each line is a number, a kind and a time.
- **Today** draws the same bars, each with its run's id and no words. **Last 7 days** is the same as for everyone.
- **You look along** says what they see, what they do not see, and whom to ask for more.
- **The sidebar** has the same pages, without New task and Ask pi.
- **The link** opens one screen with one button. Opening it does nothing yet, so a chat app that looks at the link does not use it up.
- **A page that is not for them** says for whom it is, and never shows an empty page or an error.

**Panels.** `p-wvwc-work`, `p-wvwc-goals`, `p-wvwc-waits`, `p-wvwc-today`, `p-wvwc-week`, `p-wvwc-may`, `p-wvwc-door`, `p-wvwc-late`, `p-wvwc-tasks`, `p-wvwc-task`, `p-wvwc-shut`, `p-wvwc-states`.

**The server provides.** What a viewer reads today (`REQ-CONSOLE-SECURITY` (l)). New are the names of the people who can answer, who invited them, and a link that works for a day (#1734).

**Why it works this way.** Every calm card said in one tile what a viewer does not see, and none showed what is left. The build stops when a title, a goal's name or a word of a request is on this card.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
