One fault stops several jobs, calm: what broke, and what do you want to do about it?

**Built (#1719), by the rules of #1675**, at `/parked/fault`, behind its request on Needs you and on Home (`admin/src/console/panels/fault.mjs`). It took the place of the card of #1580, whose anchors still open what took their part. Where the console differs: its answers are choices without a box for words of your own, since nobody reads words about a machine; the tasks that went to another machine are not counted, since no record says it; the picture has no larger version of itself.

**How a person uses it.**
- **The request** follows the rules of every request: the purple ground, its mark, the machine it is about, a picture, what changed just before, each choice with what it does, and what happened. It is about a machine and not about a project, so the machine stands in the place of the project.
- **The picture** has a line for each machine. A person sees in one look that mini1 stopped just after the change, and that mini2 works.
- **If you do nothing** says what it costs to wait, and when pi-dispatch tries again by itself.
- **What waits**: the tasks in the order in which they go on, the one that tries first on top.
- **When a job gets through** is what follows, in four steps. Nobody has to press Retry for a single task.
- **When it steps in**: the three numbers. Change opens them.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wflc-ask`, `p-wflc-waits`, `p-wflc-then`, `p-wflc-set`, `p-wflc-rest`, `p-wflc-well`, `p-wflc-share`, `p-wflc-where`, `p-wflc-setall`, `p-wflc-states`.

**The server provides.** The last runs with their reason, machine, model connection, automation and forge, the held jobs, and what changed before the first stop (#1580). The picture is drawn from the runs of each machine, which pi-dispatch keeps.

**Why it works this way.** It had its own look: a red mark on white, three boxes of facts, and the story beside a preview that nobody had opened.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
