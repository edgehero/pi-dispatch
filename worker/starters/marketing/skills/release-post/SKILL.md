---
name: release-post
description: Each week, turn what shipped into a short post draft, from the changelog or the commits.
---

# A post about what shipped

Once a week. Read `CHANGELOG.md`, or the commit log of the last seven days when there is none, and `facts.md`.

1. Pick at most three changes a customer would care about. None: stop. That is a successful run.
2. Write one draft, `drafts/<date>-shipped.md`, saying what each change lets a customer do, in their words.
3. Apply the `voice-check` skill.

## The folder

Everything happens in files in the folder, and nothing is ever sent, posted or published: a person does that.

- `inbox/`: what a person drops in for you to work on. Move a file you finished to `inbox/done/`.
- `drafts/`: what you write, one file per piece, named `<date>-<slug>.md`, with a short header saying what it is for.
- Commit what you wrote in one commit on the checked-out branch when the folder is a git repository with a clean tree;
  when it is not clean, leave your files uncommitted and say so in `/artifacts/summary.md`.

Never delete or rewrite a person's file. Never write outside `inbox/done/`, `drafts/` and `out/`.
