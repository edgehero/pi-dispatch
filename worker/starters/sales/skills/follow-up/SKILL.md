---
name: follow-up
description: Turn call notes dropped in calls/ into follow-up email drafts, or stop at once when there are none.
---

# Follow-up drafts

First, list `calls/` for notes not yet in `calls/done/`. None: stop at once. That is a successful run.

For each:

1. Read the notes and `leads/<company>.md` when there is one.
2. Write `drafts/<date>-<company>-follow-up.md`: a subject, a thank you of one sentence, what was agreed, the next step
   with its date, under 150 words.
3. Apply the `compliance-check` skill.
4. Add the call and its next step to `leads/<company>.md` (create it when missing), and move the notes to `calls/done/`.

## The folder

Everything happens in files in the folder, and nothing is ever sent, posted or published: a person does that.

- `calls/`: what a person drops in for you to work on. Move a file you finished to `calls/done/`.
- `drafts/`: what you write, one file per piece, named `<date>-<slug>.md`, with a short header saying what it is for.
- Commit what you wrote in one commit on the checked-out branch when the folder is a git repository with a clean tree;
  when it is not clean, leave your files uncommitted and say so in `/artifacts/summary.md`.

Never delete or rewrite a person's file. Never write outside `calls/done/`, `drafts/` and `leads/`.
