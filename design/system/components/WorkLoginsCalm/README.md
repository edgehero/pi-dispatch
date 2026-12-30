Settings > Connections > Subscriptions, calm: which login has room, and which work is on it?

**Built (#1717, part of #1675).** It took the place of WorkLogins, on the same address. Its address is new: before, it was a part of Connections. A viewer reads that logins exist and never their names. A login that is signed out stands first since #1734 (`p-wlgc-out`); its steps (`p-wlgc-signin`, `p-wlgc-signed`) come with #1756.

**How a person uses it.**
- **Each login** is a card: its name, whether it has room, a bar for each of its limits and for the credit that comes with it. Who uses it stands in Which work uses which. The line on a bar is the reserve: from there only work you marked for it starts.
- **When it is signed out** its card moves to the first place, and says since when and how many tasks wait. Signing in again takes its place only once it is checked, so a login that still works goes on, also after Cancel; it ends by itself after 5 minutes. What waited kept its place, and used no attempt and no money.
- **How full it is (#1746)** is the number its provider gave, with the time it was read. A Claude plan can have a limit for one family of models beside its two, and it stands there by its name. ChatGPT has no number and so no has room: it says when it was last full, what ran on it from here, and opens ChatGPT's own page.
- **Until when it is signed in (#1756)** is the foot of each login, with Sign in again beside it at any time. From 3 days before, 1 for Google, it is yellow and says before which day. ChatGPT renews its own. The old sign-in stays until the new one is checked.
- **Each in full** opens a login with everything on it: Edit, paid extra usage, another machine, Read usage, Sign out and Remove, as today.
- **Which work uses which** is drawn from the widest to the narrowest. The lowest line that fits wins. Choose a login opens the form of a project or an automation.
- **When one is full** (#1751): what pays for the next job, always in the same order. First the credit that came with the plan, since that costs nothing more and is gone at the end of its month. Then the next login, a switch that is off until a person turns it on. Paid extra usage goes last, since it is money on the bill, and is a step of the row only where it is on. A run that began on the plan stays on the plan, so it waits.
- **The rest of it**: one pool with two logins, paid extra usage, the reserve, where a login is named and how each provider signs in.
- **A login that is signed out (#1734)** moves to the first place, with how many tasks wait. Sign in again opens three steps, the last of them done by the machine. Then the page says what goes on.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wlgc-each`, `p-wlgc-who`, `p-wlgc-full`, `p-wlgc-rest`, `p-wlgc-out`, `p-wlgc-signed`, `p-wlgc-signin`, `p-wlgc-all`, `p-wlgc-set`, `p-wlgc-next`, `p-wlgc-wait`, `p-wlgc-pool`, `p-wlgc-rules`, `p-wlgc-shows`, `p-wlgc-add`, `p-wlgc-states`, `p-wlgc-credit`, `p-wlgc-creditset`, `p-wlgc-creditstates`.

**The server provides.** As before: the connections with a given name, which one is the default, the login a project and an automation name, each login's windows and credit, and what waits for one.

**Why it works this way.** Four logins had six buttons and a fold each, and eight more parts stood under them.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
