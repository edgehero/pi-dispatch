Fleet > Add a machine: let it reach Valkey, the one step typed on the new machine, its first heartbeat, and the checks after it joins.

**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet.

**How a person uses it.**
- **1. Valkey**: listen on an address the machine can reach; the trust line: the address with its password opens the whole fleet.
- **2. On the new machine**: name, labels, its own folders, time zone; the one command, copied, because pi-dispatch is not there yet.
- **3. First heartbeat**: not seen, refused (NOAUTH), not seen after 2 minutes and why, joined.
- **4. After it joins**: version, image, time zone, triggers file, projects, model keys, dollar caps against the fleet.

**Panels.** `p-wha-valkey`, `p-wha-install`, `p-wha-wait`, `p-wha-checks`.

**The server provides.** Valkey's listen address, the host registry and heartbeats, doctor on the new machine (docs/multi-host.md).

**Why it works this way.** It draws how a fleet grows, which no card showed.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
