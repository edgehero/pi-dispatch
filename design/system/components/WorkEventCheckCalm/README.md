Automations > Check an event, calm: if this happens, what does pi do?

**Built (#1711), by the rules of #1675**, at `/automation/check`. It took the place of the card of #1359. Where the console differs: every field a described event can have stands in the one form and shows when the event asks for it; This one never runs is there only when one does; Every check opens in place, under the ones that count; the button beside what says no is a link to the page that changes it, and one more step asks whether a machine has room.

**How a person uses it.**
- **If this happens**: four fields. Nothing is sent and nothing starts.
- **Then this starts**: the automation, and what a run would meet, in the order the worker asks. Green is fine. The first that says no is red and has its button. What comes after it is not drawn.
- **Why not the others**: a reason for each in a few words.
- **This one never runs**: an automation whose own settings stop it, with the one button that helps.
- **The rest of it**: a whole triggers file, what a real event must also pass, and what other events ask for.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wecc-form`, `p-wecc-others`, `p-wecc-then`, `p-wecc-never`, `p-wecc-rest`, `p-wecc-formall`, `p-wecc-meet`, `p-wecc-all`, `p-wecc-file`, `p-wecc-results`, `p-wecc-checks`, `p-wecc-states`, `p-wecc-viewer`.

**The server provides.** The receiver's own filters over the triggers file, with no delivery, and the limits, windows and machines as they are now (#1325, #1359).

**Why it works this way.** It showed 30 rows of what a run would meet, most of them fine.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
