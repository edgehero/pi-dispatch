infra-dispatch in shadow mode, as #1097 built it: it decides each event its watch rules admit in a fresh decision container and writes a journal. It starts no job and proposes nothing.

**How a person uses it.**
- **Shadow mode**, in the title bar and a banner: what it does and what it does not do yet, and its purpose from the triggers file. Where the file declares more than one dispatcher, the others are links above it.
- **Four numbers**, today, UTC: events its watch rules admitted, decisions against its day count (and the events capped before any call), decisions answered with a response id (and the uncertain ones), and how often it would have acted.
- **What it reads**: its watch rules, each a link to Watch; the other inputs wait for `OQ-055`.
- **How it decides**: its decision model, admitted as a watch rule admits one; one fresh container per event, at most its cap; its answers and their thresholds.
- **Day counts**: decisions and dollars against its own limits, each held before a paid call.
- **Journal**: newest first, each event (its rule and matches), what it asked and the answer, what it would have done in the file's words, the proof, and the cost. *answered (response id)* proves a paid decision was answered; *uncertain* says only that there is no proof, and its hold stays spent.
- **Pause** or **Resume**, an operator's, in the title bar.

**Panels.** `p-de-banner`, `p-de-events`, `p-de-decisions`, `p-de-answered`, `p-de-would`, `p-de-inputs`, `p-de-model`, `p-de-counts`, `p-de-journal`.

**The server provides.** The dispatcher's declaration from triggers.json, its UTC day's counts and holds, its pause, and the journal from `INT-DISPATCHER-STATE`.

**Who sees what.** Viewers read the counts, each event's rule, answer, proof word and cost. Operators also read each event's fields and its response id shortened for display, and only an operator on a writable console sees Pause or Resume.

**Why it works this way.** #1097 starts from what is built: the watch rules, the watch decision path and its model admission. A journal with proof comes before any child job, so a person sees how often it would act before it does.

**Fixture note.** infra-dispatch, its rules, the counts, the journal rows, the response ids and the costs are sample data; the decision model is one #1094 fitted.
