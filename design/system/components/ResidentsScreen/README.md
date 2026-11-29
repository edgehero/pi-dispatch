Residents as a tab of Fleet. A resident is a long-running service an operator reviewed: their own code in one container, which its worker starts, bounds, meters, renews credentials for, stops and shows, outside the job slots. The page leads with what needs a look, then shows each resident as one supervised thing.

**Planned (#1136).** Only the job lifecycle feed it reads is built; nothing on this card is. It draws what the specs for issue #1136 propose (`REQ-RESIDENT-SERVICES`, `DES-RESIDENT-SUPERVISOR`, `INT-RESIDENTS-BLOCK`), which amend the constitution's container shapes. The console has no residents yet.

**How a person uses it.**
- **The tabs.** Fleet and Residents; Residents is current, and the console's Fleet stays the active nav item.
- **The numbers.** How many residents there are and of which kind, how many run now (and how many spent their hold), today's spend against the day holds, and what residents reserve from mini2's host budget.
- **Needs a look.** Crash loops first, then holds spent, each with its sentence and its one action. Here triage spent its $4.00 day hold at 14:52 UTC and runs without its model key until 00:00 UTC; *Open* shows its segments.
- **One card per resident.** Each shows:
  - its name, its state as a glyph and a word, and its purpose in one sentence;
  - its host and venue, its project, and the memory and cores it reserves (it holds no job slot);
  - its current segment's uptime, its heartbeat's age against when a beat counts as missed, and its restarts in the window against the number that stops it;
  - today's spend against its day hold as a meter (model side only), with a chip when the hold is spent;
  - the models it may call, decision models marked as such (`openrouter/nace-ai/drex-max`, decisions), and its provider keys by name; or the forge credential profile it holds, by name, with its renewal and expiry;
  - its exchange partner and which folder it writes and reads;
  - *Open*, and *Pause*.
- **Every state.** Each state a card can show (starting, running, restarting, paused by a person, by the fleet or after exit 2, crash loop, stopped, refused, runs elsewhere), with the sentence it says, its closed reason where it has one, and its one action. *Resume* is a paid act: its preview, drawn for triage after a crash loop on a day whose $4.00 hold is spent, says it admits from the entry as it reads now, starts without its model keys and spends nothing before 00:00 UTC, and opens a new $4.00 hold at 00:00 UTC; its button says so.

**Panels.** `p-rs-count`, `p-rs-running`, `p-rs-spend`, `p-rs-reserved`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.**
- Per resident, from `resident:status:<name>`: name, purpose, host, state as its closed word with its reason code, the current segment's start, the heartbeat's age, restarts in the window, today's spend against its hold, the credentials it holds by name and its exchange partner. From its entry: venue, project, models, exchange directories and reservation.
- Per host: what residents reserve from its budget.
- For *Resume*: the entry's digest as triggers.json reads now and what is left of today's hold, in the preview.

**Who sees what.** A viewer sees states, hosts, segments, beats, restarts and spend, without credential names, folders, reasons, *Pause* or *Resume* (ResidentsViewer). Residents are written by hand in triggers.json; *How to add one* shows the format.

**Why it works this way.**
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a resident starts only when one default job still fits beside it. A job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One trust population.** Its feed copy holds only the lines its entry's `reads` names, and what it keeps in its folder crosses authors only inside that population. That is the one thing the constitution's fourth container shape concedes; everything else a job's container keeps holds here too.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both, so a resident a hostile issue misleads can spend inside its hold or write as its App, not both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts, as that container's cost cap, and settles when it ends: with a verified exit line at its answered calls' cost plus the bound of each unanswered or in-flight call, never above its reservation; without one at its reservation. A spent hold ends the segment, and the next container that day starts without the model key.
- **Resume is paid.** It admits the resident from its entry as triggers.json reads now and, on the model side, reserves what is left of today's hold again (or, with today's hold spent, starts without its keys and spends nothing before 00:00 UTC), so it previews what it will spend and needs Confirm. A writer's resume spends no model money but gets its forge token again, so it needs Confirm too. Pause spends nothing, and stops in one order: a forge credential first, then the container (a model key leaves with it), grants, network, record, and the lease last.
- **The entry is read-only here.** Only a person widens a resident, by editing triggers.json. No console form, tool or worker path writes the block; the console's own writes carry it through untouched. The one unattended act is a pause.
- **The meter's stated limits.** Model calls go through the runner's meter and cost guard inside the container, so code in that container could call the provider with its key outside the meter, or write an exit line that under-reports. The bounds are the provider account's own limits, the segment's cap, and settlement at the reservation whenever the line does not verify (`OQ-062`).

**Fixture note.** This is a planned screen, and all of it is sample, from `RESIDENTS` in `tools/fixture.py`: triage (model side: drex max for decisions and gpt-5 for chat, a $4.00 day hold spent at 14:52 UTC, 1 GiB and 0.5 cores) and labeler (writer: the profile acme-labeler-app on github.com, 0.5 GiB and 0.25 cores), both on mini2, venue local, project api, with one exchange between them. The states' sentences, times and codes are examples.
