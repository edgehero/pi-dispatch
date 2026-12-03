A kept HTML page opened inside the console: the console's header and title around it, the page in a sealed frame where its scripts run.

**How a person uses it.**
- Open from a pin, a run's Artifacts or a resident's Pages. The title is the file's name; the line under it says whose it is, its host, when it was updated and its size. Back returns to the resident or run.
- **The strip** says what the frame allows in one line: scripts run sealed, with no cookies, no network and no forms.
- **The page** runs its own scripts: here a chart with a hovered bar, tabs and a sortable table. It keeps its own look; the console draws nothing inside it.
- **Its buttons** can only post a message from a closed list (ArtifactStates). Open run gh-03a9 goes to the run. Queue a fix asks for an answer to triage's question, and the console opens that action's own preview (ArtifactButtonPreview).
- **Pin to Overview** opens the pin preview. **Download** gives the bare file.

**Panels.** The title bar, the strip and the frame; the preview opens in `p-artifact-ask`.

**The server provides.** The file from the host that keeps it, served for the frame with: scripts and styles inline only, `connect-src 'none'`, images from `data:` only, no forms or popups, and `frame-ancestors 'self'`. The page is `/artifact?resident=triage&name=decisions.html` or `/artifact?run=gh-9575&name=…`.

**Who sees what.** Operators and viewers open the page and its scripts run for both. An agent token cannot open it (#1177).

**Why it works this way.** The page is written by a resident or a job, and its words can come from anyone who can open an issue. In a frame with `allow-scripts` and never `allow-same-origin` it runs as an opaque origin: no console cookie, no storage, no API call in the person's name, and nowhere to send what it read.

**Assumed until decided** (#1192's questions):
- Operators pin; a pin is fleet-wide, the same on every console, up to 8.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open a short list of actions: re-run, answer its own resident's question, pause its own resident.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, in a frame with no origin of its own. A separate address for kept files (#1192, question 5) is not drawn.

**Fixture note.** decisions.html, its size and time are triage's page as on ResidentPage. Its contents, the hourly counts and its look are sample data; the rows are triage's latest decisions from its living page.
