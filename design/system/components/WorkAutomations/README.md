Automations: everything that makes pi start on its own, each as one sentence, grouped by what starts it, with the week's schedules, what can never take effect and the starters. Below the page: the starters' own pages.

**Built (#1359)**, at `/automation`, which the Triggers list's old addresses open, and `/automation/starters`. Not yet in the console: a starter's upgrade, its roll back and the states they need (#1324), drawn as a tile naming it; a starter's own page in this card's layout, with Apply a starter; the Map tab, with #1359's map; and a workflow that stopped for a person above the Learning line, which its dispatcher's page says.

**Where each part is.** The page comes first, as a person opens it. Below it, each behind a dashed label with its address, are its other addresses, what its buttons open, and its other states.

| Address | Its panels |
|---|---|
| `/automation` | `p-wau-kinds`, `p-wau-count`, `p-wau-list`, `p-wau-ask`, `p-wau-never`, `p-wau-week`, `p-wau-templates` |
| `/automation`, its rows opened, the switch, as a viewer, and its other states | `p-wau-rows`, `p-wau-folded`, `p-wau-switch`, `p-wau-viewer`, `p-wau-states` |
| `/automation/starters` | `p-wau-applied`, `p-wau-gallery`, `p-wau-outside`, `p-wau-proposal` |
| `/automation/starters/<name>`, not applied | `p-wau-readme`, `p-wau-parts`, `p-wau-apply`, `p-wau-files`, `p-wau-apply-preview` |
| `/automation/starters/<name>`, applied: its README, parts and files too | `p-wau-upgrade`, `p-wau-back`, `p-wau-upgrade-more` |

**How a person uses it.**
- **The first screen** answers four things: what starts by itself, whether it is on, whether one needs you, and how to add one (New automation, a sentence, or a template).
- **By kind** counts the list and narrows it. Needs you is its first choice. A project narrows it too. Under it, one line says how many can start work, how many cannot now, what starts next, and what this week's starts paid.
- **Your automations** is one list of every kind: on the forge, a group per forge; on a schedule; always on; watching; learning. In each group the rows that need a person come first. Always on shows those and folds the rest behind their count. Learning is one line: in shadow it starts nothing by itself. A workflow that stopped for a person stands above that line, with its mark.
- **A row** has the status slot, with the most urgent thing that waits (asks you, yours to decide, needs a fix) and empty when nothing does; its name, its project, and "1 needs you"; its sentence; its last start; and its state. At most two chips a row.
- **The arrow at a row's end** opens the rest, and no row is open when the page opens. Its rule number; this week; what it runs, with which model and where; who may start it, and that a GitHub, GitLab or Forgejo rule listens in every repository pi-dispatch is connected to; its last run; its next start, and whether that is on time; its runs in 30 days; the starter it came from; what it adds (costs more, reaches, writes, asks, narrows, spent), each a word; a line where the forge would surprise a person; and Open, Edit, or Arm again.
- **A rule's number** is its row in the triggers file, the same here, on its page, in previews and in the audit log.
- **The state**: On and Off are the switch. Shadow, Waiting, Paused, Running, Crash loop and Spent are words with a glyph. A spent one-shot is struck through, keeps its row, and has Arm again.
- **The switch** writes the rule's field `off`. Off applies at once, with the done banner and its Undo: it stops new starts only, and what it started goes on. On opens a preview under its row. Always-on and learning automations have no switch: they are paused and resumed on their own page.
- **The next 7 days**: a lane a schedule and a lane a pause window, each with its name above it, with runs it had filled, starts to come outlined, starts that will be refused crossed, and the now line. A start inside a quiet window stands where the window ends. It is the same strip on a phone.
- **Never takes effect** stands only where the files prove it. This deployment has one: a job cap above a dollar window that applies to it, on a rule whose every model is billed per run. A model that a plan covers reserves no dollars, so a rule that may draw one starts. The other two sentences are with the states: a rule an earlier one always takes, and pause windows that together cover the whole week. One window only makes work wait.
- **Or say it** hands the sentence to the Assistant, which drafts and previews it. With no Assistant it says so, and leads to the form.
- **Start from a template** shows three, and All 9 leads to `/automation/starters`. One that is applied and has a newer copy is named there with Upgrade.
- **Applied here** (`/automation/starters`): each applied starter with its state, when and from where, Upgrade, Roll back after an upgrade, and Undo. The states are Differs on a named machine, A newer copy, Edited here, Up to date and Not known; their table is closed when the page opens. When several are true the row says the first in that order and names the next under it: another machine's files can make a job run something else, a newer copy has an act, and an edit only says what an upgrade keeps.
- **The nine**: each with its own summary, its day cap, a typical day, where it works and its roles, read from its `starter.json`.
- **From a folder or GitHub**: the name, the source at one full commit, the digest of what was read (`filesDigest`), every file in full, and the refusals. A new commit of one you applied is typed here.
- **In the Assistant**: the card it proposes a built-in starter with. It opens the starter's own preview.
- **A starter's own page**: its README, its parts, the form (forge and repository, folder, or both; parts to leave out or add; a lower day cap), its files, and one preview of every write. A folder that is in a project already gets no new project and no day cap: the starter shares that project's, and the preview says which. The console writes every file of a starter whatever part is left out.
- **Its upgrade** (#1324), file by file and part by part: a changed file as a diff; a file you edited kept unless Replace my edit is ticked; a part you changed kept, with the new version beside it; a part the new version needs added, an optional one offered, one it drops removed with its skill; and each thing it may do more of on a line of its own. **Roll back** goes one step, through the same preview. **What other upgrades say** has the sentences Light dev help has no case for: a page it keeps, changed or yours, a higher day cap, a new role, and the two ways a write is refused.
- **Check a whole triggers file** moved to Check an event (`p-wec-file`).
- **Behind the "?"** of The next 7 days: "A pause window makes work wait until it ends. It never refuses it. A window on a repository holds forge tasks, one on a folder holds schedules, and one on everything holds both."

**Panels.** `p-wau-kinds`, `p-wau-count`, `p-wau-list`, `p-wau-ask`, `p-wau-never`, `p-wau-week`, `p-wau-templates`, `p-wau-rows`, `p-wau-folded`, `p-wau-switch`, `p-wau-viewer`, `p-wau-states`, `p-wau-applied`, `p-wau-gallery`, `p-wau-outside`, `p-wau-proposal`, `p-wau-readme`, `p-wau-parts`, `p-wau-apply`, `p-wau-files`, `p-wau-apply-preview`, `p-wau-upgrade`, `p-wau-back`, `p-wau-upgrade-more`.

**The server provides.** Every row of the triggers file with its chips, its last run, its runs in 30 days and its spend since Monday (`triggerListOf`, `automationRows`); each schedule's next start, machine and stalls; the pause windows; always-on automations, dispatchers, roadmap drive, councils and merge grants with their state; how many requests wait on each (#1462); the starters and the ledgers of what is applied, with each machine's digest from its doctor (#1324).

**Who sees what.** An operator switches, edits, arms, applies, upgrades, rolls back and undoes. A viewer reads every row, the week, the counts, the starters and what is applied, and runs the event check; the purpose of an always-on automation, its page's words and the place of the triggers file are held back.

**Why it works this way.** Rules, always-on automations, watches and dispatchers are kinds of one thing to a person: a reason pi starts. Their own pages keep their exact words.

- **What is folded.** A person looks for what waits on them, then for one automation by its name or its sentence. Its rule number, its model, its chips and its last run answer a second question, so they wait behind one arrow. A green check on every healthy row would say nothing, so the slot stays empty there.
- **How much is on it.** #1352 exists because the console overwhelms, so the page holds about as many words as the first drawing of it did. What a builder must know is here and in the parts under the dashed labels, not on the page.
- **The project beside a name** is where its runs were. A GitHub, GitLab or Forgejo rule on a label cannot name a repository; only Azure DevOps and a schedule can. So a sentence does not claim one, and two label rules have two labels.
- **Off needs no Confirm** because it only stops new starts; On can spend, so it previews.

**Added for #1359.** From the carry-over list: Every kind in one list, Rule rows, Schedule strip, Starter gallery, Automations as a viewer (this card's share), and Apply a starter, which moved here from WorkAutomationEdit. The Watching group the issue asks for, and the switch with its two moments.

**Added for #1324.** Upgrade preview, Roll back one step, Applied-starter states and Outside starters.

**Added for #1325.** The status slot at the start of each row, at most two chips a row, and Never takes effect.

**Added for #1462.** A count of what waits on each automation, as the owner asked on 14 Dec. Fix billing issues and ops-desk count too, since Needs you holds an item of each.

**Words that changed.** "When an issue in web gets the label" became "When an issue is labelled": no rule can say the first. Fix billing issues has a label of its own, `pi:fix-billing`. "See the change" is gone, since Upgrade opens it and writes nothing before its Confirm. The six templates of before are the nine starters that ship. Docs nightly runs one OpenRouter model: with a pool of plans it could start, and then no file proves it never does. "Trigger" is "rule" everywhere, with the same number.

**Fixture note.** The thirteen rules, their numbers, skills, forges and folders are the fixture's triggers (`design/tools/fixture.py`), the same on the four Automations cards and on the sample deployment. Runs, money, findings, starters' changes and every id are sample data. Runs and money of 30 days and of this week are one table in `gen_work11.py` (`RULES`), so no two panels can disagree.
