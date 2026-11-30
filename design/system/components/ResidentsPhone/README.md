Residents on a phone: the same page as ResidentsScreen at 390 px. The question on a phone is "is each one running, and has anything stopped or spent its hold", so the numbers and what needs a look come first.

**Built (#1136).** The phone width of ResidentsScreen, the same route.

**How a person uses it.**
- **The tabs**, then **the numbers** in one column.
- **Needs a look**, each row's action under its sentence; the Resume preview opens under it, as on desktop.
- **One card per resident** in one column, as on desktop: state, purpose, host and reservation, segment, beat, restarts, spend or credential, partner, *Open* and *Pause* or *Resume*.
- **Every state** as a stacked table: each state's glyph and word, what it means, and its one action.
- Nothing scrolls the page sideways: a long model or key name wraps.

**Panels.** `p-rs-tabs`, `p-rs-count`, `p-rs-running`, `p-rs-spend`, `p-rs-reserved`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**Who sees what.** A viewer gets the same page without *Pause*, *Resume*, credential names and reason codes, as on ResidentsViewer.

**Why it works this way.**
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, from the moment it passes the fit check until it is refused, paused, stopped as a crash loop or stopped, and a resident starts only when one default job still fits beside it. A job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One trust population.** Its feed copy holds only the lines its entry's `reads` names, and what it keeps in its folder crosses authors only inside that population. That is the one thing the constitution's fourth container shape concedes; everything else a job's container keeps holds here too.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both, so a resident a hostile issue misleads can spend inside its hold or write as its App, not both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts, as that container's cost cap, and settles when it ends: with a verified exit line at its answered calls' cost plus the bound of each unanswered or in-flight call, that bound part capped at its reservation; without one at its reservation. A spent hold ends the segment, and the next container that day starts without the model key.
- **Resume needs Confirm; Pause does not.** Resume clears a stored pause of any kind (a person's, an exit 2's or a crash loop's), and only the one its preview showed: it admits the resident from its entry as the triggers file reads now and, on the model side, spends again against what is left of today's hold, which the preview says in dollars. A writer's resume spends no model money but gets its forge token again. Pause spends nothing, so an agent may make it alone (`dispatch_resident_pause`); `dispatch_resident_resume` waits for a person, as `dispatch_resume` does. A resident the fleet's kill switch stopped has no pause of its own: Fleet's resume starts it again.
- **The entry is read-only here.** Only a person widens a resident, by editing the triggers file. No console form, tool or worker path writes the block; the console's own writes carry it through untouched.
- **Host-local files.** A resident's feed copy and its audit file are on its own host. A console on another host does not read them and names the host that has them; the state, the pause, the lease and the segments come from Valkey and show everywhere.
- **The meter's stated limits.** Model calls go through the runner's meter and cost guard inside the container, so code in that container could call the provider with its key outside the meter, or write an exit line that under-reports. The bounds are the provider account's own limits, the segment's cap, and settlement at the reservation whenever the line does not verify (`OQ-062`).

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
