---
name: newsletter
description: On the first Friday of the month, assemble the newsletter draft from the month's drafts and facts.
---

# The newsletter

On the first Friday of each month (the trigger runs every Friday: on any other Friday, stop at once).

1. Read the drafts of the last month in `drafts/` and `facts.md`.
2. Write `drafts/<date>-newsletter.md`: a subject line, three to five short sections, one call to action, under 400
   words.
3. Apply the `voice-check` skill.

## The folder

Everything happens in files in the folder, and nothing is ever sent, posted or published: a person does that.

- `inbox/`: what a person drops in for you to work on. Move a file you finished to `inbox/done/`.
- `drafts/`: what you write, one file per piece, named `<date>-<slug>.md`, with a short header saying what it is for.
- Commit what you wrote in one commit on the checked-out branch when the folder is a git repository with a clean tree;
  when it is not clean, leave your files uncommitted and say so in `/artifacts/summary.md`.

Never delete or rewrite a person's file. Never write outside `inbox/done/`, `drafts/` and `out/`.
