Residents, a tab of Automation since #1257 (`/fleet/residents` until #1259 moves it). A resident is a long-running service an operator reviewed: their own code in one container, which its worker starts, bounds, meters, renews credentials for, stops and shows, outside the job slots. The page says what is there in one line, then what needs a look, then each resident as one supervised thing.

**Built (#1136; calmer since #1167).** The console draws it from the snapshot's `residents` (`INT-CONSOLE-STATE-API`, "Residents and the lifecycle feed"): the names of the triggers file's `residents` block, each joined with what its worker last said in Valkey.

**How a person uses it.**
- **The tabs.** Automation's: All, Triggers, Watch, Dispatchers, Residents and Starters. Residents is current, and Automation is the lit section (#1257 moved Residents here from Fleet).
- **One summary line** in place of four number cards: how many residents and on which hosts, how many run, today's money settled against the day holds, and what residents reserve from mini2's budget (triage's 1 GiB and 0.5 cores: labeler, stopped in a crash loop, reserves nothing).
- **Needs a look** is the one place a problem is said: crash loops first, then refusals, exits 2, egress lost or unconfirmed, shared worker names, questions and holds spent, each with its sentence, its closed reason and its one action. Here labeler stopped in a crash loop and offers *Resume*; triage asks 2 questions on its page; triage spent its $4.00 day hold, with *Open*.
- **The pair.** The two residents of one exchange are drawn side by side with an arrow: *triage and labeler share one exchange*. A resident with no partner has a card of its own.
- **Each card:** its name, its state as a glyph and a word, its purpose, its living page's summary line with its tone where it keeps one (#1164), or one sentence of its state (labeler: *Stopped at 15:21 UTC after 6 failures in 10 minutes. Resume starts it from its entry.*; a refusal names what to fix), *Open*, and *Pause* or, over a stored pause, *Resume*.
- **Resume opens under the cards.** Needs a look and the cards are one stack the preview opens after, so labeler's preview never opens between Needs a look and its card. It names the stored pause and who stored it, admits labeler from its entry as the triggers file reads now, says it gets its forge token again and calls no model, and clears only that pause.
- **Every state** is folded at the bottom: each closed state, what it means, and its one action. A name no worker has written yet is *Not started yet*; a row Valkey did not answer is *Not known*, said once above the cards.

**Panels.** `p-rs-tabs`, `p-rs-summary`, `p-rs-needs`, `p-rs-list`, `p-rs-states`.

**The server provides.**
- Per resident, from the worker's own reader (`readResidents`, `@edgehero/pi-dispatch/resident-view`): its status, its pause row, its lease holder, its newest segments, for a model side today's spend with the day's spent mark, and for an entry with `pages` its living page's head (`resident:page:<name>`: tone, summary, times and counts).
- From its entry in the triggers file: purpose, host and venue, project, size, models, keys by name, forge profile, exchange partner, heartbeat and restart window.
- Per host: what its worker says its residents reserve (the registry row's `residentMemMiB`, `residentCpuCenti` and `residentCount`).
- The parked questions, for how many each resident asks.

**Who sees what.** A viewer sees states, hosts, the summary line and the living page's tone, without a purpose, key or profile names, reason codes, the page's own words, *Pause* or *Resume* (ResidentsViewer). An agent reads the same rows as ids, times, counts and closed words. Residents are written by hand in the triggers file; no page writes them.

**Why it works this way.**
- **Each fact once (#1167).** A problem is said in Needs a look and only there, so a spent hold is said once on the tab and once on a resident's page, not six times; a card says what the resident does now, and the rest is folded.
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts and settles when it ends: with a verified exit line at what its calls cost, without one at its reservation.
- **Resume needs Confirm; Pause does not.** Resume clears only the stored pause its preview showed and admits the resident from its entry as the triggers file reads now; Pause spends nothing, so an agent may make it alone (`dispatch_resident_pause`).
- **The entry is read-only here.** Only a person widens a resident, by editing the triggers file; no console form, tool or worker path writes the block.

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`: triage (model side: drex max for decisions and gpt-5, a $4.00 day hold spent at 14:52 UTC, running, its living page from `design/examples/resident-page.triage.json`) and labeler (writer: the profile acme-labeler-app on github.com, stopped in a crash loop at 15:21 UTC), both on mini2, venue local, project api, with one exchange between them. The entry digest and the preview's times are sample.
