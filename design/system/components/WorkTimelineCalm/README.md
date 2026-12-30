Projects > Timeline, calm: when is what done, and what does it wait for?

**Built (#1720), by the rules of #1675**, at `/projects/timeline` (`admin/src/console/panels/projects-timeline.mjs`). It took the place of the card of #1363, whose anchors still open what took their part. Where the console differs: the key has one entry more, for a task whose days are an estimate since the flow gave no forecast yet; and it says that a day of waiting takes one from a goal only where the goal's last day hangs on that task. Since #1723 a goal that is completed or proven is a check, and a task's goal stands behind its bar with the mouse or the keyboard on it. A task without one that another goal's task waits for has no goal of its own, and the words stand over the bar where neither side has room.

**How a person uses it.**
- **Every project** has its tasks by title, never by number: at most four, those that need you or stand on the way to a goal first, and how many more. A bar is solid until now and dashed after it.
- **What a bar waits for** stands behind it in words. The arrows are behind Every link between tasks: with ten tasks they crossed each other.
- **Which goal it is for** stands behind the bar in the place of those words, with the mouse or the keyboard on the task (#1723). Its goals stay on top, the rest steps back. On a goal its tasks stay. Without a mouse the goal is on the task's own page.
- **Your answer moves these**: each question with what it holds up.
- **Will the goals make it?** Each goal with its days of slack, and what takes from them.
- **On a phone** the title stands above its bar.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wtlc-chart`, `p-wtlc-you`, `p-wtlc-goals`, `p-wtlc-rest`, `p-wtlc-over`, `p-wtlc-links`, `p-wtlc-path`, `p-wtlc-with`, `p-wtlc-blocked`.

**The server provides.** Each roadmap with its forecast, the forge's last read with what blocks what, the goals with their path and slack, the central lists, what waits for a person, and the titles pi-dispatch keeps, an operator's alone.

**Why it works this way.** It had 21 bars with numbers, 12 signs in its key, and arrows across the words.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
