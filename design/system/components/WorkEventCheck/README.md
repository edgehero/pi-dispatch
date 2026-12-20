Automations > Check an event: describe an event, see which automation would start a task and why the others would not, what that task would meet now, and the rules that never take effect. A whole triggers file is checked here too.

**Planned (#1359).** Not built. Drawn whole on 15 Dec, so the page can be built from this card: every carry-over item of the old layout's cards that belongs here is in it.

**Where each part is.** The page comes first, as a person opens it. Below it, each behind a dashed label with its address, are its other addresses, what its buttons open, and its other states.

| Address | Its panels |
|---|---|
| `/automation/check` | `p-wec-form`, `p-wec-result`, `p-wec-meet`, `p-wec-others`, `p-wec-never`, `p-wec-file` |
| `/automation/check`, every row, the whole-file answers, as a viewer, and its other answers | `p-wec-meet-all`, `p-wec-file-results`, `p-wec-checks`, `p-wec-viewer`, `p-wec-states` |

**How a person uses it.**
- **An event**: the forge, the repository, what happens, who does it (taken as you say it), the labels and the number. A field another event needs shows when it applies, and the closed fold names each. Nothing is sent, queued, reserved or spent, and the text is never in an address or a log.
- **Which automation would start**, on the first screen with the form: its rule number, its name, its skill, and in one line whether it would get far. **The others** each say why not.
- **What it would meet now** (#1325): seven groups in the order the worker asks, each closed with what it comes to in a word, and the one that stops the task open. **Every row** of them is drawn under the page (`p-wec-meet-all`).
- **The order**: when it may run (the queue, quiet hours, waits), slots (locks, the repository, the project), models, room on a machine, who must agree (gates, questions), where (the venue, the job image, the proxy, branch protection), and money: the day's tokens, the job counts from the narrowest to everyone's, the dollar windows of the day, the week, the month and one model, then one run with its turns. Room on a machine comes before the gates, since the worker holds a slot there before it looks for a person's yes.
- **A row that could not be read** says not known and why. It is never drawn as passed. **Branch protection** is asked of the forge when a run starts: the console asks no forge, so the row says that, with no page to change it.
- **Never takes effect**: this deployment's one; the other two sentences are with the other answers.
- **Check a whole triggers file** moved here from the list, folded at the foot of the page and with no answer until a person asks. It is judged by the rules each service loads it by, and writes nothing.
- **A real delivery must also pass**: its signature, who did it, its repository, and that it is not the same one twice.
- **Other answers**: no rule, a comment that borrows another rule's skill, a message to the task at work, an answer to a question, an earlier rule, a local command, a quiet window, a paused queue, a row that could not be read, and the two ways it cannot be checked.
- **Behind the "?"** of What it would meet now: "Each row is one thing the worker asks before it starts this task, in its own order. What comes after the marked one is asked again once that is fixed."

**Panels.** `p-wec-form`, `p-wec-result`, `p-wec-meet`, `p-wec-others`, `p-wec-never`, `p-wec-file`, `p-wec-meet-all`, `p-wec-file-results`, `p-wec-checks`, `p-wec-viewer`, `p-wec-states`.

**The server provides.** The receiver's own filters over the triggers file, with no delivery (`checkTriggerEvent`); the whole-file check (`checkTriggersText`); and the limits, windows, roles and machines as the files and the fleet say them now. Nothing is reserved: the worker's own check at pickup stays the authority. Whether the default branch is protected is asked of the forge when a run starts: the console asks no forge.

**Who sees what.** A viewer has the whole page: it reads and changes nothing. The links to change a limit open pages a viewer reads without their buttons.

**Why it works this way.** It answers two questions a person asked in two places: which automation is it, and would it run. The sample event is billing#260's, so the marked row is the problem the rest of the console tells: build3's proxy is down.

**Added for #1359.** From the carry-over list, Automations as a viewer (this card's share), Check a whole triggers file, and every field, event and answer today's form has (`triggerCheckForm`, `renderTriggerCheckResult`).

**Added for #1325.** What it would meet, in the worker's order.

**Words that changed.** "its pause window covers every hour it could start" said never of a window, which only delays. "acme/api only" said of a GitHub label rule what it cannot say: Triage new api issues does not match because its label is another. Limits came first and quiet hours third; the worker asks when first and money last. "Answer with @pi" is "Answer @pi in comments", its name on the list. When the page was built (#1359): Branch protection read "not known: GitHub did not answer", which the console cannot say, since it asks no forge; it reads what the worker does, when a run starts. "From git, or edited by hand" is "From git or an editor", and "put the file in place yourself" went: a page sends no one to the host.

**Fixture note.** The thirteen rules, their numbers, skills, forges and folders are the fixture's triggers (`design/tools/fixture.py`), the same on the four Automations cards and on the sample deployment. Runs, money, findings, starters' changes and every id are sample data. Runs and money of 30 days and of this week are one table in `gen_work11.py` (`RULES`), so no two panels can disagree.
