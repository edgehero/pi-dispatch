A machine's Settings: identity, room, venues, folders, image and keys, the network proxy, services and the requests its worker carries out.

**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet.

**How a person uses it.**
- **Identity**: name with Rename, description, labels (#1321), time zone.
- **Room**: slots, memory and CPU budget, what is kept for always-on automations.
- **Venues**: default and floor; Check for real.
- **Folders and retention**, and whether a folder is shared.
- **Image and keys**: pull an image, model keys on this machine, subscriptions it owns.
- **Network proxy**: Start, Reload the rules, Take the new rules.
- **Services**: worker, receiver, proxy, doctor; the worker's log.
- **Requests**: sent, taken, done, refused, no answer.

**Panels.** `p-whs-ident`, `p-whs-room`, `p-whs-venues`, `p-whs-folders`, `p-whs-requests`, `p-whs-services`, `p-whs-proxy`, `p-whs-image`.

**The server provides.** Each machine's own settings and .env, read and written by its worker on request (#1293, #1321), the registry, doctor.

**Why it works this way.** Per-machine settings live with the machine, so a person changes build3 without a terminal on build3.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
