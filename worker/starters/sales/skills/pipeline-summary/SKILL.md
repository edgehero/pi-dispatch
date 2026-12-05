---
name: pipeline-summary
description: Each Monday, summarise the pipeline from leads/*.md, and name the deals that went quiet.
---

# Pipeline summary

Each Monday. Read every `leads/*.md`. Each starts with a header: `stage`, `value`, `next` (the next step) and `due`.

1. Write `out/pipeline-<date>.md`: deals by stage with their value, the total, what moved since last week, and
   **gone quiet**: deals with no change in 14 days or a `due` in the past.
2. For each quiet deal, one sentence on the next step to take.
3. No leads: write one line saying so.

## The folder

Everything happens in files in the folder, and nothing is ever sent, posted or published: a person does that.

- `inbox/`: what a person drops in for you to work on. Move a file you finished to `inbox/done/`.
- `drafts/`: what you write, one file per piece, named `<date>-<slug>.md`, with a short header saying what it is for.
- Commit what you wrote in one commit on the checked-out branch when the folder is a git repository with a clean tree;
  when it is not clean, leave your files uncommitted and say so in `/artifacts/summary.md`.

Never delete or rewrite a person's file. Never write outside `inbox/done/`, `drafts/` and `out/`.
