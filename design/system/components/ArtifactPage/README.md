A kept HTML page opened inside the console: the console's header and title around it, the page in a sealed frame where its scripts run.

**How a person uses it.**
- Open from a pin, a run's Artifacts or a resident's Pages. The title is the file's name; the line under it says whose it is, its host, when it was updated and its size. Back returns to the resident or run.
- **The strip** says what the frame allows in one line: scripts run sealed, with no cookie, no console and nothing loaded or sent by address. It also counts the messages a page sent that had no shape the console takes.
- **The page** runs its own scripts: here a chart with a hovered bar, tabs and a sortable table. It keeps its own look; the console draws nothing inside it.
- **Its buttons** can only post a message of a closed shape (ArtifactStates). Open run gh-03a9 goes to the run. Queue a fix asks for an answer to triage's question, and the console opens that action's own preview (ArtifactButtonPreview).
- **Pin to Overview** opens the pin preview. **Download** gives the bare file.

**Panels.** The title bar, the strip and the frame; the preview opens in `p-artifact-ask`.

**The server provides.** The file from the host that keeps it, at `/api/artifact/frame`, served with `sandbox allow-scripts`, scripts and styles inline only, `connect-src 'none'`, images from `data:` only, no forms, and `frame-ancestors 'self'`. The page is `/artifact?resident=triage&name=decisions.html` or `/artifact?id=gh-9575&name=…`.

**Who sees what.** Operators and viewers open the page and its scripts run for both. An agent token cannot open it (#1177).

**Why it works this way.** The page is written by a resident or a job, and its words can come from anyone who can open an issue. In a frame with `allow-scripts` and never `allow-same-origin`, and under its own `sandbox` policy, it runs as an opaque origin: no console cookie, no storage, no API call in the person's name, and nothing of the console's to send. Browsers leave WebRTC and DNS prefetch outside every policy, so a page could tell a server it was opened; it could send nothing its job could not.

**Decided** (#1192, the owner's answers, 2026-12-03):
- Operators, fleet agents (their `dispatch_artifact_pin` tool) and residents (their `pin_page` tool, their own pages only) pin. A pin is fleet-wide, the same on every console, 8 in all.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open any action's preview but a setup one; a person confirms, never the page.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, sealed twice: the frame has no `allow-same-origin`, and the file's own answer carries `sandbox allow-scripts`.

**Fixture note.** decisions.html, its size and time are triage's page as on ResidentPage. Its contents, the hourly counts and its look are sample data; the rows are triage's latest decisions from its living page.
