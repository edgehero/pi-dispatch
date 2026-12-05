A resident's page (`/fleet/resident?name=`) with its **living page** first: what the resident is doing, in its own blocks, with the questions it asks you; how it runs is one line, what it gets one line per kind, and the rest is folded.

**Built (#1167, with #1162, #1164 and #1166).** Drawn as the console renders it, from the snapshot's resident row, its living page read from Valkey with its questions' records, its pages from the host that keeps them, and on its own host its feed copy and audit file.

**How a person uses it.**
- **One status line** under the title (`p-lp-status`): its segment, its beat, its restarts and today's money, a spent hold said here once; where its state holds it, one sentence more (a crash loop's *Stopped at ... after 6 failures in 10 minutes. Resume starts it from its entry.*, a refusal with what to fix, a pause, a lease held elsewhere).
- **Its page** (`p-lp-page`), drawn from the file the resident writes, its state said whenever it is not live:
  - its summary line, with its tone;
  - its numbers;
  - **Waiting on you:** each question with the cue's fixed words, what it is about, and one form per answer; once answered, who answered what and when, and whether it is in the resident's /inbox or waits for it;
  - its tables, its lists folded and its text, in its own order; an item linked only for a repository its entry reads, a run only where it exists.
- **What it gets** (`p-lp-gets`), one line per kind as a run's Loaded card: its image and where it runs (with its lease, and who holds it where that is elsewhere), its models with each one's input rate and its keys by name (more than two models folded, as *5 decision models and 1 chat model on openrouter*), what it reaches (with a grant found not holding or a proxy no check could read), what it reads, its exchange, its pages.
- **Segments** (`p-lp-segments`): started, lasted, why it ended, settled. How a segment settles is said once, under the table.
- **Pages** (`p-lp-pages`, #1162): the files it keeps in `/pages`, each with its time and size, opened inside the console (ArtifactPage, #1192): an HTML page in a sealed frame, drawn as a page where the console's host sets `PI_ARTIFACTS_RENDER_HTML=1` and its own scripts running only with `PI_ARTIFACTS_SCRIPTS=1` too, as text otherwise; *None kept* where its host keeps no file.
- **More** (`p-lp-more`): the lifecycle feed, its entry and its audit, folded.

**Panels.** `p-rd-tabs`, `p-lp-status`, `p-lp-page`, `p-lp-segments`, `p-lp-gets`, `p-lp-pages`, `p-lp-more`.

**The server provides.**
- **From before:** everything ResidentDetail drew.
- **New:** `resident:page:<name>` read whole (the page judged again by this release), its questions' records by the page's keys, the entry's `pages` and `reads`, each listed model's input rate from pi's pinned catalog, and its pages' manifest from the host that keeps them.

**Who sees what.** Operators read the page's words, answer, and see who answered what and when. A viewer sees its state, its time and its questions' fixed words (ResidentPageStates). An agent's page reads its counts and times.

**Why it works this way.**
- **Its work first.** A person opens a resident to see what it did and what it needs; how it runs is a line and a fold.
- **Each fact once.** The spent hold is said once on the page, in its status line.
- **Fixed blocks, not HTML.** The resident reads issues, so its words can carry anyone's text. The console draws them with its own components, escaped, under its own CSP.
- **Questions are the skills' questions.** Same words, same Parked list, same person-only answer.


**The file, version 1** (`page.json`, at most 64 KiB, and 8 KiB more for each question it asks):

| Field | What it holds |
|---|---|
| `version` | 1 |
| `updatedAt` | when the resident wrote it, UTC |
| `tone` | `ok`, `attention`, `failed` or `idle`: the page's own state, drawn as a glyph and a colour |
| `summary` | one line, up to 200 characters |
| `blocks` | up to 20, and up to 50 questions beside them, drawn in this order: numbers, then questions, then the rest as written |

| Block | What it holds |
|---|---|
| `numbers` | up to 6 items: a `label` (40 characters), an integer `value`, an optional `tone` |
| `table` | a `title`, up to 6 `columns` and 50 `rows`; a cell is text, an integer, `{"item": "github:owner/repo#n"}`, `{"job": "gh-03a9"}`, `{"time": "…Z"}` or `{"status": tone, "text": …}` |
| `list` | a `title` and up to 20 items, folded |
| `text` | up to 2,000 characters |
| `question` | `key`, `cue` and `options` as a skill's question uses them, the `question` (4,000 characters), an optional `item`; with `options: "choice"`, 2 to 4 `choices` of a `key` and a `label`. Up to 50 open; past a page's share its words are cut, with a link to read them whole |

An item links only when its repository is in the resident's `reads`, and a run id only when the run exists. Anything else in the file refuses the whole page with its reason (`page-too-big`, `page-invalid`, `page-question-unsupported` where its entry asks no questions, `page-questions-too-many`), and the last good page stays shown beside it.

**Fixture note.** triage, its host, entry, segments, feed and audit are the fixture, as on ResidentDetail. Its page is `design/examples/resident-page.triage.json`, sample; its two pages' names and sizes are sample.
