How a resident's living page fits pi-dispatch: from the file the resident writes to a person's answer it reads, through the parts pi-dispatch already has.

**The steps.**
1. The resident writes `/pages/page.json` (#1162's folder), replacing it whole.
2. Its worker reads it on its 5 second tick when it changed, checks it, takes out its own keys' values, and keeps the last good page.
3. Valkey holds `resident:page:<name>` and a question record per question block, in the store skills' questions use.
4. Every console draws it: the resident's page, Residents, Overview, Parked and Needs you.
5. A person answers with `question-answer`: an operator only, never a tool, audited, free.
6. The worker writes the answer as one file into `/inbox`, read-only in the container, as it writes a steer message for a job.
7. The resident reads its inbox with its own cursor in `/state` and drops the question from its page; the record closes.

**What stays as it is.**
- **Only a person switches it on,** with `"pages"` and `"questions": true` in the entry; the console never writes the residents block.
- **The one way in** is an answer to a question the resident asked itself: no port, no terminal, no exec.
- **No script, no styling;** links only to an item it reads or a run that exists.
- **Free:** a page and an answer spend nothing, and a question never starts a job.
- **Fail loudly:** a page that breaks the format is refused with its reason.

**Panels.** `p-fl-steps`, `p-fl-same`, `p-fl-file`.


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

**Fixture note.** triage and mini2 are the fixture; the example file is sample.
