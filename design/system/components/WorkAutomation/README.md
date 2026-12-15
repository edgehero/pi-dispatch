One automation: its sentence and switch, what needs you from it, its chain, what applies to its jobs, merging by risk, delivered work, follow-ups and what its jobs hold.

**Proposed (#1352).** Not built. It draws this page in the Work first shell, with what the open issues named below add to it.

**How a person uses it.**
- **Needs you** (#1462): first, and only when something waits. The Needs you item Home, the board and a task draw (WorkNeedsYou), filtered to this automation, as rows: the most urgent first, at most 3, then Its tasks for the rest. Here web#415's approval. A task's request has its home on its task, where it shows in full; an automation's own request (a stop after failures, an always-on automation's question) has its home here. Answering here settles it on Home and the board.
- **Its chain** (#1310): the boxes this automation sets (here plan, build, checks, review, repair, land), each with how it is set and, over 30 days, how many passed it and how many went to a person. Each "went to you" opens Its tasks with those tasks, the waiting ones first. A step that is off, unset or in shadow, so does nothing yet, is dashed. Another automation has another chain.
- **Inside Build** (#1355): the steps frontend-fix declares under `steps:` in its SKILL.md on acme/web's main, each with its id and the skill it calls. They are the repository's, read at the commit each job pins; Skills in web opens the project's Skills view.
- **What applies to its jobs** (#1325): every bound in the order pi-dispatch checks it, each linked to where it is changed. The first that would hold a job now is marked; here none.
- **Merging, by what a change touches** (#1315): risk classes from the changed paths, each with its shadow record.
- **Delivered** (#1308), **What its jobs hold** (#1311) and the agent with its guarantees (#1320).
- **Follow-ups** (#1309): on unless the project opts out in its Settings, and what on means for a person who never opened the form: each is a paid run that starts by itself, how many at most and what they come to in all. What they act on (failed checks, merge conflicts), how many tries a pull request gets, what each may cost and what one task may cost in all, what they did in 30 days, and the four reasons they stop and hand the task to a person, each with the word its record keeps. Change opens the Edit tab (WorkAutomationEdit); Put in shadow records what they would send and sends nothing, and Turn off does neither: both apply at once, with an Undo, for they only stop new runs, and the card says which they are. In shadow or off the button is Turn on, which shows what it may cost first. GitHub and Forgejo only: on GitLab and Azure DevOps they stay in shadow until each forge's checks are measured.

**Panels.** `p-wa1-you`, `p-wa1-chain`, `p-wa1-applies`, `p-wa1-merge`, `p-wa1-delivered`, `p-wa1-follow`, `p-wa1-hold`.

**The server provides.** The trigger, the requests that wait from its tasks and on it, its work records and outcomes, the bounds the worker checks (triggers, scoped limits, windows, models, pause windows), the merge grant's classes and shadow record, and which live hosts can run it (#1321).

**Why it works this way.** A person reads an automation as a sentence first, then what it delivers, then what limits it.

**Added for #1309.** The follow-up settings and their stop reasons, from the carry-over list. Follow-ups read On, as the owner decided on 9 Dec; the card drew them in shadow before.

**Added for #1462.** Needs you at the top, and the counts that went to a person as links, as the owner asked on 14 Dec.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
