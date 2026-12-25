System > Fleet > Network: what the egress proxies refused, from which automation, project and machine, and the lists that decide what each job may reach.

**Built (#1416)**, at `/fleet/network`, with an automation's list on its Edit tab, a project's in its Settings and everyone's here. Decided by the owner on 12 Dec: lists for everyone, each project and each automation; a blocklist that wins over every allow; a person adds, pi may propose; refused hosts scrubbed, for operators only.

**How a person uses it.**
- **Refused in the last 7 days**: each host with why (on no list, on a blocklist, another port), the automation, project and machines it came from, how often, in how many runs, and when first and last. All, by project or by automation. **Allow** on a row asks for whom: the automation, its project or everyone; **Block** the same for a project or everyone. Each opens a preview first. What was counted without a name says so and why.
- **Worth a look**: a host no list has that three runs of one automation were refused at. A proposal: a person confirms it or leaves it.
- **The lists**: everyone's, each project's and each automation's allows; everyone's and each project's blocks. Change opens one.
- **A list open**: take a host off, add one or more, and the preview.
- **What a job reaches**: everyone's list, its project's and its automation's, but nothing on a blocklist that applies, and the endpoints it is granted.
- **From outside**: nothing connects to a job, so there is nothing inbound to block.
- **On a run's page**: the hosts that run was refused. **On a request**: hosts pi asks to reach (`egressHosts`), opened by one press after a preview, by a person alone; how many were left out as a possible secret, never which.
- **Every state**: not recorded on a machine, not known, no egress policy, OpenShell, not read, on a list by now, which automation is not known, many hosts, as a viewer, nothing refused.

**Panels.** `p-wnet-refused`, `p-wnet-suggest`, `p-wnet-lists`, `p-wnet-edit`, `p-wnet-reach`, `p-wnet-inbound`, `p-wnet-states`, `p-wnet-run`, `p-wnet-ask`.

**The server provides.** Each machine's proxy refusals, read from the proxy's own log by that machine's worker, tied to a run by the address the request came in on, scrubbed with that run's secrets, counted in Valkey for 7 days. The lists from egress-allowlist.conf, egress-blocklist.conf, projects.json and triggers.json.

**Why it works this way.** Deny by default already holds; what was missing is seeing it. A refused host is the moment a person knows what a job needs, so the allow is one press from it, at the narrowest scope that works. A refused name can carry data a job tried to send out, so it is scrubbed and kept from viewers.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.

**Changed while building it (#1416).** The count is of 7 days, as it is kept, not of 24 hours. Not now is gone from a proposal: it leaves by itself once a list has the host, or 7 days after the last refusal. A row whose host is partly taken out offers no block: the name that would be blocked is not known. Refresh the rules is a command to run on the machine, since making a proxy again ends the connections of running jobs. A saved conversation goes on under the automation its reply goes through, so that one's list gets the host, and the preview says so where it is not the one that asked. The answer pi gets names no host: it is quoted in a comment on the issue.
