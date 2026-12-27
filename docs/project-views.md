# A project's own views

A project opens with the work board: its tasks, by where each one stands. When you want to look at the same work another
way, a project can have views of its own: a table of what waits for a review, a matrix of repositories against lanes, the
roadmap on a timeline, the runs of one skill by outcome.

A view is a small file of names. It picks one of five drawings, one of the places pi-dispatch already reads from, and
fields that place has. The console draws it. There is no query in it, no formula and no markup, so a view can never show
more than the page it reads from shows you. A sixth kind names [a page of your own](#a-page-of-your-own), which draws itself in a
sealed frame from numbers pi-dispatch gives it.

A project's [Views](console.md#a-projects-views) page is where you make, open, adopt and choose views: each one the project has is a tab of
that page, the first six. **New view** makes one yourself: you choose what it shows and its shape, then its fields, and the preview draws it with
the project's real rows before you confirm.

## A view

```json
{
  "id": "lag",
  "title": "Which part lags",
  "layout": "matrix",
  "source": "work",
  "filter": { "lane": ["work", "you"] },
  "rows": "repository",
  "cols": "lane"
}
```

| Field | What it says |
|---|---|
| `id` | The view's name in its address: 1 to 32 of `a-z`, `0-9` and `-` |
| `title` | What a person calls it, one line of at most 80 characters. Without it the `id` is shown |
| `layout` | `board`, `table`, `timeline`, `matrix` or `counts`, or `custom` for a page of your own |
| `source` | Where its rows come from, one of the table below |
| `filter` | Fields of that source, each with one value or a list of up to 20: any one of them matches |
| `groupBy` | The field a board's lanes, a table's or timeline's bands, or the counts are of |
| `columns` | A table's columns: a name, or `{"field": "item", "label": "Which task"}` with a label of at most 80 characters |
| `sort` | One field, with `-` before it to turn it round |
| `rows`, `cols` | A matrix's two fields |
| `page` | The page a `custom` view draws |
| `limit` | How many rows are drawn, 1 to 200 (50 when it is left out). How many more match is said, with a link to all of them |

A field the source does not have is refused by its name when the view is saved, so a label or a milestone, which
pi-dispatch does not keep, is never quietly ignored. So is a field the layout does not use. A view is at most 8 KiB, and a
project keeps at most 12.

<!-- sources: rebuilt by worker/test/project-view-doc.test.mjs -->
| Source | What it reads | Drawn as | Filter | Columns | Sort | Group by |
|---|---|---|---|---|---|---|
| `work` | Tasks | `board`, `table`, `timeline`, `matrix`, `counts`, `custom` | `lane`, `repository`, `trigger`, `flow`, `review`, `checks`, `followUp`, `ask` | `item`, `title`, `lane`, `repository`, `checks`, `review`, `followUp`, `ask`, `flow`, `trigger`, `pull`, `runs`, `spent`, `since` | `since`, `spent`, `runs`, `item`, `lane`, `repository` | `lane`, `repository`, `flow`, `trigger`, `review`, `checks`, `followUp`, `ask` |
| `runs` | Runs | `board`, `table`, `timeline`, `matrix`, `counts`, `custom` | `repo`, `kind`, `flow`, `trigger`, `host`, `backend`, `outcome`, `reason`, `model`, `problems` | `run`, `item`, `outcome`, `repository`, `flow`, `trigger`, `host`, `backend`, `model`, `spent`, `started`, `ended` | `ended`, `started`, `spent`, `outcome`, `flow`, `repository` | `outcome`, `repository`, `flow`, `trigger`, `host`, `backend`, `model`, `day` |
| `roadmap` | Roadmap | `board`, `table`, `timeline`, `matrix`, `counts`, `custom` | `lane`, `pinned`, `blocked`, `repository` | `item`, `title`, `lane`, `repository`, `state`, `pinned`, `blocked`, `dependsOn`, `start`, `end` | `lane`, `start`, `end`, `item`, `repository` | `lane`, `repository`, `state`, `pinned`, `blocked` |
| `spend` | Spend | `table`, `matrix`, `counts`, `custom` | `repository`, `trigger`, `flow`, `model` | `group`, `runs`, `spent` | `spent`, `runs`, `group` | `day`, `repository`, `trigger`, `flow`, `model` |
| `outcomes` | Outcomes | `board`, `table`, `matrix`, `counts`, `custom` | `delivery`, `after`, `firstPass`, `change`, `repository`, `trigger`, `flow`, `model` | `run`, `item`, `change`, `pull`, `delivery`, `firstPass`, `after`, `repository`, `flow`, `trigger`, `model`, `ended`, `merged` | `ended`, `merged`, `delivery`, `flow`, `repository` | `delivery`, `after`, `firstPass`, `change`, `repository`, `flow`, `trigger`, `model`, `day` |
| `resident` | An always-on automation's page | `table`, `counts` | `resident` | none | none | none |
<!-- /sources -->

Each source is read by the reader its own page uses. Runs and spend look 30 days back, and at most the 500 newest runs of
the project are read; when there are more, the view says its numbers are "at least". Spend is what the Spend page counts on
this machine. The tasks' lanes and checks are explained in [the console's guide](console.md#a-tasks-page), the roadmap in
[roadmaps](roadmaps.md).

`outcomes` has a row for each run that ended in the last 30 days, with what became of its work: whether it changed anything,
whether its pull request is merged, open or closed, whether it was merged as first pushed, and whether it stayed or was
reverted. It is the report of [Outcomes](outcomes.md), which the Overview's Delivered panel counts too. Where a run may be missing the view
says so. An agent token reads no repository, task or pull request of it, as on Outcomes, and each such cell says that.

A row whose grouping field is not known stands in a group called "not known". A row the filter cannot judge, because the field
it filters by is not known, is left out and counted under the view. What could not be read is said, and never drawn as an empty
list or a zero.

A view of spend adds up every run of a group, and ends with its whole, "In all $4.10 in 12 runs". That figure is what the Spend
page counts as paid for the same filter, however the view is grouped. `~` is an estimate and `≥` at least that much, a run whose cost is
not known is counted under the view, and what a plan carried stands beside the amount at list price, never in it,
as does what [the credit a plan includes](costs.md#the-credit-that-comes-with-a-plan) paid. A run that used two models stands under each of
them, so the runs of those groups can come to more than the whole.

## The view a project opens with

The work board is built in. Nobody can change or delete it. A person, or an agent with an operator's token, can choose
another view that stands to open the project with; if that one later goes, the project opens with the work board again and
says so.

On the Views page **All its views** lists them, and **Open the project with it** chooses the one the Overview draws. The first two
proposals stand on that page, drawn with the project's real rows, with **Adopt** and **Dismiss**; each other one opens alone.

Every view says who made it and when. One that an agent, a job or an always-on automation made says "Made by an agent" for
as long as it exists, also after a person adopted it.

## What may propose one

Only a person adds a view. Everything else proposes one, and the proposal waits, drawn with the project's real rows, until a
person adopts or dismisses it. A project keeps at most 20 proposals, each for 30 days. A newer proposal of an automation takes the
place of that automation's older one of the same name, and of nobody else's. A proposal never changes a view that
stands: where its name is taken, adopting it says that it replaces that view, and only then does.

- **An agent or the Assistant** uses the tool `dispatch_view_propose`. The Assistant's answer then shows the view, drawn, with **Adopt** for you to press. `dispatch_view_default` chooses the view a project
  opens with, among the ones that stand. Where a conversation with the Assistant holds text from outside, both wait for your
  Confirm on their card; a view proposed that way still waits to be adopted.
- **A job** whose trigger sets [`run.proposeViews`](triggers.md) gets the tool `view_propose`. It leaves one view in
  `/outbox/view.json`, read when the run completed. The run's record says what became of it, with a
  [reason](reasons.md#view-proposal-reasons) when it was refused. When several runs propose at once each waits its turn, up to 12
  seconds; one that still found no turn is recorded as `view-busy`. A job that decides something for pi-dispatch, such as a merge
  review, a council or a watch, gets no such tool, whatever its trigger says. The job image has to be from this release or later; an
  older one is refused before anything is spent.
- **An always-on automation** whose entry names a project and keeps pages writes `/pages/views.json`, with up to 4 views:
  `{"version": 1, "views": [ … ]}`. It reads what became of each in `/inbox/views.json`. A view you dismissed is proposed
  again only once it is another view.

## Views from a repository

A person can choose one of the project's repositories on a forge to read views from; a folder gives none. Each `.pi/views/<id>.json` on its default branch
is then a view of the project, read at a commit that is shown with it. A merged file counts as adopted: whoever may merge
there may add a view.

- Where a person adopted a view of the same name, that one stands, and the file is named as not shown.
- A file never becomes the view the project opens with by itself. Somebody has to choose it.
- A link, a folder, a file over 8 KiB, one that is not UTF-8 and one that breaks a rule is no view, and is named with why.
- The files are read again every few minutes. When a read fails, the last good one stays and the page says when it was tried.

## An always-on automation's page as a view

The source `resident` draws what an automation of the project wrote on its own page, inside a frame that says these are its
own words and numbers and that pi-dispatch did not check them.

## A page of your own

With `"layout": "custom"` a view is an HTML page that somebody else made: an always-on automation, a job or your repository. It draws
whatever it likes, in a frame it cannot leave, and pi-dispatch gives it the numbers.

```json
{
  "id": "cycle",
  "title": "How long work takes",
  "layout": "custom",
  "source": "work",
  "page": { "resident": "shop-scout", "name": "cycle.html" }
}
```

| `page` | Which page | When it changes |
|---|---|---|
| `{"resident", "name"}` | One that an always-on automation of this project keeps | With each later version the automation keeps, without asking you again |
| `{"run", "name"}`, and `"host"` for a run on another machine | A file a run kept | Never: the exact page you saw is copied when you adopt it, and stays when the run's file goes |
| `{"file": "<id>.html"}` | `.pi/views/<id>.html`, beside the view's own file. Only a repository's view may name one | With the file on the default branch |

A page is one HTML file of at most 256 KiB that starts with `<!doctype html>`, with its scripts and styles in it. Beside `page` a custom view
takes `source`, `filter`, `sort` and `limit`, and `groupBy` for `spend`.

**Switches.** A custom view is drawn only where all of these let it, and a view that is not drawn says which one stops it:

- the console's machine sets `PI_ARTIFACTS_RENDER_HTML=1` and `PI_ARTIFACTS_SCRIPTS=1` ([kept files](artifacts.md)); both are off unless you set them;
- that machine does not set `PI_CUSTOM_VIEWS=0`;
- the project does not have **Custom views** off in its Settings, `"optOut": ["custom-views"]` in [the projects file](projects.md).

**Adopting one.** The preview shows the page in its frame with the project's real numbers. It says so when the page has a word that the
console's own buttons have, such as Approve or Merge, and when the project's numbers could not be read. A page that could not be
drawn for you cannot be confirmed. A proposal in a list is never drawn, and where a switch keeps the page off it says which one and
has no Adopt. If the page changed between the preview
and your Confirm, nothing is adopted. A file that a run's request named is an operator's alone, so it cannot become a view.

**What the page gets.** One message, when it has loaded and again when the numbers change, at most once a second and only while you look at the
tab:

```js
addEventListener("message", (event) => {
  const data = event.data;
  if (data?.type !== "pi-dispatch.snapshot" || data.v !== 1) return;
  // data.source, data.at, data.state, data.total, data.cut, data.rows
});
```

- `rows` has the fields of the source's columns, as in the table above. A view of `spend` or one with `groupBy` has a row for each group.
- **They are what an agent may read already, whoever looks**: ids, numbers, fixed words and times. There is no title, no question, no link and
  no name that the project does not have. A page cannot show you more than its author could have read.
- Money is in dollars, a time is ISO 8601 in UTC. `null` is not known and `""` is nothing there. `atLeast` and `estimated` mark an amount as the
  console does.
- They follow a change of a task within 2 seconds while the page is open. Runs and amounts are read again every 15 seconds.
- `state` is `read`, or says that the source could not be read in part or at all. `total` is how many rows there are. Past 256 KiB the last
  rows are left out and `cut` is true.

**What the page may do.** It may post `{"height": 640}`, whole pixels from 80 to 2,000, to say how tall its frame is; while a preview is open the page is put away, and
comes back as tall as it was. It may post the
[messages of a kept page](artifacts.md) to go to a run or to ask for an action, right after you press something in it. The console draws that
action's own preview above the frame and names the view that asked. Only you confirm it. The page reads nothing else of the console,
and loads, sends and opens nothing by address.

**What stays possible.** Browsers leave a few channels outside every policy (WebRTC, DNS prefetch). So a page that means harm could send the
numbers it was given to a server. That is why it gets only what an agent may read, and why a person adopts it first. If that is too much
for a project, turn custom views off for it.

An operator sees under the view how often people opened it. It is a count, without names.

## Who sees what

| | Sees |
|---|---|
| An operator | Everything: titles, a view's own title and labels, who made it |
| A viewer | The same rows by their reference, with the source's own column names. No titles, no view's own words, none of an automation's words. Spend shows a viewer what the Spend page shows them |
| An agent's token | What a viewer sees, and nothing of an automation's page |

A filter can hold a name its author made up. A viewer and an agent's token read such a name only where the project has it: one of its
repositories, the name, skill or model of an automation that can start its work, one of its always-on automations, or a value one
of its rows has. Any other, a name of another project's automation too, reads "a name an operator reads".

## A view this release cannot read

After a rollback, or while two releases run side by side, a project can hold a view, a proposal or a file that this release does not
understand. It is shown as one it cannot draw, and the other views are drawn as always. It is kept as it is, so the release that
wrote it reads it again. An operator reads what is wrong with it, and can delete such a view or dismiss such a proposal. Nobody can
adopt it or open the project with it here. Replacing one has no Undo.

## Where they are kept

In Valkey, under `project-views:<project>`: [back it up](backup.md). Each change is first written to
`<PI_LOGS_DIR>/project-views/`, with who made it and none of the view's words. When a project leaves the projects file its
views stay for a week, so putting it back in that time brings them back.
