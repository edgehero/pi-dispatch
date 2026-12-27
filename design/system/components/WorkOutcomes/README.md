System > Runs > Outcomes: what the runs of 7, 30 or 90 days delivered, split six ways, with the runs behind each number and what the numbers miss.

**Built (#1308).** In the console at System > Runs > Outcomes, light and dark, as this card draws it. It reads and changes nothing, but for one setting: whether a machine follows what its runs deliver, with its preview and Confirm.

**How a person uses it.**
- **What the runs delivered**: pull requests, merged with closed and open beside it, merge share, first pass, time to merge, what one merged cost; then what plans carried for it at list price, never in one sum with what was paid; merged with no touch; completed with no change; reverted; checks failed after the merge; stable. Each share says how many it is of.
- **A number is a link** to the runs behind it (`?show=`), in the list under it.
- **What these numbers miss**: the forges nobody follows, the runs nobody followed and since when, a record that was lost, and the states with no number at all: could not be read, not followed yet, switched off, and nothing in these days. Nothing is a zero that nobody can vouch for: it says not known.
- **Split** by project, repository, automation, skill, model or forge (`?by=`). A name narrows the whole page to it, and stands as a chip that takes it off again.
- **The runs behind them**: the task, the run and how it ended, its pull request and how that ended, checks at the head with a word where the run changed CI or review files, the review, what followed the merge, and what it paid. 25 a page.
- **The week** (#1572) and **What it learned** (#1327): the two panels under the list. WorkWeek draws both in every state.

**Panels.** `p-wo-numbers`, `p-wo-states`, `p-wo-by`, `p-wo-list`, `p-wo-week`, `p-wo-learn`.

**The server provides.** The outcome records joined with every machine's run records (docs/outcomes.md), by the one reader Spend, Models and the portfolio snapshot use.

**Why it works this way.** Delivered work is the measure, and a measure nobody can check is not one: so each number opens its runs, and what is missing stands above the split, not in a footnote.

**Changed for #1308.** Opened is Pull requests: a run may work on one an earlier run opened. The split comes before the list and across the page, since eight columns do not fit beside it. New are the forge split, plan use apart, Stable, What these numbers miss and every state. Toward goals is gone: Projects > Timeline and a project's Roadmap draw goals since #1363. The week and What it learned moved whole to WorkWeek.

A viewer reads every number: the records hold no text. An agent token reads the numbers and the runs, and no repository or task.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
