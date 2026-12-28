Automations > Check an event, calm: if this happens, what does pi do?

**Planned (#1675).** Not built. It takes the place of WorkEventCheck once it is, on the same address, and that card goes.

**How a person uses it.**
- **If this happens**: four fields. Nothing is sent and nothing starts.
- **Then this starts**: the automation, and what a run would meet, in the order the worker asks. Green is fine. The first that says no is red and has its button. What comes after it is not drawn.
- **Why not the others**: a reason for each in a few words.
- **This one never runs**: an automation whose own settings stop it, with the one button that helps.
- **The rest of it**: a whole triggers file, what a real event must also pass, and what other events ask for.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wecc-form`, `p-wecc-others`, `p-wecc-then`, `p-wecc-never`, `p-wecc-rest`, `p-wecc-formall`, `p-wecc-meet`, `p-wecc-all`, `p-wecc-file`, `p-wecc-results`, `p-wecc-checks`, `p-wecc-states`, `p-wecc-viewer`.

**The server provides.** What WorkEventCheck has today.

**Why it works this way.** It showed 30 rows of what a run would meet, most of them fine.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
