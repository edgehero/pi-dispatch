What a resident's page card says in each state, what an answer looks like, where its questions go, and what a viewer sees.

**Built (#1167, with #1164 and #1166).** Drawn as the console renders the page card (`p-lp-page`) in each state.

**How a person uses it.**
- **Its page, in each state** (`p-lp-states`): live, not switched on, none yet, refused (with the reason and the last good page), stale, stopped (an answer waits for it and is in its /inbox when it starts), not known. Never blank.
- **After an answer** (`p-lp-answered`): each question says who answered what and when, and whether the answer is in the resident's /inbox or waits for it: until its worker's next tick while it runs, until it starts while it is stopped; the file the worker wrote into `/inbox` has the shape a steer message has (`INT-STEER-INBOX-CONTRACT`). It closes when the resident drops the question from its page.
- **In Parked** (`p-lp-parked`): a resident's questions list with the runs' questions, with the same answer.
- **As a viewer sees it** (`p-lp-viewer`): the page's tone, its time and its questions' fixed words; no words the resident wrote.

**Panels.** `p-lp-states`, `p-lp-answered`, `p-lp-parked`, `p-lp-viewer`.

**The server provides.** As ResidentPage: the page in Valkey with its read time and, for a refused page, the reason and the last good copy; the question records with who answered.

**Who sees what.** Operators answer and read who answered; viewers see fixed words; agents ids and counts.

**Why it works this way.**
- **Never blank, never half.** A refused or unread page says why, beside what was last good.
- **A stopped resident can still be asked.** Its answers wait for it, so a person need not wait for a restart.

**Fixture note.** triage and labeler and their times are the fixture. Sample: the refused size's time, the stale time, the answers and the inbox file's id.
