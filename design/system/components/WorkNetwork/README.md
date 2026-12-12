System > Fleet > Network: what the egress proxy refused, from which automation and project, and the lists that decide what each job may reach.

**Planned (#1416).** Not built. Refusals are not recorded today (the proxy keeps no log), and the allowlist is one file for every job. Decided by the owner on 12 Dec: lists for everyone, each project and each automation; a blocklist that wins over every allow; a person adds, pi may propose; refused hosts scrubbed, for operators only.

**How a person uses it.**
- **Refused in the last 24 hours**: each host with why (on no list, or on a blocklist), the automation and project it came from, how often and in how many runs, and when last. Show all, by project or by automation. **Allow** on a row asks for whom: the automation, its project or everyone; **Block** puts it on a blocklist. Each opens a preview first.
- **pi suggests**: an allow worth making, with the refusals behind it: pi-dispatch counting them, or an agent asking in its request. Only a person confirms; Not now hides it for 7 days.
- **The lists**: everyone's, each project's and each automation's allows; everyone's and each project's blocks. Change opens a list.
- **A list open**: add a host with its rule (a bare hostname; a leading dot covers subdomains), remove one, the change to its file, and the preview. An automation's or a project's list reaches its running jobs within 30 seconds with no reload.
- **What one job reaches**: everyone's list, plus its project's, plus its automation's, minus every blocklist that applies, plus the endpoints it is granted. A block wins.
- **From outside**: nothing reaches a job, so there is nothing inbound to block.
- **Every state**: not recorded on a machine, a machine that could not be read, egress off, the openshell venue, data in a name, allowed a moment ago, many hosts, as a viewer, nothing refused.

**Panels.** `p-wnet-refused`, `p-wnet-suggest`, `p-wnet-lists`, `p-wnet-edit`, `p-wnet-reach`, `p-wnet-inbound`, `p-wnet-states`.

**The server provides.** Each machine's proxy refusals, read from the proxy's own file by that machine's worker, tied to a job by the address the request came in on, scrubbed with that job's secret values, counted per host and job in Valkey for 7 days (#1416). The lists from egress-allowlist.conf, a new egress-blocklist.conf beside it, projects.json and triggers.json.

**Why it works this way.** Deny by default already holds; what was missing is seeing it. A refused host is the moment a person knows what a job needs, so the allow is one click from it, at the narrowest scope that works. A blocked name can carry data a job tried to send out, so it is scrubbed and kept from viewers.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
