Overview's **Residents** card (`/`, under the four numbers): one chip per resident, so a person sees every resident at a glance and opens one in a tap.

**Built (#1168).** Drawn as the console renders it (`overviewResidents`), from the snapshot's residents with their living pages' heads and the parked questions, and live as Overview's other cards are.

**How a person uses it.**
- **One chip per resident**, a link to its page: a state dot and its state's word, its name, how many questions it asks where it waits on a person, one line, and its host. The line is its living page's summary for an operator where the Residents tab's card shows that alone, else its state's sentence, in the tab card's words.
- **Order:** waiting on a person first, then problems in the order Needs you lists them (a crash loop, a refusal, an exit 2, egress lost or unconfirmed, a shared worker name), then the rest by name. At most 6 chips, then *+N in Residents*.
- **Not drawn** when the triggers file declares no resident. Where Valkey does not answer, each chip it could not read is *Not known*, said once under them (`p-ov-residents-unknown`).
- **Needs you** counts a resident's questions with the runs' questions, each a row with *Answer*, and each of its problems as one to fix.
- **On a phone,** one chip per row.

**Panels.** `p-ov-residents`, `p-ov-residents-viewer`, `p-ov-residents-unknown`.

**The server provides.** What the Residents tab reads: each resident's state, host and segment, its living page's head (its summary line and tone), and its open questions, counted from the parked rows.

**Who sees what.** An operator reads each page's summary line. A viewer's chip (`p-ov-residents-viewer`) shows the state, its sentence and the question count, never the page's words or the purpose. An agent reads the same as ids, counts and closed words.

**Why it works this way.**
- **Residents run all day,** so Overview shows them all day, not only when one breaks.
- **One tap** from Overview to the resident's page.
- **Who waits on a person comes first,** since a question is the one thing only a person moves on.

**Fixture note.** triage and labeler are the fixture: triage runs and asks the two questions of its living page (`design/examples/resident-page.triage.json`), and labeler is stopped in a crash loop. Sample: the Not known state.
