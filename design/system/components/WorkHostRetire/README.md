Retire or rename a machine: what is still bound to it with a choice each, the steps of retiring, a rename, and a machine that went away.

**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet.

**How a person uses it.**
- **Still bound**: jobs on its own queue, recoveries, always-on automations, kept workspaces, automations that name it, subscriptions it owns; move or cancel each.
- **Retire**: pause, wait, stop and uninstall services, remove its queue and paused flag.
- **Rename**: what moves and what keeps the old name.
- **Went away**: late beat, gone, row not read, two machines with one name.

**Panels.** `p-whr-bound`, `p-whr-gone`, `p-whr-steps`, `p-whr-rename`.

**The server provides.** The registry, each machine's queue and paused flag, residents' leases, kept workspaces, run records (panels/host.mjs).

**Why it works this way.** A machine leaves cleanly only when everything bound to it has somewhere to go.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
