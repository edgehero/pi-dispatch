One task's page while it needs you: the question, what it blocks, pi's suggestion and the council's vote, the choices with their effects, and the task's story. Under it, the same page when it asks something else, and the answer rule's own page.

**Built (#1357, #1239, #1355, #1240)**, at `/tasks/:item`, with the answer rule at `/parked/rules`. Not yet in the console: a request a council settles by itself (#1241). Beside a follow-up's state a person has Try once more, Stop following and Follow it again (which says what stands now and what each may cost from now on, and is never free), and in shadow the way to its automation, where Turn on shows its cost (#1309). Who opened the item is kept beside its title, so an operator's page says it alone. An item's other states are lines at the top of the page, drawn only when they hold.

**Which panel is where.** The card holds two pages.

| Page | Panels | When |
|---|---|---|
| A task, `/tasks/:item` | `p-wt-props`, `p-wt-story` | always, in every lane |
| | `p-wt-ask` | while it needs you: a question with its choices, a drafted answer, or an approval |
| | `p-wt-parts`, `p-wt-journey` | while it needs you, under the request |
| The same page in another state | `p-wt-approval`, `p-wt-draft`, `p-wt-cannot` | each is what `p-wt-ask` draws for an approval, for a question the answer rule drafted, and for one this console cannot answer |
| | `p-wt-preview` | the bar under `p-wt-ask` once Send answer or Decide is pressed, and the banner after Confirm |
| | `p-wt-viewer` | what a viewer reads in place of `p-wt-ask` |
| | `p-wt-states` | the card's table of the other states, each a line and at most one action at the top of the page |
| The answer rule, `/parked/rules` | `p-wt-rule`, `p-wt-standing` | its own page, opened from a drafted answer and from Don't draft these |

**How a person uses a task's page.**
- **Needs you** is the Needs you item in full (WorkNeedsYou), the same component Home and the board draw: the ask, quoted, with who asked; In short; Why you, with the council's reasons; pi suggests and what would change its mind; Blocks; Spent; the choices, each with what it does, the one pi suggests or the council advises marked; Something else, the last one, opens a box for an answer in your own words once it is picked; on each part the agent wrote, that it did; Send answer; then an accordion, under it the line that says where its words and images come from and that the images were not scrubbed: Details with their images (#1405), the first open; Links, each with its host and the mark of a link that leaves the console; **Council**, each member's vote and its reason; Checked by pi-dispatch.
- **Story** lists what happened, in order. The side lists the task's facts, This work, and Under the hood.
- **This work** (#1309): the task's pull request (none yet, here), and once there is one its checks, review and whether it merges cleanly; what every run on the task cost together; each run with why it started and how it ended; when it was last looked at. The same words as the run page's This work (WorkRun), which draws a task with a pull request.
- **How a request is written, and who reads it**, folded: each part numbered, with who writes it, what it holds and who reads it; what pi may send (seven fields, their bounds and what a refusal says; choices beside Approve and Decline carry no authority; an older image sends the question alone); where each part goes.
- **How an answer travels**: six steps, and who moves each on.

**In another state.**
- **An approval**: the gate and what it asks for, who enforces it, Approve and Decline with what each does, and a question back. The box for a reason, or for the question, shows once its row is picked. pi goes on after each of the three, as one more run in the same session: Approve gives that run the raised limit, $8.00, as a limit of its own; Decline and a question back leave it its usual one, $5.00. What an approval cannot do is folded under it: raise past a declared or scoped limit, enforce a deploy (such a gate is advisory), push to the default branch or hold a pull request back (both refused), merge.
- **The preview**, the one part WorkNeedsYou and the run's page draw too: which question it answers, quoted; where the answer is posted, that the session goes on, what the run holds (its own limit, or the approved one), the audit name, and Withdraw, which takes the answer back while its run has not started, so the request waits for you again. After Confirm the page says the answer, who sent it and its audit row, and offers Withdraw; once the run has started there is no undo, since pi has the answer. The terminal route is folded.
- **pi drafted an answer** (#753, #772): the draft with the sources it cites, why it may draft (the class and whether its sources answer it, each against the rule's 0.80), Open the draft, which fills the answer box, Answer myself, Drop the draft, and Don't draft these, which proposes a narrower rule. Keep it as a standing answer is a tick beside the answer. What Jev decided folds the nine classes.
- **This question cannot be answered here**: why, and where to answer it instead; where to read it, how often it was resumed, the end of its transcript, and the other reasons it can say this. An approval whose automation changed or moved since pi asked takes no answer here or on the forge: End this request stands in place of every one, as in Needs you (WorkRequests).
- **The table of states**: with the council, with Decide now; flagged by the council, with no choice picked; a draft on its way; not answered for you; being answered; answered through the fleet chat, which only operators read; on a read-only console, with no choice, effect, suggestion or vote; settled by the council; and #1309 parts 3 and 4: following up, follow-ups stopped after 3 tries, or sooner because the same failures came back or the reviewer found the same again (#1310), in shadow on GitLab, a To do that is ordered or reminded later (#1470), with who said so, its day, their note, its follow-ups waiting until it is reported, and It came early or Done…, Another day, which keeps who ordered it and the note, and Take it back or Show it now; a report in line, with what was sent and Withdraw; a report whose run did not start, with Send it again; one whose day passed; one whose words could not be read; a conflict while it waits, its issue closed while pi works or before it started.

**The answer rule's page.** What starts a draft, the job and its $0.05, 30 days of sent, edited, dropped and passed on with their cost, how much it may do in each project (Send without me is locked, OQ-051), what it may draft and never drafts, today's answers sent from a draft, and the rule as its file holds it, read only. A person changes or adds a rule here, after a preview; no tool can. Standing answers are beside it.

**What a viewer sees** (`p-wt-viewer`). What it is, its priority and how long it has waited; how many blocks, choices, details, images and links pi sent (Something else is the page's own, so it is not counted); the council's outcome; that there is a draft, or who answered and when; the story's times. No title, words, choices or file names.

**Panels.** `p-wt-ask`, `p-wt-story`, `p-wt-props`, `p-wt-approval`, `p-wt-preview`, `p-wt-draft`, `p-wt-cannot`, `p-wt-viewer`, `p-wt-rule`, `p-wt-standing`, `p-wt-parts`, `p-wt-journey`, `p-wt-states`.

**The server provides.** The request's fields and the council's outcome (#1238, #1240), the planner's check of whether an answer can be built here and what it would hold, the answer rule, its drafts and the standing answers (#753), the work record, and the run's facts. Agent text is shown to operators only, inside a frame that says pi wrote it.

**Why it works this way.** A person answers better with the effect of each choice and what is at stake in front of them, on one page with the task it belongs to. The question leads; everything about how requests work is under it or folded.

**Added for #1357 and #1239.** Every item of the carry-over list that names this card. Three old words gave way to newer decisions: an answer rule is changed here by a person, not by hand in triggers.json (#1293); a council takes the draft's place on a question with named choices, so a draft is drawn for a question in words (#1240); and a follow-up in shadow is GitLab's and Azure DevOps', since follow-ups are on (#1309, 9 Dec).

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data. The tasks api#152 and api#118 and their runs are sample data for the states they draw.
