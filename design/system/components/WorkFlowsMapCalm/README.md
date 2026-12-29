Automations > Map, calm: what starts what, and is anything missing?

**Built (#1711), by the rules of #1675**, at `/automation/map`. It took the place of the card of #1359. Where the console differs: the whole map is at `/automation/map?view=drawn`, with no zoom; The map found shows three and says how many more; where every skill was read and found it says so in a line; past 14 rules it shows twelve, and each group says how many more.

**How a person uses it.**
- **The map found** leads: a skill that is not there, a call to nothing, a skill that nothing starts.
- **What starts what**: a line for each rule, from what starts it to its skill and what that chains to, with its runs and what they paid. Red is not there. An outline is switched off or over.
- **Map and List** and **Full paths** stay. A line opens the automation's part, with its schedule, its runs and its button.
- **On a phone** a line wraps, and nothing scrolls sideways.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wfmc-look`, `p-wfmc-map`, `p-wfmc-one`, `p-wfmc-drawn`, `p-wfmc-key`, `p-wfmc-find`, `p-wfmc-not`, `p-wfmc-list`, `p-wfmc-viewer`, `p-wfmc-states`.

**The server provides.** The triggers file, the skills of each folder at its newest commit, and the run records of 30 days (#1359).

**Why it works this way.** A map with lines across the page needed a zoom and a key of 14 signs. Most rules start one skill, and that is a line.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
