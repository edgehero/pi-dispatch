Residents on a phone. The question on a phone is "is each one running, and has anything stopped or spent its hold", so the counts and what needs a look come first.

**Planned (#1136).** Only the job lifecycle feed it reads is built; nothing on this card is. The phone version of ResidentsScreen, proposed in issue #1136.

**How a person uses it.**
- **The tabs** scroll inside themselves.
- **The counts**: residents on mini2, running, holds spent, today's spend and what they reserve, with one line on the slots and the holds.
- **Needs a look**, as on desktop, with *Open*.
- **One card per resident**, as on desktop, in one column: state, purpose, host and reservation, segment, beat, restarts, spend or credential, partner, *Open* and *Pause*.
- **Every state** as a list: each state's glyph and word with its sentence and reason code. *Resume* previews as on desktop.

**Panels.** `p-rs-count`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**Who sees what.** A viewer gets the same card without *Pause*, credential names, folders and the states list, as on ResidentsViewer.

**Why it works this way.**
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a resident starts only when one default job still fits beside it. A job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One trust population.** Its feed copy holds only the lines its entry's `reads` names, and what it keeps in its folder crosses authors only inside that population. That is the one thing the constitution's fourth container shape concedes; everything else a job's container keeps holds here too.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both, so a resident a hostile issue misleads can spend inside its hold or write as its App, not both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts, as that container's cost cap, and settles when it ends: with a verified exit line at its answered calls' cost plus the bound of each unanswered or in-flight call, never above its reservation; without one at its reservation. A spent hold ends the segment, and the next container that day starts without the model key.
- **Resume is paid.** It admits the resident from its entry as triggers.json reads now and, on the model side, reserves what is left of today's hold again (or, with today's hold spent, starts without its keys and spends nothing before 00:00 UTC), so it previews what it will spend and needs Confirm. A writer's resume spends no model money but gets its forge token again, so it needs Confirm too. Pause spends nothing, and stops in one order: a forge credential first, then the container (a model key leaves with it), grants, network, record, and the lease last.
- **The entry is read-only here.** Only a person widens a resident, by editing triggers.json. No console form, tool or worker path writes the block; the console's own writes carry it through untouched. The one unattended act is a pause.
- **The meter's stated limits.** Model calls go through the runner's meter and cost guard inside the container, so code in that container could call the provider with its key outside the meter, or write an exit line that under-reports. The bounds are the provider account's own limits, the segment's cap, and settlement at the reservation whenever the line does not verify (`OQ-062`).

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
