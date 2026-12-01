What a resident's page card shows in each state, where its questions go, what an answer looks like, and what a viewer sees.

**How a person uses it.**
- **Its page, in each state:** live, not switched on, refused (with the reason and the last good page), stale, stopped (answers wait in the inbox), not known.
- **After an answer:** the question shows who answered what, and the file the worker wrote into `/inbox`, in the shape a steer message has (`INT-STEER-INBOX-CONTRACT`). It closes when the resident drops the question from its page.
- **In Parked:** a resident's questions list with the runs' questions, with the same Answer.
- **As a viewer sees it:** the state, the time and the questions' fixed words; no words the resident wrote.

**Panels.** `p-lp-states`, `p-lp-answered`, `p-lp-parked`, `p-lp-viewer`.

**The server provides.** As ResidentPage: the page in Valkey with its read time and, for a refused page, the reason and the last good copy; the question records; the answer file in the inbox.

**Who sees what.** Operators answer; viewers see fixed words; agents ids and counts.

**Why it works this way.**
- **Never blank, never half.** A refused or unread page says why, beside what was last good.
- **A stopped resident can still be asked.** Its answers wait in its inbox, so a person need not wait for a restart.

**Fixture note.** triage and labeler and their times are the fixture. Sample: the refused size, the stale time and the answer.
