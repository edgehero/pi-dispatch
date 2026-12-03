Every state around a kept page: pinning and unpinning, where Pin sits, what the frame allows, how a page reads in each setting, the messages a page may send, and who sees what.

**How a person uses it.**
- **Pin.** A preview: every console shows it, to every operator and viewer, until unpinned; a resident's page follows its latest copy; the count against the limit, shared by people, agents and residents; audited as `artifact-pin`.
- **Unpin.** A preview: it leaves Overview everywhere and the file is not touched; audited as `artifact-unpin`. A person's unpin of a page its resident pinned holds it unpinned for 7 days.
- **Where Pin sits.** Beside Open in a run's Artifacts and a resident's Pages; a pinned file says Pinned.
- **What the frame allows.** One line each: the sandbox, inline scripts and styles, `data:` images, nothing by address, still sealed opened by itself, framed by the console only, and what no policy closes.
- **A viewer presses the same button.** The preview reads *What the page asks for* and says only an operator can confirm; nothing was sent.
- **How a kept page reads**: scripts on, scripts off (today's policy), HTML off (text), no longer kept, host not answering, messages dropped (counted, never acted on).
- **What a page's button may send.** Five ways to go somewhere, any action's preview but a setup one, and anything else dropped and counted.

**Panels.** `p-artifact-pin`, `p-artifact-unpin`, `p-artifact-pin-where`, `p-artifact-frame`, `p-artifact-viewer`, `p-artifact-who`, `p-artifact-states`, `p-artifact-messages`.

**The server provides.** The pins and the limit, the settings that decide how a page reads, and the previews' tickets. The dropped count is the browser's own, for as long as the page is open.

**Who sees what.** Operator: pins, unpins and confirms. Viewer: sees pins, opens pages with their scripts, reads what a button asks. Agent token: reads each pin's name and where it points, never the file; pins and unpins with its tools. Resident: pins and unpins its own pages with its tools.

**Why it works this way.** The shapes are closed so a page reaches only what the console decided to offer, and every action goes through the preview a person reads. Dropped messages are counted so a person can see a page trying.

**Decided** (#1192, the owner's answers, 2026-12-03):
- Operators, fleet agents (their `dispatch_artifact_pin` tool) and residents (their `pin_page` tool, their own pages only) pin. A pin is fleet-wide, the same on every console, 8 in all.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open any action's preview but a setup one; a person confirms, never the page.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, sealed twice: the frame has no `allow-same-origin`, and the file's own answer carries `sandbox allow-scripts`.

**Fixture note.** The files are as on OverviewPins. The dropped count, the time and the console pages in the list are sample data. Action names are the console's own: `rerun`, `question-answer`, `resident-pause`.
