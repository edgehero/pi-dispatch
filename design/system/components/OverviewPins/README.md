Overview with a Pinned row: kept files and pages pinned by an operator, an agent or a resident, so a resident's daily report or the latest screenshot is the first thing the console shows.

**How a person uses it.**
- **Pinned** sits under the four numbers and Residents. Each pin is a card with its name, whose it is and its host:
  - an HTML page in a frame 150px high, its scripts running sealed (a chart can be hovered there too), with Open for the full view;
  - an image, drawn small;
  - text, in the same sealed frame;
  - anything else, a download.
- **Who pinned it** is under each pin: a person, an agent token by its name, or the resident itself.
- **A resident's page** follows its latest copy. **A run's file** is that one file; once its host's retention removes it, the pin says *No longer kept* and stays until someone unpins it.
- **Unpin** on each pin opens a preview (ArtifactStates). Pin sits beside Open in a run's Artifacts and a resident's Pages.
- On a phone the pins stack, one per row.

**Panels.** `p-needs`, `p-waiting`, `p-active`, `p-spend`, `p-ov-residents`, `p-ov-pins`.

**The server provides.** The pins from Valkey (each a host, a run or resident, a name and its kind), who pinned it and when, 8 at most. The browser fetches each file itself: a page or text in the sealed frame, an image, or a download link. A file no longer kept, or a host that did not answer, says so inside its frame.

**Who sees what.** Operators and viewers see the pins; only an operator sees Unpin. An agent reads each pin's name and where it points, never the file, and pins or unpins with its tools. A resident pins its own pages with its `pin_page` tool.

**Why it works this way.** Pins are few and shared so Overview stays one page everyone reads the same way. The frame is the same sealed frame as ArtifactPage, at a fixed height, so a pin cannot push Overview around.

**Decided** (#1192, the owner's answers, 2026-12-03):
- Operators, fleet agents (their `dispatch_artifact_pin` tool) and residents (their `pin_page` tool, their own pages only) pin. A pin is fleet-wide, the same on every console, 8 in all.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open any action's preview but a setup one; a person confirms, never the page.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, sealed twice: the frame has no `allow-same-origin`, and the file's own answer carries `sandbox allow-scripts`.

**Fixture note.** The four numbers and Residents are OverviewScreen's. decisions.html and its time are triage's page as on ResidentPage; after.png and e2e-report.txt are gh-9575's, as on RunEnded. report.html from gh-40a1, the text lines and who pinned are sample data.
