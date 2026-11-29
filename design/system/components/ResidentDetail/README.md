One resident in full, here triage. The page answers what it is doing, what it has spent and why, and what it may reach and hold; its entry is shown as text that only a person changes.

**Needs a decision (#1136), specs only.** Nothing here is built. It draws `DES-RESIDENT-SUPERVISOR`'s segments and settlement, `INT-RESIDENT-RUNTIME-CONTRACT`'s mounts and environment, and `INT-JOB-LIFECYCLE-FEED`'s per-resident copy, all proposed in issue #1136.

**How a person uses it.**
- **The title bar** gives its name, its purpose in one sentence, its state, and *Pause*.
- **The numbers.** The current segment's uptime, today's spend against its day hold, the heartbeat's age, and today's restarts with the window that stops it.
- **The banner** says the hold is spent: the segment started without its model key and a cost cap of $0.00, deterministic work goes on, and 00:00 UTC opens a new hold.
- **Segments.** One row per container, today's and yesterday's: its number, when it started and ended, why it ended in words and as its closed code, what it reserved, what it settled, and how: per call (answered cost, plus the bounds of calls unanswered or in flight, capped at the reservation) or at its reservation. Yesterday's segment 38 has no verified exit line, because mini2's worker died, so it settled at its reservation; the next segment that day had nothing left of the hold and ran without its keys.
- **Lifecycle feed.** What its copy reads (trigger 3 and two repositories), how many lines it holds of the host's, and the lines themselves: time, event, job and fields, ids and closed codes only. Every job line names its trigger and target, so the copy is filtered line by line, and an `ended` line carries the record's reason (none for these completed runs). A note says each host keeps its own feed, so forge admissions written by the receiver on mini1 are not in it.
- **What it holds.** Its image by digest, its command, where it runs and what it reserves, its folder by name, its models, its keys by name and whether this container has them, its exchange, its restart policy and its project.
- **Egress.** Its own internal network, the hosts it may reach by CONNECT to port 443, its grants (held for its whole life across segments, written again on a re-attach), and whether the proxy was recreated.
- **Its entry, as reviewed.** The entry from triggers.json as text, with no edit control, its digest, and the note that only a person changes it.
- **Audit.** Starts, stops, pauses and resumes, newest first, from the host's resident audit file: each segment's start and stop, with what it held and how it settled.

**Panels.** `p-rd-segment`, `p-rd-spend`, `p-rd-beat`, `p-rd-restarts`, `p-rd-segments`, `p-rd-feed`, `p-rd-holds`, `p-rd-egress`, `p-rd-entry`, `p-rd-audit`.

**The server provides.**
- The resident's status key, its segment records (`<logs>/residents/<name>.s<n>.json`: start, stop, reason, reservation, settlement, basis, ledger state) and its audit file (`<logs>/residents/audit/YYYY-MM.jsonl`).
- Its feed copy's filter and lines, read from `<residentsDir>/<name>/feed/`.
- Its entry from triggers.json, verbatim, with its digest; its network, hosts and grants.
- **Across hosts.** The console runs on mini1 and triage on mini2. Its segments come from Valkey (`resident:segments:<name>`, the newest 20, written when each segment closes), so they show anywhere. Its feed copy and audit file stay on mini2: a console on mini1 names mini2 as the host that holds them, and one on mini2 shows them.

**Who sees what.** Operators only for the entry, the keys and profiles by name, the folders, the reasons and the audit; a viewer's version keeps the numbers, the state word and the segments' times and amounts. On a writer's page the credential row names its forge profile, and the audit lists each renewal and withdrawal of its token.

**Why it works this way.**
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a resident starts only when one default job still fits beside it. A job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One trust population.** Its feed copy holds only the lines its entry's `reads` names, and what it keeps in its folder crosses authors only inside that population. That is the one thing the constitution's fourth container shape concedes; everything else a job's container keeps holds here too.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both, so a resident a hostile issue misleads can spend inside its hold or write as its App, not both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts, as that container's cost cap, and settles when it ends: with a verified exit line at its answered calls' cost plus the bound of each unanswered or in-flight call, never above its reservation; without one at its reservation. A spent hold ends the segment, and the next container that day starts without the model key.
- **Resume is paid.** It admits the resident from its entry as triggers.json reads now and, on the model side, reserves what is left of today's hold again (or, with today's hold spent, starts without its keys and spends nothing before 00:00 UTC), so it previews what it will spend and needs Confirm. A writer's resume spends no model money but gets its forge token again, so it needs Confirm too. Pause spends nothing, and stops in one order: a forge credential first, then the container (a model key leaves with it), grants, network, record, and the lease last.
- **The entry is read-only here.** Only a person widens a resident, by editing triggers.json. No console form, tool or worker path writes the block; the console's own writes carry it through untouched. The one unattended act is a pause.
- **The meter's stated limits.** Model calls go through the runner's meter and cost guard inside the container, so code in that container could call the provider with its key outside the meter, or write an exit line that under-reports. The bounds are the provider account's own limits, the segment's cap, and settlement at the reservation whenever the line does not verify (`OQ-062`).

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`. The feed lines draw the fixture's runs gh-03a9 and gh-444c on mini2 (their costs and reserves as on Runs); their start times, the segment times and amounts, the audit rows, the 61 lines in mini2's feed and the entry's references are sample. The feed and audit panels are drawn as a console on mini2 shows them; a console on mini1 shows the segments the same way and, in place of those two panels, names mini2 as the host that holds them.
