The API credit a plan includes: used when the plan is full, counted apart, and never more than the amount.

**Planned (#1606).** Not built. Today a job waits for the reset when its plan is full, and the API credit the plan includes stays unused.

**How a person uses it.**
- **Spend gets a third number**, Included credit, beside Paid and On plans. The three are never added up (#1457).
- **The plan first, then its credit, then wait.** The line says which of the three pays for the next job. After the reset, jobs are on the plan again.
- **One amount for each login**: every plan gives another amount, on its own day, and some give none. A job spends only the credit of the login it runs on. Two logins never share a key.
- **Add the included credit** takes a login, its amount, when it renews, the name of a key in Secrets and who may use it. No amount is filled in, and a person confirms that auto-reload is off.
- **On an automation** it is one switch. Without dollars a run it can't be on, since nothing would fit in what is left.
- **What it says**: a run names the credit, and a job in line says whether it is used up, too small for its limit, or not set up.
- **Every state**: not set up, two jobs at once, used up sooner than counted, a new cycle, a key that does not work, a lower amount, a plan without credit, a changed plan, the same key twice, a team plan, Google AI Ultra, an older machine, from the Assistant, as a viewer, a read-only console.

**Panels.** `p-wpc-spend`, `p-wpc-order`, `p-wpc-each`, `p-wpc-set`, `p-wpc-cant`, `p-wpc-auto`, `p-wpc-says`, `p-wpc-starts`, `p-wpc-states`.

**The server provides.** Each connection's own credit (amount, monthly or yearly renewal, the key's name, who may use it), what pi-dispatch's own jobs spent and set aside this cycle, and why a job waits (#1606). The provider offers no read of what is left.

**Why it works this way.** That credit is paid for already, and unused it is gone at the end of the cycle.

**pi-dispatch can't see what other tools spend from it, and can't stop a bill at the provider.** The card says both where a person sets it up.

**Two proposals of this card**: in a pool, a full plan's model stays in the draw while its credit lasts. With a list of logins (#1605), every plan in the list goes first, then their credits in the same order.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
