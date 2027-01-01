A project's Settings, calm: what needs a look, what pi may do here, what it may spend, and what it does not ask again.

**Built (#1709), by the rules of #1675**, at `/projects/<id>/settings`, with a page for each section: `/council`, `/answers`, `/health`, `/money`, `/kinds`, `/secrets` and `/repositories` under it. It took the place of the card of #1363, whose anchors still open what took their part. Where the console differs: a size is suggested for memory and for CPUs, so its button names both; an answer keeps the choice's key behind its words, as pi is given it; the form of a section stands under its own button, and every preview opens under what asked; the logins of a project (WorkLogins) stand on Money and size. **Not built yet: #1876**, the switch Any site.

**How a person uses it.**
- **Needs a look** leads: what a setting could do better or what went wrong, each with its reason and one button. It is not there when all is well.
- **What pi may do here**: six switches, each with what it does. Off applies at once with an Undo; one that lets pi do more opens a preview.
- **Any site (#1876)** is the last of them, and off from the start. Its preview is drawn on WorkNetworkCalm: what opens, what its jobs hold, what stays shut. Only a person turns it on, and pi never asks for it.
- **What it may spend**: what was paid this week of its share, then a day, jobs at once, jobs a day and the size of a job. Change opens Money and size.
- **What pi does not ask again**: the answers kept for the whole project (#1568), each with its question.
- **The other settings**: Council, Health targets, Kinds of work, Secrets and network, Repositories. Each line says what it is for and how it stands, and opens its section.
- **A section** has an address of its own under `/projects/<id>/settings/` and the list of sections beside it. This card draws each one opened, under the line; the council has a card of its own (WorkProjectCouncilCalm).
- **What its runs load** stands on the project's tab Runs, whose page is WorkProjectRunsCalm. It is drawn last on this card, with its states.
- **On a phone** the page is the list, and a section has one link back.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wpsc-look`, `p-wpsc-may`, `p-wpsc-spend`, `p-wpsc-kept`, `p-wpsc-rest`, `p-wpsc-kept-open`, `p-wpsc-health`, `p-wpsc-kinds`, `p-wpsc-money`, `p-wpsc-secret`, `p-wpsc-repos`, `p-wpsc-states`, `p-wps-loads`, `p-wps-loads-incomplete`, `p-wps-loads-same`, `p-wps-loads-none`.

**The server provides.** projects.json, the scoped limits, the allocation plan, the secret bundle, the answers kept for the project, the health targets and their measurements, the requests refused by the egress log, each run's peak memory, and what each run's record says it loaded.

**Why it works this way.** Settings was one page of 14 panels over six screens, and the council took the first two and a half. A person opens it to change one thing, and had to scroll past the rest to find it.

**What left the page**: what its runs load, and its runs and triggers of 24 hours, are reports and no settings. They stand on the project's Runs. What needs a look of them stands here. The change as a call, to copy, is on the preview of that change.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
