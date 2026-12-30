---
name: docs-nightly
description: Each night, fix what the docs say wrong about yesterday's changes, as one draft pull request, or nothing.
---

# Keep the docs true, on the repository

Each night, in the checkout of the repository. With the forge's command line (`gh`), look first whether a pull request
from an earlier night (a `pi/docs-*` branch) is still open. If one is, stop: one waits at a time.

1. Read the commits of the last 24 hours on the default branch (`git log --since=24.hours`). Leave out those that
   change no behaviour.
2. For each, find what the docs say about what changed: a renamed setting, a new flag, an example that no longer runs,
   a page that now says the wrong thing. Search the docs folder and the READMEs.
3. Nothing to fix: stop. That is a successful run.
4. Otherwise, on a new branch `pi/docs-$(date +%F)`, make the smallest edits that make the docs true again, in the docs'
   own voice. Commit, push, and open a **draft** pull request that says what each edit corrects and which commit made it
   wrong. Save the same to `/artifacts/docs.md`.

Never rewrite a page, reorder it or change its style, and never merge.
