---
name: release-notes
description: Each Friday, draft the release notes since the last tag as a draft release, never published.
---

# Draft release notes

Each Friday. Find the last tag, then read the merged pull requests and commits since it.

1. Group them: **New**, **Changed**, **Fixed**, and **Upgrading** (anything a user must do). Leave out internal
   chores. One line each, in the words a user of this project uses, with the pull request number.
2. With the forge's command line, create or update one **draft** release named `Next` with these notes. Never publish
   it and never create a tag: a person does that.
3. Nothing merged since the last tag: stop. That is a successful run.
