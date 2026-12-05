A run's merge gate (#834) against its exact head commit: each condition, a merged run, and every outcome it can record.

**How a person uses it.**
- **Merge gate**: each condition with what it found: the grant, who started it, a clean finish, the pull request, the files against the paths and the floor, the second agent's review of this commit, the checks, the switch, and in merge mode the merge identity and what GitHub answered.
- **The outcome**: *Merged by the gate, with the merge identity* in merge mode; in shadow mode *Would merge. Left for a person*, and the gate reads back whether a person merged.
- **The same gate, another night**: left for a person because package.json is on the floor.
- **What the gate can record**: merged, would merge, and each way it leaves a pull request for a person, with its reason word.

**Panels.** `p-run-merge`, `p-run-merge-left`, `p-run`, `p-run-merge-outcomes`.

**The server provides.** The gate's record on the run: the head commit, each condition's result, the review's verdict, the outcome and its reason word, the merge commit when it merged, and whether a person merged.

**Who sees what.** Viewers and operators read the gate. Reason words only, never pull request text.

**Why it works this way.** The approve and the merge live in one file of the worker, the only exception to the rule that the harness never merges. A step replayed after a merge reads the merged decision first, so nothing merges twice.

**Fixture note.** gh-d0c5, gh-5e7a, gh-a2d8, acme/web#512, the head commit and the counts are sample data.
