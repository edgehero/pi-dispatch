Fleet > Upgrade: the order with each machine's part of it, what is left after it, the release, and roll back.

**Built by #1361**, part of #1352. Every step is a button with its preview, carried out by the machine's own worker (#1293). A command stands only where pi-dispatch is not on the machine yet, or where no button could work.

**How a person uses it.**
- **The order**: pause, wait, one machine at a time, resume; a row a machine with its image, services, console and doctor. Stop it, Go on, End it and resume.
- **After it**: the jobs refused for want of a field, to run again; what this upgrade left to a person; and the five things that always stay a person's.
- **The release**: one exact version and which machines, then what is open, who began it and what was paused before it.
- **Roll back**: one machine at a time, and why one cannot now.

**Panels.** `p-wup-order`, `p-wup-after`, `p-wup-what`, `p-wup-back`, `p-wup-start`, `p-wup-left`, `p-wup-states`.

**The server provides.** The upgrade's record in Valkey, the host registry, each machine's worker carrying out its steps, doctor, run records (docs/upgrading.md).

**Why it works this way.** An upgrade is an order across machines, so the page shows the order.

**Changed when it was built.** A row a machine and not a column, so ten machines fit. What a release changes is a link, since the console does not hold release notes. `p-wup-start` and `p-wup-left` are the card's: the page draws them as The release and After it, in place.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
