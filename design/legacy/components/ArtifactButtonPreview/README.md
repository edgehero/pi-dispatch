A button on a kept page asks for an action; the console opens that action's own preview, and the person confirms or not.

**How a person uses it.**
- On decisions.html, Queue a fix (marked) posts `{"action": "question-answer", "body": {"questionId": "…", "generation": 1, "decision": "choice", "choice": "fix"}}`.
- The console checks the message's shape, and that it names an action that is not a setup one, then opens that action's own preview above the page, as on triage's page. The preview's own checks decide the rest.
- **The preview names the page that asked**, in the attention colour, and says the page chose the answer, so the person checks it is the one they mean.
- **Confirm** is ready a second after the preview opens, and only once the pointer is off the bar, so a click meant for the page cannot land on it. It sends the answer to triage's read-only /inbox, audited as `question-answer` with the page that asked (`asked`). Cancel sends nothing.
- One ask at a time: while a page's preview is open, another ask from a page is dropped and counted.

**Panels.** `p-artifact-ask` over the page.

**The server provides.** The same preview and 5-minute ticket as the question's own answer form, plus the asking page, named in the preview and kept for the audit line.

**Who sees what.** An operator confirms. A viewer who presses the same button sees what it asks for, with no Confirm (ArtifactStates). An agent cannot open the page.

**Why it works this way.** The page never confirms: it can only open a preview a person reads. A person-only action stays person-only, and the role of the person signed in decides, as everywhere else.

**Decided** (#1192, the owner's answers, 2026-12-03):
- Operators, fleet agents (their `dispatch_artifact_pin` tool) and residents (their `pin_page` tool, their own pages only) pin. A pin is fleet-wide, the same on every console, 8 in all.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open any action's preview but a setup one; a person confirms, never the page.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, sealed twice: the frame has no `allow-same-origin`, and the file's own answer carries `sandbox allow-scripts`.

**Fixture note.** The question api-140-route and its choices are triage's, from `design/examples/resident-page.triage.json`, as on ResidentPage. triage writes the question's id (a digest of its name and the key) and generation into its page.
