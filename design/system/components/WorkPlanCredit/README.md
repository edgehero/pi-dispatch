The API credit a plan includes: used when the plan is full, counted apart, and never more than the amount.

**Built by #1606 and #1751.** Spend has its number, its order and each login's credit (`panels/spend-credit.mjs`), Connections sets one up (`panels/plan-credit.mjs`), and an automation's Edit tab has the switch (`panels/automation-login.mjs`). What every state says is the engine's own answer (`admin/src/login-reach.mjs` asks it).

**How a person uses it.**
- **Spend gets a third number**, Included credit, beside Paid and On plans. The three are never added up (#1457).
- **The plan first, then its credit, then the next login, then wait (#1751).** One row says which of them pays for the next job, the same on every page. Paid extra usage is a step more, right before wait, only where a person turned it on. After the reset, jobs are on the plan again.
- **One amount for each login**: every plan gives another amount, on its own day, and some give none. A job spends only the credit of the login it runs on. Two logins never share a key.
- **Add the included credit** takes a login, its amount, when it renews, its key and who may use it. No amount is filled in, and a person confirms that auto-reload is off. **Next on** is the day the provider's page shows, a day earlier only where your clock is ahead of UTC. The key is sealed to the login's machine and is never shown again.
- **When it closes**: until the next cycle where the provider says it is used up, for 15 minutes to 6 hours after a refusal that may pass, and until a person sets the count after a backup or where the count is not known. In the first 48 hours after a renewal what the last cycle spent still counts.
- **What it can't pay**: a model without a price, and a second start of a run that used tools on the credit.
- **On an automation** it is one switch, on from the start (#1751). Without dollars a run it can't be on, since nothing would fit in what is left.
- **What it says**: a run names the credit, and a job in line says whether it is used up, too small for its limit, or not set up.
- **Every state**: not set up, two jobs at once, used up sooner than counted, closed for a moment, a new cycle, its first 48 hours, a backup put back, a count that is not known, a model without a price, a failed run that used tools, a key that does not work, a lower amount, a plan without credit, a changed plan, the same key twice, a team plan, Google AI Ultra, an older machine, from the Assistant, as a viewer, a read-only console.

**Panels.** `p-wpc-spend`, `p-wpc-order`, `p-wpc-each`, `p-wpc-set`, `p-wpc-cant`, `p-wpc-auto`, `p-wpc-says`, `p-wpc-starts`, `p-wpc-states`.

**The server provides.** Each connection's own credit (amount, monthly or yearly renewal, the key's name, who may use it), what pi-dispatch's own jobs spent and set aside this cycle, and why a job waits (#1606). The provider offers no read of what is left. The page says whether the key is stored; the name of its slot shows to an operator, in the preview.

**Why it works this way.** That credit is paid for already, and unused it is gone at the end of the cycle.

**pi-dispatch can't see what other tools spend from it, and can't stop a bill at the provider.** The card says both where a person sets it up.

**In a pool** a full plan's model stays in the draw while its credit lasts. **With a list of logins** the credit of a login goes before the plan of the next one (#1751): the owner said on 29 Dec to use the credits up first. Paid extra usage goes last, after the next login, since it is money on the bill.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
