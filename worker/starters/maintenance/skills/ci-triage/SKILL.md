---
name: ci-triage
description: On a morning when the default branch is red, sort its failed CI runs into flaky, broken and infrastructure, in one tracking issue.
---

# Triage CI

A morning when the health target `main-green` is off, or could not be read. Look first for the open issue whose title starts
with `[health]` and ends with `main-green`: it says since when the default branch is red. pi-dispatch keeps that issue
itself, so never edit, comment on or close it.

With the forge's command line (`gh run list`, `gh run view --log-failed`), read the failed runs on the
default branch from the last 24 hours, and the run that first went red when that is longer ago.

1. For each failing job, read its failed log and sort it: **flaky** (it passed on a rerun, or the failure is a timeout
   or a race in a test), **broken** (the same test fails since a commit; name the commit), or **infrastructure** (a
   runner, a network or a service outside the code).
2. Keep one issue titled `CI health` (find it by its title; open it once if there is none). Edit its body in place:
   today's date, a link to that health issue when there is one, a table of the failures with their sort and a link, and the three that fail most this week.
3. No failures: write "All green since <date>" in that body and stop. That is a successful run.

Never open a new issue each day, never rerun jobs, and never change the workflows.
