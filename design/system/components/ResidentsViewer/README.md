Residents as a viewer sees them: what runs, where, and what needs a look. Nothing on it acts.

**Built (#1136; calmer since #1167).** The viewer's version of ResidentsScreen, the same route.

**How a person uses it.**
- **One line under the tabs** says what is the operator's.
- **The summary line**, **Needs a look**, **the pair** and **Every state**, read as on the operator's page, with *Open* where an operator has *Pause* or *Resume*.
- **triage's card** says its page's tone and time, never its words.

**Panels.** `p-rs-tabs`, `p-rs-viewer`, `p-rs-summary`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.** The same rows as the operator's page (`residentsForRole`), without a purpose, credential names, folders, egress hosts, the entry, the reason codes behind a state or a segment's end, or the words its living page holds.

**Who sees what.** Left out for a viewer:
- *Pause* and *Resume*: each needing a look has *Open* instead;
- each card's purpose, the operator's own words (#1176), as on Overview's chip and under a resident page's title;
- the closed reason beside a need, and what to fix of a refusal;
- a living page's summary line and every word it holds.

**Why it works this way.**
- **Each fact once (#1167).** A problem is said in Needs a look and only there, so a spent hold is said once on the tab and once on a resident's page, not six times; a card says what the resident does now, and the rest is folded.
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts and settles when it ends: with a verified exit line at what its calls cost, without one at its reservation.
- **Resume needs Confirm; Pause does not.** Resume clears only the stored pause its preview showed and admits the resident from its entry as the triggers file reads now; Pause spends nothing, so an agent may make it alone (`dispatch_resident_pause`).
- **The entry is read-only here.** Only a person widens a resident, by editing the triggers file; no console form, tool or worker path writes the block.

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
