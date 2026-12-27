Several logins of one subscription provider: which work uses which one, and what happens when one is full.

**Built by #1605.** Its logins are the Subscriptions card of WorkConnectionsEdit (`panels/logins.mjs`, #1630), Which work uses which login and Go on with the next login stand beside it, and Choose a login is on a project's Settings (`panels/project-login.mjs`) and an automation's Edit tab (`panels/automation-login.mjs`). Models draws a pool's logins only where its automations run on different ones.

**How a person uses it.**
- **Subscriptions** shows each login under the name a person gave it, with its plan, its own limits, the credit that plan includes (#1606), the machine that keeps it and the work that uses it. One is the default of its provider. It is `p-wce-subs` of WorkConnectionsEdit, which has the rest of its words.
- **Which work uses which login** goes from everything, to a project, to an automation. The last one that is set wins, so two automations of one project can use two logins.
- **In a pool** the model is drawn first, and the login follows from the automation and the model's provider. A full login leaves the draw only for the automations that use it.
- **Choose a login** is a field on a project's Settings and on an automation's Edit tab. Its preview names what changes, and the machine the jobs then go to.
- **When a login is full**, its jobs wait and name it. Jobs on the other login go on.
- **Go on with the next login** is off from the start and its own second step. It asks for an order and for a person's word that the plans' terms allow it. A login that another machine keeps is added to this machine's file first, with one button (#1642).
- **Add a login** takes a name and, if you like, a plan: a person's own word for it, which chooses nothing. It says when it is the account of another login, since the two then share one limit.
- **No use to show**: ChatGPT and Google AI Ultra report none, so their logins have no meter. A limit shows when it is met.
- **Signed out**: its jobs wait at most 7 days for the sign-in. Then they end and say so.
- **Every state**: one login, signed out, its machine is away, remove one that is used, every login is full, the reserve, an older machine, from the Assistant, a read-only console.

**Panels.** `p-wlg-logins`, `p-wlg-who`, `p-wlg-pool`, `p-wlg-set`, `p-wlg-wait`, `p-wlg-add`, `p-wlg-next`, `p-wlg-shows`, `p-wlg-states`.

**The server provides.** The connections of `auth-connections.json` with a given name, which one is the default, the login a project and an automation name, each login's windows, and the login each job waits for or ran on (#1605). A viewer and an agent token get the connection id at most.

**Why it works this way.** Work for a client and work of your own then stay apart, and a night automation no longer uses up the window daytime work needs.

**It adds no page, and nothing changes for one login.** The names on the page are a person's. The account's address is on no page.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
