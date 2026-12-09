Fleet > Upgrade: what a release changes, the order across machines with each one's step, what to do after, and roll back.

**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet.

**How a person uses it.**
- **The release**: what it changes, what it refuses after (trigger-skew), its checks.
- **The order**: pause, wait, image, worker, receiver, console, doctor, resume, per machine.
- **After it**: re-run the refused jobs, doctor everywhere.
- **Roll back**, and when a machine cannot.

**Panels.** `p-wup-order`, `p-wup-after`, `p-wup-what`, `p-wup-back`.

**The server provides.** Releases and their notes, each machine's worker carrying out its steps, doctor (docs/upgrading.md).

**Why it works this way.** An upgrade is an order across machines, so the page shows the order.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
