---
name: repurpose
description: Turn what a person dropped in inbox/ into channel-sized drafts, or stop at once when the inbox is empty.
---

# Repurpose what arrived

First, list `inbox/` (not `inbox/done/`). Empty: stop at once without reading anything else. That is a successful run.

For each file (a talk, notes, a blog post, a transcript):

1. Write one draft per channel in `brand/channels.md`, at most three, in `drafts/<date>-<slug>-<channel>.md`.
2. Apply the `voice-check` skill to each.
3. Move the source to `inbox/done/`.

## The folder

Everything happens in files in the folder, and nothing is ever sent, posted or published: a person does that.

- `inbox/`: what a person drops in for you to work on. Move a file you finished to `inbox/done/`.
- `drafts/`: what you write, one file per piece, named `<date>-<slug>.md`, with a short header saying what it is for.
- Commit what you wrote in one commit on the checked-out branch when the folder is a git repository with a clean tree;
  when it is not clean, leave your files uncommitted and say so in `/artifacts/summary.md`.

Never delete or rewrite a person's file. Never write outside `inbox/done/`, `drafts/` and `out/`.
