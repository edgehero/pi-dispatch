Home, calm: what needs you, whether the goals are on time, and today.

**Built (#1706, #1724, #1734), by the rules of #1675**, at `/`. It took the place of WorkHome. As built, a goal's slack and subgoals are as Goals draws them today, a machine that does not answer has its button on System, and Home before the first task has the one line of WorkFirstRunCalm. **Not built yet (#1884)**: on Today, the line of reviews, one line for the requests that wait, and the number of runs that had no room.

**How a person uses it.**
- **One sentence** under the greeting: the goal that ends first, and what it needs from you.
- **What should pi do next?** is one line to type in. It takes the sentence to New task, where you write the rest or let pi draft it.
- **Needs you**: the first request, to answer here: what it is about, what pi suggests and why, the choices and your own words. What it holds up stands above it. Details opens it whole. Two more are lines that say what they are about, the rest a number.
- **Goals**: each with its day, the projects that work toward it, its slack, a mark for each subgoal and how many are proven. Under them the two subgoals whose day comes first, with their project, and a goal that was completed and is not proven yet.
- **Where the work is**: the six lanes as numbers. Needs you is the number of the sidebar, everything that waits for a person, so there are never two.
- **Today**: what ran and what is next, as bars. **The reviews of a project** have a line of their own under its other runs, with that word beside it, and in teal, a colour that nothing else has (#1884). One at work reaches the line of now, and one that failed is red. Every run at work has a line, the questions that wait share one, and what has no room is a number beside the project, such as 3 more, which opens them. The ? says what each colour is. What pi did opens the same as a list. In the morning it opens on the night: from when you were last here, at least 3 hours and at most 24, with what was merged, what failed, and a goal that was completed or proven (#1724). Under it, what a session answered for you today, with the way to each and Stop (#1736).
- **Pinned**: each pinned page or file as a small picture with its name, the first three on a phone. Who pinned it, how long it stays and Unpin are on hover, and on All kept pages. One that is gone says so.
- **pi suggests**: the first one with its reason, to try here, and the others as lines. On a phone those are a number.
- **Last 7 days**: what was merged each day, and what was paid.
- **All that is fine says nothing.** The problems stand beside System in the sidebar.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-whc-you`, `p-whc-goals`, `p-whc-work`, `p-whc-today`, `p-whc-pins`, `p-whc-tips`, `p-whc-week`, `p-whc-busy`, `p-whc-states`.

**The server provides.** What Home has today. The order of Needs you by how many goals a request holds up (#1674).

**Why it works this way.** Home had 12 panels and 1,650 words over five screens, and said six times what needs a person. The first drawing had three panels, and the owner found it too clean. So what came back is what a person reads at a glance: numbers, bars and pictures. #1675 names where each panel goes, so nothing is lost.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
