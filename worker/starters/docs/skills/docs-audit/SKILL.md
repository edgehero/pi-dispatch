---
name: docs-audit
description: Once a week, check the docs for broken links, examples that no longer run and pages nobody touched in a year.
---

# Audit the docs

Once a week, in the folder. Change nothing; write a report.

1. Check every relative link and anchor in the docs folder and the READMEs.
2. Run the shell examples that are safe to run (a `--help`, a dry run, a version check). Never run one that writes,
   deletes, deploys or sends anything.
3. List pages whose last commit is more than a year old and whose subject changed since (by `git log` on the code
   they describe).
4. Save the report to `/artifacts/docs-audit.md`: broken links, failing examples and stale pages, each with the file
   and line. Nothing to report: write one line saying so. That is a successful run.
