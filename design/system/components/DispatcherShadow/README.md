infra-dispatch in its first build (#1097): it reads its watch sources, decides each admitted event in a fresh decision container, and writes a journal. It starts no job and proposes nothing: shadow mode.

**How a person uses it.**
- **Shadow mode**, in the title and a banner: what it does and what it does not do yet.
- **Four numbers**: events the watch rule admitted, decisions against its day count, how many were answered with a response id and how many are uncertain, and what it would have done.
- **What it reads**: prod-logs, a watch source as Watch reads it; the other inputs wait for `OQ-055`.
- **How it decides**: its decision model, admitted as the watch rule admits one; one fresh container per event; a model refused under a decision cap and why.
- **Day counts**: decisions and dollars against its own limits, each held before a paid call.
- **Journal**: newest first, each event, what it asked and the answer, what it would have done, the proof, and the cost. *answered (response id)* proves a paid decision was answered; *uncertain* says only that there is no proof, and its hold stays spent.

**Panels.** `p-de-events`, `p-de-decisions`, `p-de-answered`, `p-de-would`, `p-de-inputs`, `p-de-model`, `p-de-counts`, `p-de-journal`.

**The server provides.** The dispatcher's declaration from triggers.json, its watch sources' admitted counts, its day counts, and the journal from `DES-DISPATCHER-ADMISSION` with each provider response id shortened for display.

**Who sees what.** Viewers read the counts and the journal's reason words; only an operator sees Pause. No event text beyond the watch source's bounded fields.

**Why it works this way.** #1097 starts from what is built: the watch sources, the watch decision path and its model admission. A journal with proof comes before any child job, so a person sees how often it would act before it does.

**Fixture note.** infra-dispatch is DispatchersScreen's. The counts, the journal rows, the response ids and the costs are sample data; the decision model is one #1094 fitted.
