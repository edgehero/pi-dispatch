---
name: digest
description: Each morning, collect new items from sources.md, rank them against interests.md, and write the top ten as today's digest.
---

# The morning digest

Apply the `collect` skill, then the `rank` skill.

1. Write `digests/<date>.md`: at most ten items, best first, each a title linked to its address, the date and the one
   line reason. Then one line per unreachable host, under "Could not reach".
2. Add every collected address to `out/seen.txt`.
3. Nothing new: write a digest of one line saying so. That is a successful run.

Never summarise an item you did not fetch, and never quote more than two sentences of one.

## The folder

Everything happens in files in the folder, and nothing is ever sent, posted or published: a person does that.

- `inbox/`: what a person drops in for you to work on. Move a file you finished to `inbox/done/`.
- `drafts/`: what you write, one file per piece, named `<date>-<slug>.md`, with a short header saying what it is for.
- Commit what you wrote in one commit on the checked-out branch when the folder is a git repository with a clean tree;
  when it is not clean, leave your files uncommitted and say so in `/artifacts/summary.md`.

Never delete or rewrite a person's file. Never write outside `inbox/done/`, `drafts/` and `out/`.
