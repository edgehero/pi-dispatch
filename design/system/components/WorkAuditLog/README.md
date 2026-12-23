Settings > Audit log: what people did and what the always-on automations did, on every machine, in one list.

**Planned (#1382).** Not built. Today this page reads the console's own log alone. What an always-on automation did stands on its own page, and only in a console on its machine.

**How a person uses it.**
- **One list, newest first**: when, who, what, and who kept the row. Everything, People (agent tokens among them), or Always-on.
- **Kept by** says it on each row: the console's chain with the row's number, or the machine. The chain vouches for its own rows alone, and one sentence above the list says so.
- **A message, from start to end**: sent, delivered, answered, each with its machine. The words are never in the log.
- **On the automation's own page** the same rows show in any console, not only on its machine.
- **Every state**: a machine is silent, a machine is older, the chain is broken, older than 35 days, nothing matches, Export, as a viewer.

**Panels.** `p-wal-log`, `p-wal-message`, `p-wal-own`, `p-wal-states`.

**The server provides.** The console's own hash-chained log, and a copy of each worker's resident audit rows with their machine, for 35 days (#1382). Ids, names, times and digests, never a text.

**Why it works this way.** Who told this automation what was in two files on two machines, and this page answered half of it. One list answers it, and does not claim more for a row than its chain can.

**35 days is a proposal**, the time a message is kept. The issue only asks for a bound.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
