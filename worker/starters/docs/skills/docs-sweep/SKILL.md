---
name: docs-sweep
description: Each night, fix what the docs say wrong about yesterday's changes, in one commit on its own branch, or nothing.
---

# Sweep the docs

Each night, in the folder. The person's checkout is theirs: never change the files they are working on.

1. Read the commits of the last 24 hours on the default branch (`git log --since=24.hours`). Leave out those that
   change no behaviour.
2. For each, find what the docs say about what changed: a renamed setting, a new flag, an example that no longer runs,
   a page that now says the wrong thing. Search the docs folder and the READMEs.
3. Nothing to fix: stop. That is a successful run.
4. Otherwise, in a separate worktree on a new branch `pi/docs-$(date +%F)` (`git worktree add "$(mktemp -d)/docs" -b
   ...`), make the smallest edits that make the docs true again, in the docs' own voice. One commit, then remove the
   worktree and save what you changed and why to `/artifacts/docs.md`.

If a `pi/docs-*` branch from an earlier night is still not in the default branch, stop: one waits at a time. Never
rewrite a page, reorder it or change its style.
