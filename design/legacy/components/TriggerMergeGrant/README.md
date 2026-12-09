A trigger's merge grant (#834): what it allows, what it never allows, what merging stands on, and the person-only preview that turns shadow off.

**How a person uses it.**
- **Merge grant**: the mode, the runs it covers, its paths, file and line limits, manifests and lockfiles, and the second agent's review. An operator turns shadow off here, or puts it back; everything else is written by hand in the reviewed triggers file.
- **Turning shadow off**: a danger preview saying what the worker will then do, the file's diff, and that doctor on each worker says whether it has a merge identity. Audited as merge-grant-on; Back to shadow is its Undo, audited as merge-grant-shadow.
- **Never merged, whatever the paths say**: the floor.
- **What merging stands on**: the merge identity, and a default branch that requires an approving review, dismisses stale approvals, names its checks and requires no code owner's review.

**Panels.** `p-trigger-merge`, `p-trigger-merge-on`, `p-trigger-merge-floor`, `p-trigger-merge-branch`.

**The server provides.** The trigger's `run.mergeGrant`, the digest of the entry the page drew, the gate's decisions with how often a person agreed, and the preview's diff and ticket.

**Who sees what.** Operators see Turn shadow off or Back to shadow. Viewers read the grant and its floor. An agent token reads the grant and can neither set it nor switch its mode.

**Why it works this way.** A job's token can merge wherever the branch lets the worker merge, so merging needs something a job never holds: one approving review that only the host's merge identity gives, from deterministic worker code. No model decides that a merge happens.

**Fixture note.** Trigger 8, its task, paths and limits are #834's example. The review's cap is sample data.
