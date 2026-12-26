An automation's Merging tab: its risk classes from the changed paths, the floor, the reviewer, each class's record against the bar, the decisions, the grant as written, and who may switch what.

**Built (#1315).** An automation's Merging tab (`admin/src/console/panels/automation-merging.mjs`, with the parts `automation-page.mjs` held already): merge grants with risk classes, a deployment floor, the reviewer's `person` word and a bar per class, in the one layout of #1352. The owner accepted every suggested answer on 9 Dec.

**Built otherwise than drawn.** `p-wmg-decisions`, `p-wmg-grant` and `p-wmg-floor` are the WorkAutomation card's `p-wa1-decisions`, `p-wa1-grant` and `p-wa1-floor`. The grant is said in words, not as JSON. `p-wmg-states` draws only what is so of this grant now.

**How a person uses it.**
- **Classes**: low, normal, person; the files in each, what the gate needs, mode, record against the bar (10 with 9 agreeing); Turn shadow off closed below the bar and saying how far; Back to shadow.
- **The floor**: pi-dispatch's own and the deployment's mergeFloor; Add to the floor, add-only.
- **The reviewer**: approve, reject or person with a reason, shown to operators only.
- **Decisions**: each with its class, what the gate did, what you did, and whether it counts.
- **The grant** as the form writes it; Change classes.
- **Who may**: Turn shadow off a person; Back to shadow an agent token too, unless the project opts out; Stop all merging.
- **Around a grant**: merging from before the bar, shadow-only forges, stopped, record started again, and later a merge that went wrong (#1315).

**Panels.** `p-wmg-classes`, `p-wmg-decisions`, `p-wmg-grant`, `p-wmg-floor`, `p-wmg-review`, `p-wmg-who`, `p-wmg-states`.

**The server provides.** The grant and `classOfChange` in merge-grant.mjs, each decision's recorded class (`facts.files.class`), the shared shadow bar, `mergeFloor`, the reviewer's verdict, the project's opt-out.

**Why it works this way.** Everything a merge grant is lives on one tab, so Overview and History only point to it.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
