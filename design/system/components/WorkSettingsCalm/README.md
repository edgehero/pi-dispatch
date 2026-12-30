Settings, calm: is everything connected, and does it tell me when it should?

**Built (#1717, part of #1675).** It took the place of WorkSettings, on the same address. The defaults, pauses and limits it had are at `/settings/defaults` until WorkDefaultsCalm is built. The switches hold for every machine, and its script stays where it runs. The one for a task you asked about came with #1724. A machine with an earlier worker is named, since it does not listen to them. The one for a machine that goes away came with #1734; the one for a late task comes with its own work (#1699). The buttons for tools are the ones this release knows.

**How a person uses it.**
- **Connected**: every connection on a line with whether it works. What is wrong is red and says what. A line opens its form.
- **Kept safe**: the last backup, who may sign in, the secrets, the audit log (#1382), with Back up now and Restore.
- **When it tells you** (#1326), with a machine that goes away while work waits for it (#1734), and **How it works for you** (#1325) are switches, changed where they stand.
- **Tools pi can use** (#1323): what is on, and three more to add in one press.
- **The rest of it**: the defaults for every job, what jobs hold (#1311), updates, reach per machine, deliveries, limits.
- **Search** finds a setting by its name, wherever it is set: for everything, a project or an automation.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wsec-con`, `p-wsec-safe`, `p-wsec-tell`, `p-wsec-gen`, `p-wsec-tools`, `p-wsec-rest`, `p-wsec-find`, `p-wsec-g`, `p-wsec-notify`, `p-wsec-int`, `p-wsec-conn`, `p-wsec-backup`, `p-wsec-logins`, `p-wsec-states`.

**The server provides.** As before: the settings of this deployment, its connections and machines. New: a search over the settings, switches for what is told, and one line each for the last backup, who may sign in and the audit log.

**Why it works this way.** Nine sections in a side list, each a page, so nobody saw at once that a sign-in had ended.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
