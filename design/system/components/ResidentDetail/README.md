One resident in full (`/fleet/resident?name=`), here triage: ResidentPage's page with its folds open, so its feed, its entry and its audit show.

**Built (#1136; calmer since #1167).** The console draws it from the snapshot's resident row and, on the resident's own host, its feed copy and audit file (`DES-RESIDENT-SUPERVISOR`, `INT-RESIDENT-RUNTIME-CONTRACT`, `INT-JOB-LIFECYCLE-FEED`). A name the triggers file does not hold is a 404.

**How a person uses it.**
- **The title bar** gives its name, its purpose in one sentence, a way back to Residents, its state, and its actions: *Pause*, or *Resume* over a stored pause, and *Restart* while its worker runs it (#1191), which stops it and starts it again at once from its entry as the triggers file reads now, with a Confirm, counting no restart toward a crash loop.
- **The tabs.** Fleet and Residents, neither current: this is one resident's page under them.
- **The status line, Its page, What it gets, Segments and Pages**, as on ResidentPage.
- **More**, opened here:
  - **Lifecycle feed.** The lines its copy holds, newest first: time, event, job and fields, ids and closed codes only, mounted read-only at /feed; each host keeps its own feed.
  - **Its entry.** The entry from the triggers file as text, two spaces deep, each secret reference replaced by a marker, with no edit control.
  - **Audit.** Starts, stops, pauses and the rest from the host's resident audit file, newest first. A pause or resume made in the console is in the console's audit log, not here.

**Panels.** `p-rd-tabs`, `p-lp-status`, `p-lp-page`, `p-lp-segments`, `p-lp-gets`, `p-lp-pages`, `p-lp-more`.

**The server provides.** As ResidentPage. **Across hosts:** a console on another host reads neither file: the folds name the host that holds them, with a link; the segments and the living page come from Valkey, so they show anywhere.

**Who sees what.** Operators only for the purpose under the title (#1176), the image, command, keys and forge profile by name, the egress hosts, what it reads, the entry, why each segment ended, the audit and the page's words; a viewer's version keeps the status line, the state word, the segments without why each ended, the feed copy, the models with their rates, the lease and its pages.

**Why it works this way.**
- **Each fact once (#1167).** A problem is said in Needs a look and only there, so a spent hold is said once on the tab and once on a resident's page, not six times; a card says what the resident does now, and the rest is folded.
- **Outside the slots.** A resident is never a queue job: no slot, no folder lock, no processor. Its memory and cores are reserved from its host's budget before jobs are admitted, and a job whose folder overlaps a resident's folder or exchange is refused before it spends.
- **One kind of credential.** A resident holds model keys or a forge write credential, never both. The loader refuses an entry that declares both.
- **Spend in segments.** A segment is one container lifetime and ends at 00:00 UTC at the latest. Each reserves what is left of its day hold before its container starts and settles when it ends: with a verified exit line at what its calls cost, without one at its reservation.
- **Resume needs Confirm; Pause does not.** Resume clears only the stored pause its preview showed and admits the resident from its entry as the triggers file reads now; Pause spends nothing, so an agent may make it alone (`dispatch_resident_pause`).
- **The entry is read-only here.** Only a person widens a resident, by editing the triggers file; no console form, tool or worker path writes the block.

**Fixture note.** All sample, from `RESIDENTS` in `tools/fixture.py`. The feed lines draw the fixture's runs gh-03a9 and gh-444c on mini2; their start times, the segment times and amounts, the lease generations, the audit rows and the entry's references are sample. The folds are drawn as a console on mini2 shows them.
