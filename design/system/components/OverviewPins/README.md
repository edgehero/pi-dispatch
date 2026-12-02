Overview with a Pinned row: kept files and pages an operator pinned, so a resident's daily report or the latest screenshot is the first thing the console shows.

**How a person uses it.**
- **Pinned** sits under the four numbers and Residents. Each pin is a card with its name, whose it is and its host:
  - an HTML page in a frame 150px high, its scripts running sealed (a chart can be hovered there too), with Open for the full view;
  - an image, drawn small;
  - text, its first lines;
  - anything else, a download.
- **A resident's page** follows its latest copy. **A run's file** is that one file; once its host's retention removes it, the pin says *No longer kept* and stays until someone unpins it.
- **Unpin** on each pin opens a preview (ArtifactStates). Pin sits beside Open in a run's Artifacts and a resident's Pages.
- On a phone the pins stack, one per row.

**Panels.** `p-needs`, `p-waiting`, `p-active`, `p-spend`, `p-ov-residents`, `p-ov-pins`.

**The server provides.** The pins from Valkey (each a host, a run or resident, and a name), who pinned it and when, and per pin what its host keeps now: kind, size, updated time, first lines for text, or that it is no longer kept or the host did not answer.

**Who sees what.** Operators and viewers see the pins; only an operator sees Unpin. An agent reads each pin's name and where it points, never the file.

**Why it works this way.** Pins are few and shared so Overview stays one page everyone reads the same way. The frame is the same sealed frame as ArtifactPage, at a fixed height, so a pin cannot push Overview around.

**Assumed until decided** (#1192's questions):
- Operators pin; a pin is fleet-wide, the same on every console, up to 8.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open a short list of actions: re-run, answer its own resident's question, pause its own resident.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, in a frame with no origin of its own. A separate address for kept files (#1192, question 5) is not drawn.

**Fixture note.** The four numbers and Residents are OverviewScreen's. decisions.html and its time are triage's page as on ResidentPage; after.png and e2e-report.txt are gh-9575's, as on RunEnded. report.html from gh-40a1, the text lines and who pinned are sample data.
