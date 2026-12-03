Every state around a kept page: pinning and unpinning, where Pin sits, what the frame allows, how a page reads in each setting, the messages a page may send, and who sees what.

**How a person uses it.**
- **Pin.** A preview: every console shows it, to every operator and viewer, until unpinned; a resident's page follows its latest copy; the count against the limit; audited as `artifact-pin`.
- **Unpin.** A preview: it leaves Overview everywhere and the file is not touched; audited as `artifact-unpin`.
- **Where Pin sits.** Beside Open in a run's Artifacts and a resident's Pages; a pinned file says Pinned.
- **What the frame allows.** One line each: the sandbox, inline scripts and styles, `data:` images, no network, no forms or popups, framed by the console only.
- **A viewer presses the same button.** The preview reads *What the page asks for* and says only an operator can confirm; nothing was sent.
- **How a kept page reads**: scripts on, scripts off (today's policy), HTML off (text), no longer kept, host not answering, messages dropped (counted, never acted on).
- **What a page's button may send.** Five ways to go somewhere, three actions, and anything else dropped and counted.

**Panels.** `p-artifact-pin`, `p-artifact-unpin`, `p-artifact-pin-where`, `p-artifact-frame`, `p-artifact-viewer`, `p-artifact-who`, `p-artifact-states`, `p-artifact-messages`.

**The server provides.** The pins and the limit, the settings that decide how a page reads, each page's dropped-message count, and the previews' tickets.

**Who sees what.** Operator: pins, unpins and confirms. Viewer: sees pins, opens pages with their scripts, reads what a button asks. Agent token: reads each pin's name and where it points, never the file; cannot pin.

**Why it works this way.** The list is closed so a page cannot reach anything the console did not decide to offer. Dropped messages are counted so an operator can see a page trying.

**Assumed until decided** (#1192's questions):
- Operators pin; a pin is fleet-wide, the same on every console, up to 8.
- Scripts are a separate setting, `PI_ARTIFACTS_SCRIPTS=1`, off by default; `PI_ARTIFACTS_RENDER_HTML=1` alone keeps today's policy.
- A button may open a short list of actions: re-run, answer its own resident's question, pause its own resident.
- A page's scripts run for a viewer too, since a viewer may open these files today; a viewer sees what a button asks for and cannot confirm it.
- Files are served from the console's own address, in a frame with no origin of its own. A separate address for kept files (#1192, question 5) is not drawn.

**Fixture note.** The files are as on OverviewPins. The dropped count, the time and the console pages in the list are sample data. Action names are the console's own: `rerun`, `question-answer`, `resident-pause`.
