An always-on automation > Messages, calm: what did we say, and did it answer?

**Built (#1712, part of #1675).** It took the place of WorkResident, on the same address. The old parts open from The rest of it.

**How a person uses it.**
- **With people** is a talk: yours at the right, its answers at the left, and the box under it. Preview opens before anything is sent. Withdraw takes back one that is not answered.
- **With other automations**: what did not arrive leads, with the button that helps. Then the newest ones, both ways.
- **Not delivered**: refused, withdrawn or ended without an answer, each with why.
- **What it read**: each issue its worker fetched for it, against its limit of an hour. What was refused has its button. The texts open as it got them.
- **The rest of it**: who is told, who may message it, and how many it may send.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wrmc-talk`, `p-wrmc-other`, `p-wrmc-not`, `p-wrmc-read`, `p-wrmc-rest`, `p-wrmc-all`, `p-wrmc-send`, `p-wrmc-states`, `p-wrmc-roles`, `p-wrmc-texts`, `p-wrmc-told`.

**The server provides.** As before: its messages with their answers, the hour of reads, and who names it.

**Why it works this way.** It was one list of eight, with a message that never arrived between two that did.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
