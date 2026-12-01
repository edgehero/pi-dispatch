A resident's page with its **living page** first: what the resident is doing, in its own blocks, with the questions it asks you. Today the page shows only how the resident runs (segments, beats, restarts, the feed, the entry, the audit), never its work.

**How a person uses it.**
- **One status line** under the title: segment, beat, restarts and today's money, said once.
- **Its page** (`p-lp-page`), drawn from the file the resident writes:
  - its summary line, with its tone;
  - its numbers;
  - **Waiting on you:** each question with the cue's fixed words, what it is about, and one button per answer. An answer goes to the resident's inbox;
  - its tables and lists, a list folded.
- **What it gets** (`p-lp-gets`), one line per kind as a run's Loaded card: image, models and keys by name, what it reaches and reads, its exchange, its page.
- **Segments** (`p-lp-segments`): started, lasted, why it ended, settled. How a segment settles is said once, under the table.
- **Pages** (`p-lp-pages`, #1162): the HTML pages it keeps in `/pages`, each opened as a page with scripts, forms and loads blocked.
- **More** (`p-lp-more`): the lifecycle feed, its entry and its audit, folded.

**Panels.** `p-lp-status`, `p-lp-page`, `p-lp-segments`, `p-lp-gets`, `p-lp-pages`, `p-lp-more`.

**The server provides.**
- **Today:** everything ResidentDetail draws.
- **New:** the entry's `"pages"` with `"questions": true`, two mounts (`/pages` read-write, #1162; `/inbox` read-only, #1166), the worker's reader of `page.json` with its checks, `resident:page:<name>` in Valkey, a question record per question block, and each answer as a file in `/inbox`, as a steer message reaches a job (ResidentPageFlow).

**Who sees what.** Operators read the page and answer. A viewer sees its state, its time and its questions' fixed words (ResidentPageStates). An agent reads ids, counts and the cue words only.

**Why it works this way.**
- **Its work first.** A person opens a resident to see what it did and what it needs; how it runs is a line and a fold.
- **Each fact once.** Today the spent hold is said six times on two pages.
- **Fixed blocks, not HTML.** The resident reads issues, so its words can carry anyone's text. The console draws them with its own components, escaped, under its own CSP.
- **Questions are the skills' questions.** Same words, same Parked list, same person-only answer.


**The file, version 1** (`page.json`, at most 64 KiB):

| Field | What it holds |
|---|---|
| `version` | 1 |
| `updatedAt` | when the resident wrote it, UTC |
| `tone` | `ok`, `attention`, `failed` or `idle`: the page's own state, drawn as a glyph and a colour |
| `summary` | one line, up to 200 characters |
| `blocks` | up to 20, drawn in this order: numbers, then questions, then the rest as written |

| Block | What it holds |
|---|---|
| `numbers` | up to 6 items: a `label` (40 characters), an integer `value`, an optional `tone` |
| `table` | a `title`, up to 6 `columns` and 50 `rows`; a cell is text, an integer, `{"item": "github:owner/repo#n"}`, `{"job": "gh-03a9"}`, `{"time": "…Z"}` or `{"status": tone, "text": …}` |
| `list` | a `title` and up to 20 items, folded |
| `text` | up to 2,000 characters |
| `question` | `key`, `cue` and `options` as a skill's question uses them, the `question` (4,000 characters), an optional `item`; with `options: "choice"`, 2 to 4 `choices` of a `key` and a `label`. At most 3 open |

An item links only when its repository is in the resident's `reads`, and a run id only when the run exists. Anything else in the file refuses the whole page with its reason (`page-too-big`, `page-invalid`, `page-too-many-questions`), and the last good page stays shown beside it.

**Fixture note.** triage, its host, entry, segments, feed and audit are the fixture, as on ResidentDetail. Its page is `design/examples/resident-page.triage.json`, sample.
