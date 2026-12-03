A button on a kept page asks for an action; the console opens that action's own preview, and the person confirms or not.

**How a person uses it.**
- On decisions.html, Queue a fix (marked) posts `{"action": "question-answer", "body": {"resident": "triage", "key": "api-140-route", "choice": "fix"}}`.
- The console checks the message is on the list and the question is its own resident's, then opens the answer preview above the page, as on triage's page.
- **The preview names the page that asked**, in the attention colour, and says the page chose the answer, so the person checks it is the one they mean.
- **Confirm** sends the answer to triage's read-only /inbox, audited as `question-answer` with the page that asked. Cancel sends nothing.

**Panels.** `p-artifact-ask` over the page.

**The server provides.** The same preview and 5-minute ticket as the question's own answer form, plus the page's name for the audit line.

**Who sees what.** An operator confirms. A viewer who presses the same button sees what it asks for, with no Confirm (ArtifactStates). An agent cannot open the page.

**Why it works this way.** The page never confirms: it can only open a preview a person reads. A person-only action stays person-only, and the role of the person signed in decides, as everywhere else.

**Assumed until decided** (#1192's questions):
- Operators pin; a pin is fleet-wide, the same on every console, up to 8.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open a short list of actions: re-run, answer its own resident's question, pause its own resident.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, in a frame with no origin of its own. A separate address for kept files (#1192, question 5) is not drawn.

**Fixture note.** The question api-140-route and its choices are triage's, from `design/examples/resident-page.triage.json`, as on ResidentPage.
