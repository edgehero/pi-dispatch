A project's Settings tab: its council, health targets, job size, what its runs load, members, share of the budget, limits, secrets and Delete.

**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed.

**How a person uses it.**
- **Council** (#1242): mode, members, quorum, rounds, caps, which automations use it; what it may decide as switches, the floor locked; Preview changes; Let the council decide.
- **Defaults this project opts out of**: the relay, follow-ups, Draft a fix, the custom view snapshot, an agent switching merging back to shadow; on unless the project turns one off.
- **Network** (#1416): what api allows and blocks beyond everyone's list, and what was refused today; Change opens Fleet > Network.
- **Health targets** (#1316): each target, its limit and now; Change targets.
- **Job size**: given against used, a suggestion, Preview this size.
- **What its runs load**, per machine, where machines differ.
- **Members**, **Share of the budget**, **Limits**, **Secrets**, and **Delete** with what refuses it.

**Panels.** `p-wps-council`, `p-wps-defaults`, `p-wps-network`, `p-wps-health`, `p-wps-size`, `p-wps-loads`, `p-wps-members`, `p-wps-alloc`, `p-wps-limits`, `p-wps-bundle`, `p-wps-delete`.

**The server provides.** projects.json, the scoped limits, the allocation plan, the secret bundle, council settings, health targets, each host's loads.

**Why it works this way.** It keeps ProjectDetail, ProjectCouncil and ProjectLoads whole as a project's Settings.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
