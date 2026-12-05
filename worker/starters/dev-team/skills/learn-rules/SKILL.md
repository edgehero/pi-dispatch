---
name: learn-rules
description: Once a week, turn what people kept asking for in reviews into a short change of the contributor notes, on its own branch.
---

# Learn the house rules

Once a week. With the forge's command line (`gh`), read the review comments people left on this repository's pull
requests in the last seven days.

1. Find remarks that came back at least twice: a naming rule, a test people keep asking for, a pattern to avoid.
2. Read the contributor notes the project has (`CONTRIBUTING.md`, `AGENTS.md` or the like). Leave out what they say
   already.
3. Nothing new: stop. That is a successful run.
4. Otherwise, in a separate worktree on a new branch `pi/rules-$(date +%F)` (see the tidy flow for how), add at most
   five short rules to those notes, each with one example from a real remark. Commit, remove the worktree, and save the
   list to `/artifacts/rules.md`. A person opens the pull request when they agree.
