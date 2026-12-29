An automation's History, calm: how did its runs go, and will the next one?

**Built (#1710), by the rules of #1675**, at `/automation/triggers/<row>/history`. It took the place of the card of #1359. Where the console differs: Start it on an issue opens on its line; a deleted automation's lines are pasted back at `/automation/triggers/new?starts=json`; a machine that differs says so in words, and its page and Settings, Updates hold what puts it right, with no button for it here; what an agent token may do is in its policy, not on this page.

**How a person uses it.**
- **The last 24 hours** and **Its runs**, as Runs draws them, for this automation alone.
- **In line**: what waits and for what, with Cancel. Start it on an issue makes a task for it, and a schedule has Fire now there.
- **What its jobs get**: a line for each machine, that says whether a job there gets what the automation says. All 8 kinds opens the table.
- **The rest of it**: merging and its record, schedule and Fire now, what a job in line keeps when you change it, a sandbox, and Delete.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wahc-day`, `p-wahc-runs`, `p-wahc-line`, `p-wahc-gets`, `p-wahc-rest`, `p-wahc-fire`, `p-wahc-all`, `p-wahc-gstates`, `p-wahc-grefused`, `p-wahc-schedule`, `p-wahc-firenow`, `p-wahc-fireconf`, `p-wahc-health`, `p-wahc-other`, `p-wahc-else`, `p-wahc-merge`, `p-wahc-before`, `p-wahc-delete`, `p-wahc-delconf`, `p-wahc-back`, `p-wahc-viewer`, `p-wahc-agent`, `p-wahc-states`.

**The server provides.** The run records, the queue and each machine's last doctor run (#1359).

**Why it works this way.** The table of what each machine gives took more room than the runs.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
