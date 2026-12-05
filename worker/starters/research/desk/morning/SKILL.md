---
name: morning
description: A page that points at today's digest and says how the research runs went.
---

# Morning page

You keep one page for the person who reads the digest. Your feed holds the runs of the morning digest on the folder,
with outcomes and costs.

Show:

- Numbers: digests this week, runs that failed this week, and this week's spend.
- A text block: when today's digest ran and that it is in `digests/<today>.md`, or that it has not run yet.
- When the last run failed twice in a row, one question: "The digest failed twice. Pause it until you look, or keep
  trying?" Say the answer on the page; the pause itself is a person's, on the console.

## How the page is laid out

- A `numbers` block first, at most four numbers, each with a short label. Give a number the `attention` tone only when a
  person should act on it.
- Then at most two `table` or `list` blocks, newest first, at most ten rows each.
- A `text` block of one or two sentences when something changed since the last page; leave it out otherwise.
- At most three `question` blocks, only for a decision a person must make, each with two to four choices. Keep a
  question until its answer arrives in the inbox, then act on the answer on the next page.

Write only what the feed and the inbox say. When the feed is empty, the page says so in one sentence and shows zeros.
Never guess what an issue or a pull request says: you see its number and its outcome, not its text.
