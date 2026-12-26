Watch and learning: the sources and rules of a watch, its findings, the issue each keeps and the rule's board; and the dispatchers, one that decides in shadow and one that follows something in steps.

**Built (#1359)**, at `/automation/watch`, `/automation/watch/board` and `/automation/dispatchers`, light and dark: the watch, its findings, issue and board; every dispatcher, one in shadow and one in steps, with Pause, a paid Resume and Cancel, and a workflow stopped for a person as a Needs you item; a row's Change and Add open WorkAutomationEdit's watch form, Add one and How it runs's Change its learning form, and How it decides has a Change too. Not yet in the console: what a dispatcher proposes, as pi suggests, and waking a workflow by its own event alone (#1268, a tile names it in their place).

**Where each part is.** The page comes first, as a person opens it. Below it, each behind a dashed label with its address, are its other addresses, what its buttons open, and its other states.

| Address | Its panels |
|---|---|
| `/automation/watch` | `p-wwl-sources`, `p-wwl-rules`, `p-wwl-findings` |
| `/automation/watch/board?rule=`, and with `finding=` | `p-wwl-finding`, `p-wwl-board`, `p-wwl-issue`, `p-wwl-models` |
| `/automation/dispatchers` | `p-wwl-count`, `p-wwl-today`, `p-wwl-each`, `p-wwl-meet` |
| `/automation/dispatchers?id=`, one in shadow | `p-wwl-journal`, `p-wwl-engine`, `p-wwl-limits`, `p-wwl-learn` |
| `/automation/dispatchers?id=`, one in steps, and with `wf=` | `p-wwl-workflows`, `p-wwl-steps`, `p-wwl-checkpoint`, `p-wwl-how`, `p-wwl-totals`, `p-wwl-may`, `p-wwl-started`, `p-wwl-suggests` |
| all five: what their buttons open, what waits, as a viewer, and their other states | `p-wwl-delete`, `p-wwl-adopt`, `p-wwl-resume`, `p-wwl-control`, `p-wwl-stopped`, `p-wwl-letstart`, `p-wwl-phases`, `p-wwl-viewer`, `p-wwl-states` |

**How a person uses it.**
- **Sources**: how each is signed or read, its last delivery, how many a day it takes at most, and what was held back. Whether its secret is set is not known here: doctor says it on the machine that receives. A source can also be read from a file, from journald on Linux, or from Loki.
- **Watch rules**: what each starts, its findings today against its cap, the cooldowns running, and what it held back since it was added. **Change** and **Add** open their forms (WorkAutomationEdit). **Delete** previews in red, keeps the findings, and is refused while a rule reads the source or a dispatcher reads the rule.
- **Findings**: each with its decision, its result and its cooldown. Open one for its story, how sure the decision was, and its evidence: samples with secrets taken out, what the model saw, what the job asked, and a download.
- **The issue a finding keeps**: one a finding that files one, with its number as a link, its latest count and severity, closed after a quiet time and opened again when it comes back. A finding that is looked into, or ignored, has none. The rule deploys has the release in its fingerprint, so it keeps one issue a release.
- **Its board**: the six kinds of block it can hold are all drawn, each with its trace; a line holds one series. Only an operator adopts what a job proposed, freezes or unfreezes, goes back to an older version or clears it, after a preview that holds the version it was drawn from. Adopting replaces every block of the board with the proposal's, and keeps the older version. It stores data, never a query, and runs nothing.
- **Decision models**: decisions, what they chose, known spend and how many recorded no cost, over the findings kept here: at most 1,000, so past that the least it can be.
- **The dispatchers**: in numbers, a lane each for today, one card each with Pause and a Resume that previews what it may spend, and what both read and both acted on.
- **One in shadow**: its journal, each event with what was asked, the answer, what it would have done, and its proof; its day; its model and where each answer acts; what it reads and may start.
- **One in steps**: its workflows; one workflow's steps and waits; how it runs (the model, dollars, turns and minutes of a step, the range it may wait, which events wake it, its bounds); its totals against those bounds; its checkpoint, never its words; and Pause, Resume and Cancel. It has limits a workflow and none a day, and each step names one model. Resume is offered for one that is paused and for one stopped for a person. While one of these is open it still listens to its events, so a new one starts nothing: the panel says so beside Resume.
- **What it may start** (#1268): the automations a person listed for its steps. One that only reads starts at once, inside the workflow's own dollars. One that changes code is in shadow until 9 of its last 10 were right and a person lets it start, and its only target is the issue its watch rule keeps for the event. Stop every start is one press.
- **What it started**: each start and each one in shadow, with its workflow, step, target and result; Right and Wrong are a person's word on a shadow one.
- **pi suggests**: an automation a step proposed. Look at it opens New automation filled in; nothing is made until a person saves it.
- **Reload** draws the page again: these pages are not live.
- **Behind each "?"**: a watch rule "decides what is a finding: its match, its count, its window, its cooldown and its cap"; the proof "is the id the provider gave the call: with one, the call was answered; without one nothing proves it was not made or billed"; a workflow "is one thing followed in steps: each step is a fresh job of at most 30 minutes, and ends by saying when it wants to look again".

**Panels.** `p-wwl-sources`, `p-wwl-rules`, `p-wwl-findings`, `p-wwl-finding`, `p-wwl-board`, `p-wwl-issue`, `p-wwl-models`, `p-wwl-count`, `p-wwl-today`, `p-wwl-each`, `p-wwl-meet`, `p-wwl-journal`, `p-wwl-engine`, `p-wwl-limits`, `p-wwl-learn`, `p-wwl-workflows`, `p-wwl-steps`, `p-wwl-checkpoint`, `p-wwl-how`, `p-wwl-totals`, `p-wwl-may`, `p-wwl-started`, `p-wwl-suggests`, `p-wwl-delete`, `p-wwl-adopt`, `p-wwl-resume`, `p-wwl-control`, `p-wwl-stopped`, `p-wwl-letstart`, `p-wwl-phases`, `p-wwl-viewer`, `p-wwl-states`.

**The server provides.** The watch store (sources, rules, findings, traces, the board and its versions, #735, #743), the triggers file's watch forms, the dispatchers' declarations, counts, journal, pause and workflows (#1097, #789).

Not there today. The number of the issue a finding keeps is in the store (`watch:issue:*`, its `issueId`), but `makeWatchStore` gives it to no page: the page's pull request reads it, and links it. Nothing keeps that issue's history, so none is drawn. No count exists of what a source refused: the tile says what must be built. What a step proposes and starts, its word from a person, and waking a workflow only by its own event (`wake.sameFields`) are #1268. Events on a forge, releases and CloudWatch as inputs wait for OQ-055, so a dispatcher reads watch rules only. Needs you does not list a workflow that stopped for a person today: the list and Needs you both should.

**Who sees what.** A viewer reads the sources, the rules, every count, each finding's checks, its option and the probabilities, a board's number of blocks, proposals and versions, the journal's rule, answer, proof and cost, and a workflow's steps, waits and totals. Samples, queries, what the decision model saw, the board's values, an event's fields, response ids, what waits for a step, the download and every button are an operator's. Only a person changes a rule, a source, a board or a dispatcher.

**Why it works this way.** A watch decides what is an event, and a dispatcher what such an event calls for, so they share this card and the two lists link to each other.

- **Data, never instructions.** A log line and a job's words are untrusted: shown as they came, to operators only, and no finding chooses a skill, a model, a folder or a permission.
- **Proof.** "answered" stands on the provider's id; "uncertain" says there is none, and its hold stays spent.
- **A tile instead of an empty panel**, as Home does, where no code provides the data yet.

**Added for #1359.** From the carry-over list: Watch sources and rules, Finding and board, Dispatchers overview, Dispatcher journal and engine, Workflow mode, A finding's issue, Learning and watch as forms (the links to the forms, which WorkAutomationEdit draws), and Automations as a viewer (this card's share).

**Added for #1462.** Its proposals drawn as pi suggests, in place of a list of their own, as the owner asked on 14 Dec. The page has a tile until #1268 lets them exist.

**Words that changed.** A finding is a fingerprint and a count, so "5xx rate 4.2%" became "checkout, TimeoutError, 37 events", and a decision is one of investigate, file an issue and ignore. Five dispatchers of #776's first drawing are two: the kinds that are built. "Events read 1,240" counted inputs no dispatcher reads; the number is what its watch rules admit. wf-3c1a is release-watch's workflow, not a finding's result.

**Fixture note.** The thirteen rules, their numbers, skills, forges and folders are the fixture's triggers (`design/tools/fixture.py`), the same on the four Automations cards and on the sample deployment. Runs, money, findings, starters' changes and every id are sample data. Runs and money of 30 days and of this week are one table in `gen_work11.py` (`RULES`), so no two panels can disagree.
