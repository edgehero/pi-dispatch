A machine's disk: what fills it, what pi-dispatch may remove, and what it does by itself before the disk is full.

**Built by #1361** (#1422): the disk itself on a machine's page, what it does by itself and its numbers on that machine's Settings.

**How a person uses it.**
- **How much is free** leads, with one bar to scale: other files, what pi-dispatch keeps, what it may remove, and free.
- **A table** says for each kind what it uses, what may go, and why the rest stays.
- **Free space now** opens a preview that names what goes. It has no undo: what is needed again is built or pulled again.
- **What it does by itself**: the daily sweep, cleaning up at once below 15% or 30 GB free, and no new job below 5% or 10 GB, whichever is less for each disk. Jobs start again by themselves a quarter above that, at least 2 GB. The numbers can be changed.
- **Every state**: cleaning up, no new job starts, nothing left to remove, Docker did not answer, not read, on the other pages, as a viewer.

**Panels.** `p-wdk-now`, `p-wdk-preview`, `p-wdk-alone`, `p-wdk-states`.

**The server provides.** Each machine's free space where pi-dispatch writes and where Docker does, the split by kind with what may go, and whether it holds new jobs back (#1422).

**Why it works this way.** A full disk stopped a machine for two hours, and most of what filled it was old job images and build cache that nothing used. A person should hear of it only when pi-dispatch has nothing left to remove.

**It is one part of a machine's page**, not a page of its own: `p-wdk-now` stands in WorkHost beside its room, and `p-wdk-alone` in WorkHostSettings, since its numbers are set there.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
