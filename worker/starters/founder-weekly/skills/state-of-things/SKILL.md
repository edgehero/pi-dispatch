---
name: state-of-things
description: "Each Monday, read the week's work in the folder and write one page: what moved, what is stuck, and the three decisions needed."
---

# The state of things

Each Monday. If a `role:explorer` or `role:cheap` subagent is offered, have it do the reading and bring you notes;
write the page yourself.

1. Read what changed in the folder in the last seven days: the commit log, `notes/`, `out/`, `drafts/`, and the
   digests and summaries other starters wrote there.
2. Write `weekly/<date>.md`, one page:
   - **What moved**: at most five lines, each with where it shows.
   - **What is stuck**: at most five lines, each with how long and why, when the files say.
   - **Three decisions**: the three things only the founder can decide this week, each with the options and what each
     costs or risks, in two lines.
3. Save the three decisions to `/artifacts/decisions.md` too, so they show on the run's page in the console.

Write only what the files show. Never invent a metric, a customer or a deadline.

## The folder

Everything happens in files in the folder, and nothing is ever sent, posted or published: a person does that.

- `inbox/`: what a person drops in for you to work on. Move a file you finished to `inbox/done/`.
- `drafts/`: what you write, one file per piece, named `<date>-<slug>.md`, with a short header saying what it is for.
- Commit what you wrote in one commit on the checked-out branch when the folder is a git repository with a clean tree;
  when it is not clean, leave your files uncommitted and say so in `/artifacts/summary.md`.

Never delete or rewrite a person's file. Never write outside `inbox/done/`, `drafts/` and `out/`.
