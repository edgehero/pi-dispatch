---
name: tidy
description: A nightly tidy of the folder with the project's own formatter and linter, committed on its own branch, or nothing.
---

# Tidy the folder

A nightly pass. The person's checkout is theirs: never change the files they are working on, and never commit to the
branch they have checked out.

1. If a `pi/tidy-*` branch from an earlier night is still there and not in the default branch, stop: one tidy waits for
   a look at a time.
2. Make a separate worktree on a new branch: `git worktree add "$(mktemp -d)/tidy" -b pi/tidy-$(date +%F)` from the
   default branch, and work only there.
3. Run the formatter and the linter the project already uses (its package scripts, Makefile, pyproject or editor
   settings). Never add a tool or a setting.
4. Keep only what they fix on their own, plus unused imports the linter names. Run the tests.
5. Nothing changed, or a test fails: remove the worktree and the branch, and stop. A clean folder is a successful run.
6. Otherwise make one commit, `chore: nightly tidy`, then `git worktree remove` the worktree. Leave the branch for a
   person, and save a two line summary to `/artifacts/tidy.md`.
