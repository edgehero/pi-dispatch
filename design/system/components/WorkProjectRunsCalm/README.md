A project's Runs, calm: how did it go here, and is it the same on each machine?

**Planned (#1792).** Not built. The page of today stays until it is.

**How a person uses it.**
- **The last 24 hours** is one bar, as on Runs. A part opens its runs.
- **Every run** by the title of its task, newest first, with why it failed or what it asks. Filter them in Runs opens Runs with this project chosen.
- **What started them**: a bar for each automation.
- **What they load** is one line while it is the same on each machine, and a second for the one that differs. All of it opens the table that stood here.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wprn-day`, `p-wprn-list`, `p-wprn-who`, `p-wprn-load`, `p-wprn-rest`, `p-wprn-loads`, `p-wprn-part`, `p-wprn-same`, `p-wprn-none`, `p-wprn-states`.

**The server provides.** As today: the project's records of 7 days with what each run loaded, its triggers of 24 hours, and what waits in line (#1363).

**Why it works this way.** The page was a table of eight columns with 53 rows, the same as Runs has. Its two other parts were drawn at the end of WorkProjectSettingsCalm, under the page.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
