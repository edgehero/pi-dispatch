An LLM dispatcher's workflow (#789): steps as fresh jobs, waits for a time or an event in between, its totals against its limits, and Pause, Resume and Cancel.

**How a person uses it.**
- **Its steps**: each step job with its time, flow and cost, what it decided to wait for, each wake with the admission it repeated, the wait now with its condition, and the next step not started.
- **Waiting** says what it waits for (until 15:46 UTC, or a new prod-logs finding, whichever first) and that it holds no container, slot or credential.
- **Totals against its limits**: steps, age, spend, wakes and checkpoint size, from its declaration.
- **Its checkpoint**: size, schema, who wrote it and what it holds. Its text is never shown: the model wrote it.
- **Pause, Resume, Cancel**, each previewed; Cancel is open here.
- **How a workflow reads**: waiting, running a step, refused on wake, stopped for review, paused, expired and cancelled.

**Panels.** `p-de-steps`, `p-de-checkpoint`, `p-de-totals`, `p-de-controls`, `p-de-wf-states`.

**The server provides.** The workflow's steps and their run records, its wake condition and deadline, its totals and limits, the checkpoint's size and provenance (never its text), and previews with tickets for pause, resume and cancel.

**Who sees what.** Viewers read steps, waits and totals; only an operator sees Pause, Resume and Cancel.

**Why it works this way.** A workflow may live for days, but no model container waits for days (`REQ-JOB-TIMEOUT-30M`, `CONST-ISOLATION-CONTAINER-PER-JOB`). Each step is admitted again, so a narrowed configuration or a removed opt-in stops the next paid step.

**Fixture note.** release-watch is DispatchersScreen's. wf-3c1a, deploy acme/api 9c3e, the step jobs, times, costs, limits and checkpoint size are sample data.
