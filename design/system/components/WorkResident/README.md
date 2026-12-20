An always-on automation's own page. Its first screen says how it stands, what it asks you and what its page says; beside them what it did, what it spent, the pages it keeps and what it gets. Its Messages and its History are tabs.

**Built (#1359)**, at `/automation/residents/<name>` with its Messages, Edit and History tabs, light and dark, its To do with #1462: a page of version 2 asks for one, ticked, ordered until a day and reported on this page, the report in its inbox. Its log from another machine waits for the next part of #1359 (work on other machines), and its page names the machine that holds it.

**How a person uses it.**
The card draws the page first. Under a dashed line come its other tabs, each with its address, and then the card's own explanation: a part opened, a state, another automation, the page as another role reads it. Those are marked *For whoever builds it, not on the page*, and no page draws them together.

**What is on which tab.** Every choice a tab offers is a link with its own address, so it works with no script.
| Tab | Address | Panels |
|---|---|---|
| Overview | `/automation/residents/<name>`, as today | the status line, Needs you, Its page, and beside them What it did, Spend, Pages it keeps and What it gets |
| Messages | `/automation/residents/<name>/messages` | the box, the thread, what its worker read for it, who is told |
| Edit | `/automation/residents/<name>/edit` | WorkResidentEdit |
| History | `/automation/residents/<name>/history?log=follow` | segments, its log, More (the feed, the audit, its entry) and Delete; `?segment=41` opens that segment's log |

- **Status line**: its state, uptime, machine, beat and the day's money. Its segment, its lease and its restarts stand under History and What it gets.
- **Needs you** (#1462): first, and only when something waits. Its question in full, as a task draws one: this page is its home. The same item is a row on Home and a card on the board, and answering on any of them settles all three. Priority, In short, pi suggests, each choice's effect, details and links are each optional.
- **Its page**: drawn from the file it writes: its summary with its tone, its numbers, a table, a list and a text, in its own order. Its worker reads the file once a minute. Folded at its foot: how its page works, in seven steps and five rules, and what page.json may hold, its size, its five blocks and their bounds, and the four reasons a page is refused. **In each state**: live, not switched on, none yet, refused with its reason and the last good page, stale, stopped, not known.
- **What it did**, **Spend**, **Pages it keeps**. **What it gets**, folded: its image, command, machine, size and who holds its lease; each model with its rate, its Model login (a key, or a subscription and whether its calls are billed) and its keys by name; what it reaches; what it reads, its exchange and its messages. More than two models stand under one line.
- **Messages** (#1266): the box with its own preview; the thread, each message with its state and the one answer under it; messages between two that name each other; Withdraw. One still open after 7 days expires. **What its worker read for it** (#1263): the text of an issue, marked as from outside, at most 30 an hour; a side that calls a model holds no forge token.
- **Segments**: started, lasted, why it ended and what it settled. One with no verified exit line settles at what it reserved, so the next one that day runs without its keys and settles nothing. **Its log**: the end of the current one as it comes, and each segment's, to 16 MiB. Operators only. **More**: the feed, which holds the jobs on the repositories it reads, the audit and its entry with a marker where a secret is, naming the machine that holds the files.
- **Delete** stands at the foot of History, as on every automation, and has an Undo that writes the entry back. While another entry names it in its exchange or its messages the file would not load without it, so the delete is refused in the planner's words. The way on is one change that also takes it out of every entry that names it.
- **Its other questions**: a To do (#1470), which is what only a person can do outside pi-dispatch, with its steps and the day it is needed by; a question that carries only its words and choices; and what was answered today, by whom, and whether it is in its inbox.
- **Pause** needs no Confirm; **Resume** and **Restart** do. A pause the Assistant made says so and for whom.

**Panels.** `p-wrs2-status`, `p-wrs2-you`, `p-wrs2-page`, `p-wrs2-feed`, `p-wrs2-spend`, `p-wrs2-pages`, `p-wrs2-gets`, `p-wrs2-messages`, `p-wrs2-reads`, `p-wrs2-trail`, `p-wrs2-segments`, `p-wrs2-log`, `p-wrs2-more`, `p-wrs2-delete`, `p-wrs2-page-states`, `p-wrs2-how`, `p-wrs2-format`, `p-wrs2-todo`, `p-wrs2-plain`, `p-wrs2-answered`, `p-wrs2-gets-more`, `p-wrs2-gets-lost`, `p-wrs2-messages-states`, `p-wrs2-messages-send`, `p-wrs2-messages-roles`, `p-wrs2-delete-refused`, `p-wrs2-delete-pair`, `p-wrs2-delete-alone`, `p-wrs2-viewer`, `p-wrs2-agent`, `p-wrs2-states`.

**The server provides.** The resident's status, lease, stored pause and closed segments; its page and its state (#1164), its questions and their records (#1166, #1462); its messages (#1266); the items its worker read and the hour's count (#1263); its kept pages (#1162); its log, feed copy, audit file and entry, from the machine that holds them; pi's catalog for the rates. **New**: a delete that also changes the entries that name it. Today's planner (`resident-plans.mjs`) changes one entry at a time, and either side of a pair alone is refused, so a pair comes apart only by hand in the file.

**Why it works this way.** A person opens it because it asks something or because something is wrong, so those lead. The rest is in tabs and folds, since a thread, a log and a page in full are each long.

**Who sees what.** An operator sees all of it. A viewer reads states, times, segments and spend, its models by name with their rates, its machine, size and lease, that its page asks for a look, and its messages' states; never its words, purpose, image, hosts, keys, entry, log, audit or a reason code. An agent token reads ids, times, counts and closed words. **Its Messages panel is drawn for an agent token, with its counts and states and never a word** (settled on 15 Dec: the card said counts only, the console drew no panel, and Its page already gave its counts). It may pause one, which only stops spending; Resume and Restart are a person's, and an agent token is refused both.

**Added on 15 Dec**, from the carry-over list: its page in full and in each state, the folds, what a resident gets with its Model login, segments, page.json and how its page works, its log, the fleet chat acted, the viewer's and the agent token's version (#1359); talk to a resident (#1266); issue text through the worker (#1263).

**Where a newer decision changed the old words.** The old page was one long column with Waiting on you inside Its page; its questions are now the Needs you item, at the top (#1462). A question took three kinds of answer; it may also be a To do (#1470). *Residents* is *always on* to a person, and the fleet chat is *the Assistant*, except where a record's own words are quoted.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
