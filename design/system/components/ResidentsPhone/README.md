Residents on a phone: the same page as ResidentsScreen at 390 px. The question on a phone is "is each one running, and has anything stopped or spent its hold", so the summary line and what needs a look come first.

**Built (#1136; calmer since #1167).** The phone width of ResidentsScreen, the same route.

**How a person uses it.**
- **The tabs**, then **the summary line**, its items wrapping.
- **Needs a look**, each row's action under its sentence; the Resume preview opens under the cards, as on desktop.
- **The pair** in one column, the arrow turned down: state, purpose, its page's line or its state's sentence, *Open* and *Pause* or *Resume*.
- **Every state**, folded, a stacked table when opened.
- Nothing scrolls the page sideways: a long name or sentence wraps.

**Panels.** `p-rs-tabs`, `p-rs-summary`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**Who sees what.** A viewer gets the same page without *Pause*, *Resume*, a purpose, credential names, reason codes and the page's words, as on ResidentsViewer.

**Why it works this way.**
- **Each fact once (#1167).** A problem is said in Needs a look and only there, so a spent hold is said once on the tab and once on a resident's page, not six times; a card says what the resident does now, and the rest is folded.
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts and settles when it ends: with a verified exit line at what its calls cost, without one at its reservation.
- **Resume needs Confirm; Pause does not.** Resume clears only the stored pause its preview showed and admits the resident from its entry as the triggers file reads now; Pause spends nothing, so an agent may make it alone (`dispatch_resident_pause`).
- **The entry is read-only here.** Only a person widens a resident, by editing the triggers file; no console form, tool or worker path writes the block.

**Fixture note.** The same sample residents as ResidentsScreen, from `RESIDENTS` in `tools/fixture.py`.
