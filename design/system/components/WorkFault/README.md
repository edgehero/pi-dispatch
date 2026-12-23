One fault, one request: several runs stop for the same cause, so pi-dispatch starts no more jobs there, asks once, and starts the tasks again after the fix.

**Planned (#1580).** Not built. Today each job that stops for a fault is tried again and then fails for good, each on its own task, and the next jobs in line still start.

**How a person uses it.**
- **One request, whatever waits.** It leads with what the stopped runs share, what the machine or the provider said, how many tasks wait and what it cost.
- **What changed just before** is the first clue: what was set, upgraded or edited between the last run that completed and the first that stopped.
- **It tries by itself**: the doctor's free checks, then one job, after 30 minutes and then every hour. Try one job now does it at once.
- **When it works again**, every task goes on in its old order, uses no round, and the request closes. Nobody touches a task.
- **Only what is broken waits**: a machine, a plan or a key, an automation, or a forge. A mixed pool draws another of its models, and another machine takes what it may.
- **Let jobs go on** is there for a person who knows better.
- **Every state**: one task fails alone, never a fault, the doctor found it, a plan is used up, nothing changed before it, a secret can't be read, two faults, being tried, it came back, a read-only console, as a viewer, switched off.

**Panels.** `p-wfl-ask`, `p-wfl-night`, `p-wfl-well`, `p-wfl-tasks`, `p-wfl-share`, `p-wfl-set`, `p-wfl-where`, `p-wfl-states`.

**The server provides.** The last runs with their reason, machine, model connection, automation and forge; the held jobs; the provider's message, scrubbed and at most 500 characters; the audit rows and upgrades between the last good run and the first stopped one (#1580).

**Why it works this way.** In one night 17 runs of 8 tasks stopped for one cause, and it came to a person as 7 requests. The person has one thing to do, so there is one request.

**It adds no page.** It is a request like any other, on Needs you, of the kind Do (#1573). The three numbers are proposals: three in a row, a try after 30 minutes, then every hour.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
