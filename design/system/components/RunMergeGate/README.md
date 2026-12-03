A run's merge gate (#834) against its exact head commit, in shadow mode: each condition, what it would do, and every outcome it can record.

**How a person uses it.**
- **Merge gate**: seven conditions, each with what it found: the grant, who started it, the files against the paths and the floor, the second agent's review of this commit, a clean finish, the required checks, and the stop switch.
- **The outcome**, in shadow mode: *Would merge. Left for a person*. The person merges on the forge if they agree; the gate records whether they did, which is how shadow mode measures agreement.
- **The same gate, another night**: left for a person because package.json is on the floor.
- **What the gate can record**: would merge, and each way it leaves a pull request for a person, with its reason word.

**Panels.** `p-run-merge`, `p-run-merge-left`, `p-run`, `p-run-merge-outcomes`.

**The server provides.** The gate's record on the run: the head commit, each condition's result, the review job and its structured verdict, the outcome and its reason word, and whether a person merged.

**Who sees what.** Viewers and operators read the gate. Reason words only, never pull request text.

**Why it works this way.** Shadow mode holds no credential and calls no merge API, so it needs no exception to the rule, and it shows how often the gate agrees with a person before anything is switched on.

**Assumed until decided** (#834's decisions, with its recommendations):
1. Only `cron` jobs with a task from the file qualify.
2. Manifests and lockfiles are on the floor, so dependency bumps never qualify.
3. A separate merge identity on the host, which no job holds, gives the one approving review.
4. Shadow mode first; turning it off waits for the bar decision 4 sets, so the card offers no way to do it.

Nothing here is built, and nothing changes until #834 amends `CONST-MERGE-NEVER-AUTOMATIC`.

**Fixture note.** gh-d0c5, gh-5e7a, gh-a2d8, acme/web#512, the head commit and the counts are sample data.
