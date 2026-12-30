This work is for one plan. How do I make sure nobody else's pays for it?

**Built (#1778)**, on Subscriptions, on a project's Settings and on an automation's Edit tab, but for this. The console names the hours and the login of a wait as each waiting task does already.

**How a person uses it.**
- **Only this login is one tick** under the login that is chosen already. When its plan is full the work waits, and no other login and no API key takes its place.
- **A group is a name for a few logins** of one provider, in the order they are used. It stands in the same list as the logins, so there is one choice and no second setting.
- **Both only take away.** A group opens no login: work moves between two of them only where the machine's own list of next logins has both, with its terms read by a person.
- **A project holds its automations.** An automation can use fewer logins than its project and no other. One that chose a login its project leaves out says so on its own page, on the project's and in the preview, before a job is refused.
- **A group can choose another way.** The one with the most room goes first, or another one at some hours. It says so on the group, and it only counts for new work.
- **Each page says why it is that login**, in one line: before a job starts, while it waits and after it ran, with every other one and why not.
- **The preview says where the work can go** after the change, and who would have no login left.
- **Where there is one login of a provider nothing is new**: no tick, no group, not a word more.

**Panels.** `p-wol-choose`, `p-wol-ask`, `p-wlgc-groups`, `p-wol-first`, `p-wol-why`, `p-wol-who`, `p-wol-states`.

**The server provides.** `onlyLogins` on a project and on an automation, and `loginGroups` in the triggers file, with `prefer` and `hours` in a group (#1778). Why a login was taken is `how` on a run and `passed` on a wait. Who uses a login and what each has left are the logins' own (#1605).

**Why it works this way.** The choice stands where it stood: WorkProjectSettingsCalm and WorkAutomationEditCalm. The groups are a part of WorkLoginsCalm. The owner, 29 Dec, about #1778: a login that is full may not move this work to another person's plan.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
